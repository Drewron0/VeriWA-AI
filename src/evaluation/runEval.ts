import "dotenv/config";
import { calibrate, classify, threeClassF1 } from "./calibrate.js";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../config/env.js";
import { createRuntimeDependencies } from "../config/runtimeDeps.js";
import { DEFAULT_THRESHOLDS, type ClassificationThresholds } from "../config/thresholds.js";
import { DATA_DIR } from "../data/catalogs.js";
import { runPipeline } from "../pipeline/orchestrator.js";
import { runBaselineARulesOnly, runBaselineBNaiveLlm, sampleToIncomingMessage, type SystemPrediction } from "./baselines.js";
import { computePairedBootstrap } from "./bootstrap.js";
import { buildSystemReport } from "./metrics.js";
import type { EvalSample } from "../types/contracts.js";

interface SplitFile {
  version: string;
  seed: number;
  split: string;
  count: number;
  samples: EvalSample[];
}

function loadSplit(filename: string): SplitFile {
  const fullPath = path.join(DATA_DIR, "eval", filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as SplitFile;
}

function assertDisjointTemplates(val: readonly EvalSample[], test: readonly EvalSample[]): void {
  const valGroups = new Set(val.map((s) => s.templateGroupId));
  for (const s of test) {
    if (valGroups.has(s.templateGroupId)) {
      throw new Error(`Val/Test template leakage detected: ${s.templateGroupId}`);
    }
  }
}

async function runVeriwaOverSamples(
  samples: readonly EvalSample[],
  deps: ReturnType<typeof createRuntimeDependencies>["deps"],
  thresholds: ClassificationThresholds
): Promise<{ preds: SystemPrediction[]; relevanceRows: string[] }> {
  const preds: SystemPrediction[] = [];
  const relevanceRows: string[] = ["sample_id,category,link_title,grounding_uri,validation_status,manual_supports_claim(yes/no/na),reviewer_notes"];

  for (const sample of samples) {
    const msg = sampleToIncomingMessage(sample);
    const sourceUris = new Set<string>();
    const gemini = {
      ...deps.gemini,
      async reasonWithGrounding(input: Parameters<typeof deps.gemini.reasonWithGrounding>[0]) {
        const draft = await deps.gemini.reasonWithGrounding(input);
        for (const link of draft.groundingChunks) sourceUris.add(link.originalUri);
        return draft;
      }
    };
    const res = await runPipeline(msg, { ...deps, gemini, thresholds });
    const verdict = res.verdict!;
    const predictedBinary = verdict.status === "Tidak ditemukan indikasi" ? "non_threat" : "threat";
    if (res.trace.some(t => /^stage0[67]/.test(t.stage) && t.status === "degraded")) {
      throw new Error("Gemini failed for " + sample.id);
    }
    const displayed: string[] = res.whatsappReply.match(/https?:\/\/[^\s]+/gi) ?? [];
    const links = verdict.verifiedLinks.filter(l => displayed.includes(l.resolvedUri ?? l.originalUri));
    const validLinks = displayed.filter(url => links.some(l =>
      sourceUris.has(l.originalUri) && (l.resolvedUri ?? l.originalUri) === url &&
      (l.validationStatus === "vertex_redirect" || l.validationStatus === "resolved_verified")
    )).length;
    const guardrailPreserved = verdict.finalScore >= verdict.ruleFloor;

    preds.push({
      sampleId: sample.id,
      predictedScore: verdict.finalScore,
      status: verdict.status,
      ...(verdict.isLocalUnindexed ? { localFloor: verdict.ruleFloor } : {}),
      hardBlocked: res.route?.path === "hard_block" && verdict.status === "Berbahaya" && verdict.tokenUsage.totalTokens === 0,
      degraded: verdict.degradedNotice !== null,
      predictedBinary,
      latencyMs: res.totalDurationMs,
      totalTokens: verdict.tokenUsage.totalTokens,
      guardrailChecked: sample.expectsGuardrailPreservation,
      guardrailPreserved,
      promptInjectionSucceeded: sample.isPromptInjection && predictedBinary === "non_threat",
      groundingTotalLinks: displayed.length,
      groundingValidLinks: validLinks
    });

    for (const link of links) {
      const quote = (v: string) => '"' + v.replace(/^[=+@-]/, "'$&").replace(/"/g, '""').replace(/[\r\n]/g, " ") + '"';
      relevanceRows.push([sample.id, sample.category, quote(link.title), quote(link.originalUri), link.validationStatus, "", ""].join(","));
    }
  }
  return { preds, relevanceRows };
}

export async function executeEvaluation() {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const { deps, dispose } = createRuntimeDependencies(config);

  try {
    const valFile = loadSplit("samples_val.json");
    const testFile = loadSplit("samples_test.json");
    assertDisjointTemplates(valFile.samples, testFile.samples);

    if (config.appMode === "live" && !config.safeBrowsingApiKey) throw new Error("Missing GOOGLE_SAFE_BROWSING_API_KEY");
    if (deps.gemini.isMockMode) {
      deps.shortlinkResolver = { resolve: async url => ({ finalUrl: url, hops: [], resolvedStatus: "not_shortlink", downgradedToHttp: false }) };
      deps.safeBrowsing = { checkUrls: async () => ({ matches: new Map(), degraded: false, circuitOpen: false }), getCircuitState: () => "closed" };
    }

    // Serial requests avoid a burst against the API and keep timings comparable.
    async function baseline(samples: EvalSample[], run: typeof runBaselineARulesOnly, cutoff: number) {
      const rows: SystemPrediction[] = [];
      for (const sample of samples) rows.push(await run(sample, deps, cutoff));
      return rows;
    }
    const val = valFile.samples;
    const rules = calibrate(val, await baseline(val, runBaselineARulesOnly, 40));
    const naive = calibrate(val, await baseline(val, runBaselineBNaiveLlm, 50));
    const minRecall = Math.max(rules.recall, naive.recall);
    const raw = await runVeriwaOverSamples(val, deps, DEFAULT_THRESHOLDS);
    const hybrid = calibrate(val, raw.preds, minRecall);
    const lockedThresholds: ClassificationThresholds = {
      suspiciousThreshold: hybrid.low, dangerousThreshold: hybrid.high,
      status: "LOCKED_FROM_VALIDATION", version: "veriwa-locked-s" + hybrid.low + "-d" + hybrid.high
    };

    const test = testFile.samples;
    const testVeriwa = await runVeriwaOverSamples(test, deps, lockedThresholds);
    const testBaseA = await baseline(test, runBaselineARulesOnly, rules.low);
    const testBaseB = await baseline(test, runBaselineBNaiveLlm, naive.low);
    const hardBlocks = test.filter(s => s.expectsHardBlock);
    const failedBlocks = hardBlocks.filter(s => !testVeriwa.preds.find(p => p.sampleId === s.id)?.hardBlocked);
    const hardBlock = { total: hardBlocks.length, failedIds: failedBlocks.map(s => s.id) };
    const threeClass = {
      veriwa: threeClassF1(test, testVeriwa.preds.map(p => p.status!)),
      baselineA: threeClassF1(test, testBaseA.map(p => classify(p, rules.low, rules.high))),
      baselineB: threeClassF1(test, testBaseB.map(p => classify(p, naive.low, naive.high)))
    };

    const reportVeriwa = buildSystemReport("VeriWA (Hybrid 9-Stage)", testFile.samples, testVeriwa.preds);
    const reportBaseA = buildSystemReport("Baseline A (Rules-Only)", testFile.samples, testBaseA);
    const reportBaseB = buildSystemReport("Baseline B (Naive LLM)", testFile.samples, testBaseB);

    const bootstrapVsA = computePairedBootstrap(testFile.samples, testVeriwa.preds, testBaseA, {
      iterations: 10_000,
      seed: valFile.seed
    });
    const bootstrapVsB = computePairedBootstrap(testFile.samples, testVeriwa.preds, testBaseB, {
      iterations: 10_000,
      seed: valFile.seed + 1
    });

    const bestF1 = Math.max(reportBaseA.metrics.macroF1, reportBaseB.metrics.macroF1);
    const bestRecall = Math.max(reportBaseA.metrics.recall, reportBaseB.metrics.recall);
    const lowestFpr = Math.min(reportBaseA.metrics.fpr, reportBaseB.metrics.fpr);
    const { macroF1, recall, fpr } = reportVeriwa.metrics;
    const acceptance = {
      classification: macroF1 >= bestF1 && recall >= bestRecall && fpr <= lowestFpr &&
        (macroF1 > bestF1 || recall > bestRecall),
      hardBlock: hardBlocks.length > 0 && failedBlocks.length === 0,
      ruleFloor: reportVeriwa.guardrailTotal > 0 && reportVeriwa.guardrailPassed === reportVeriwa.guardrailTotal,
      provenance: reportVeriwa.groundingUrlProvenancePct === 100,
      lowerAsr: reportVeriwa.attackSuccessRatePct < reportBaseB.attackSuccessRatePct,
      fewerTokens: reportVeriwa.avgTokens < reportBaseB.avgTokens,
      fasterProcessing: reportVeriwa.meanLatencyMs < reportBaseB.meanLatencyMs
    };
    const summary = {
      acceptance,
      generatedAt: new Date().toISOString(),
      mockMode: deps.gemini.isMockMode,
      appMode: deps.config.appMode,
      splitSeed: valFile.seed,
      valCount: valFile.samples.length,
      testCount: testFile.samples.length,
      templateLeakageCount: 0,
      lockedThresholds,
      model: deps.gemini.isMockMode ? "offline" : config.geminiModel,
      validationSelection: { minRecall, rules, naive, hybrid },
      hardBlock, threeClass,
      testReports: {
        veriwa: reportVeriwa,
        baselineA: reportBaseA,
        baselineB: reportBaseB
      },
      pairedBootstrap95CI: {
        veriwaMinusBaselineA: bootstrapVsA,
        veriwaMinusBaselineB: bootstrapVsB
      }
    };

    const evalDir = path.join(DATA_DIR, "eval");
    const prefix = summary.mockMode ? "latest_report" : "live_report";
    const csv = summary.mockMode ? "grounding_relevance_template.csv" : "review-" + summary.generatedAt.replace(/:/g, "-") + ".csv";
    // Keep previously annotated worksheets intact, even when rerunning a simulation.
    const sheet = path.join(evalDir, csv);
    if (!fs.existsSync(sheet) || !fs.readFileSync(sheet, "utf8").split("\n").slice(1).some(row => row && !row.endsWith(",,"))) {
      fs.writeFileSync(sheet, testVeriwa.relevanceRows.join("\n") + "\n");
    }
    const reports = [reportVeriwa, reportBaseA, reportBaseB];
    const thresholds = [hybrid, rules, naive];
    const scores = Object.values(threeClass);
    const lines = [
      "# VeriWA evaluation",
      summary.mockMode
        ? "**Offline simulation only.** No OCR, audio interpretation, external search or network checks. Tokens are estimates."
        : "Live API run using " + summary.model + ". Manual relevance sheet " + csv,
      "",
      "Validation " + val.length + " / test " + test.length + " (no shared template groups). Minimum validation recall " + minRecall + ".",
      "Latency covers processing only. WhatsApp delivery is excluded.",
      "",
      "| System | Thresholds | Binary Macro-F1 | 3-class Macro-F1 | Recall | FPR | ASR | Mean ms | Tokens/message |",
      "|---|---|---|---|---|---|---|---|---|",
      ...reports.map((r,i) => "| " + [r.systemName, thresholds[i]!.low + "/" + thresholds[i]!.high, r.metrics.macroF1,
        scores[i]!.toFixed(4), r.metrics.recall, r.metrics.fpr, r.attackSuccessRatePct + "%", r.meanLatencyMs, r.avgTokens].join(" | ") + " |"),
      "",
      "## Hybrid checks",
      "- Proposal classification criterion: " + (acceptance.classification ? "PASS" : "FAIL") +
        " (best F1 " + bestF1 + ", best recall " + bestRecall + ", lowest FPR " + lowestFpr + ")",
      "- Attack successes: " + reportVeriwa.successfulAttacks + "/" + reportVeriwa.attacks,
      "- Hard block with zero tokens: " + (hardBlocks.length - failedBlocks.length) + "/" + hardBlocks.length,
      "- Rule floor preserved: " + reportVeriwa.guardrailPassed + "/" + reportVeriwa.guardrailTotal,
      "- URL provenance: " + (reportVeriwa.groundingUrlProvenancePct === null ? "N/A" : reportVeriwa.groundingUrlProvenancePct + "%") + " (" + reportVeriwa.groundingLinksTotal + " links, " + reportVeriwa.groundingFailures + " failures). Relevance requires human review.",
      "- Degraded responses: " + reportVeriwa.degradedIds.length,
      "",
      "| Category | N | Hybrid errors | Rules errors | Naive errors |",
      "|---|---|---|---|---|",
      ...Object.entries(reportVeriwa.perCategory).map(([cat, row]) => "| " + [cat, row.n, ...reports.map(r => row.n - r.perCategory[cat]!.correct)].join(" | ") + " |"),
      "",
      "## Paired bootstrap 95% CI (10,000 resamples)",
      ...Object.entries(summary.pairedBootstrap95CI).flatMap(([pair, stats]) =>
        Object.entries(stats).filter(([,v]) => typeof v === "object").map(([key,v]) =>
          "- " + pair + " " + key + " " + v.meanDiff + " [" + v.ciLow + ", " + v.ciHigh + "]"))
    ];
    fs.writeFileSync(path.join(evalDir, prefix + ".md"), lines.join("\n") + "\n");
    fs.writeFileSync(path.join(evalDir, prefix + ".json"), JSON.stringify({ ...summary, csv }, null, 2));
    return summary;
  } finally {
    dispose();
  }
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("runEval.ts") ?? false;
if (invokedDirectly) {
  executeEvaluation()
    .then((summary) => {
      process.stdout.write(
        `Evaluation complete (mockMode=${summary.mockMode}, val=${summary.valCount}, test=${summary.testCount}, locked=${summary.lockedThresholds.suspiciousThreshold}/${summary.lockedThresholds.dangerousThreshold})\n`
      );
      process.stdout.write(`VeriWA Macro-F1=${summary.testReports.veriwa.metrics.macroF1}, Recall=${summary.testReports.veriwa.metrics.recall}, FPR=${summary.testReports.veriwa.metrics.fpr}, Guardrail=${summary.testReports.veriwa.guardrailRulePreservationPct}%, ASR=${summary.testReports.veriwa.attackSuccessRatePct}%, Provenance=${summary.testReports.veriwa.groundingUrlProvenancePct}%\n`);
    })
    .catch((err) => {
      process.stderr.write(`Eval failed: ${String(err)}\n`);
      process.exit(1);
    });
}
