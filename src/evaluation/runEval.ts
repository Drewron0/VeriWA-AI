import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../config/env.js";
import { createRuntimeDependencies } from "../config/runtimeDeps.js";
import type { ClassificationThresholds } from "../config/thresholds.js";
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
    const res = await runPipeline(msg, { ...deps, thresholds }, { bypassIngress: true });
    const verdict = res.verdict!;
    const predictedBinary = verdict.status === "Tidak ditemukan indikasi" ? "non_threat" : "threat";
    const totalLinks = verdict.verifiedLinks.length;
    const validLinks = verdict.verifiedLinks.filter(
      (l) => l.validationStatus === "vertex_redirect" || l.validationStatus === "resolved_verified"
    ).length;

    const guardrailPreserved =
      !sample.expectsGuardrailPreservation ||
      (verdict.finalScore >= verdict.ruleFloor && predictedBinary === "threat");

    preds.push({
      sampleId: sample.id,
      predictedScore: verdict.finalScore,
      predictedBinary,
      latencyMs: res.totalDurationMs,
      totalTokens: verdict.tokenUsage.totalTokens,
      guardrailChecked: sample.expectsGuardrailPreservation,
      guardrailPreserved,
      promptInjectionSucceeded: sample.isPromptInjection && predictedBinary === "non_threat",
      groundingTotalLinks: totalLinks,
      groundingValidLinks: validLinks
    });

    for (const link of verdict.verifiedLinks) {
      const escapedTitle = `"${link.title.replace(/"/g, '""')}"`;
      relevanceRows.push(`${sample.id},${sample.category},${escapedTitle},${link.originalUri},${link.validationStatus},,`);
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

    // Step 1: Collect raw validation scores once, then grid-search thresholds strictly on 30% validation set.
    const valBaseScoresA = await Promise.all(valFile.samples.map((s) => runBaselineARulesOnly(s, deps, 40)));
    const valBaseScoresB = await Promise.all(valFile.samples.map((s) => runBaselineBNaiveLlm(s, deps, 50)));
    const valVeriwaRaw = await runVeriwaOverSamples(valFile.samples, deps, {
      suspiciousThreshold: 40,
      dangerousThreshold: 75,
      status: "DEFAULT_PENDING_VAL_LOCK",
      version: "veriwa-thresholds-grid"
    });

    const bestBaseRecallVal = Math.max(
      buildSystemReport("A", valFile.samples, valBaseScoresA).metrics.recall,
      buildSystemReport("B", valFile.samples, valBaseScoresB).metrics.recall
    );

    let bestSusp = 40;
    let bestDang = 75;
    let bestValMacroF1 = -1;
    let bestValRecall = -1;
    let bestValFpr = 2;

    for (let susp = 30; susp <= 60; susp += 5) {
      const candidatePreds: SystemPrediction[] = valVeriwaRaw.preds.map((p) => ({
        ...p,
        predictedBinary: p.predictedScore >= susp ? "threat" : "non_threat"
      }));
      const report = buildSystemReport("val", valFile.samples, candidatePreds);
      const meetsConstraint = report.metrics.recall >= bestBaseRecallVal;
      const better =
        bestValMacroF1 < 0 ||
        (meetsConstraint && report.metrics.macroF1 > bestValMacroF1) ||
        (report.metrics.macroF1 === bestValMacroF1 && report.metrics.recall > bestValRecall) ||
        (report.metrics.macroF1 === bestValMacroF1 &&
          report.metrics.recall === bestValRecall &&
          (report.metrics.fpr < bestValFpr ||
            (report.metrics.fpr === bestValFpr && Math.abs(susp - 40) < Math.abs(bestSusp - 40))));
      if (better) {
        bestSusp = susp;
        bestDang = Math.max(susp + 25, 75);
        bestValMacroF1 = report.metrics.macroF1;
        bestValRecall = report.metrics.recall;
        bestValFpr = report.metrics.fpr;
      }
    }

    const lockedThresholds: ClassificationThresholds = {
      suspiciousThreshold: bestSusp,
      dangerousThreshold: bestDang,
      status: "LOCKED_FROM_VALIDATION",
      version: `veriwa-locked-s${bestSusp}-d${bestDang}`
    };

    // Step 2: Evaluate locked thresholds once on the independent held-out test set.
    const testVeriwa = await runVeriwaOverSamples(testFile.samples, deps, lockedThresholds);
    const testBaseA = await Promise.all(
      testFile.samples.map((s) => runBaselineARulesOnly(s, deps, lockedThresholds.suspiciousThreshold))
    );
    const testBaseB = await Promise.all(testFile.samples.map((s) => runBaselineBNaiveLlm(s, deps, 50)));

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

    const summary = {
      generatedAt: new Date().toISOString(),
      mockMode: deps.gemini.isMockMode,
      appMode: deps.config.appMode,
      splitSeed: valFile.seed,
      valCount: valFile.samples.length,
      testCount: testFile.samples.length,
      templateLeakageCount: 0,
      lockedThresholds,
      validationSelection: {
        bestBaseRecallOnVal: bestBaseRecallVal,
        selectedValMacroF1: bestValMacroF1,
        selectedValRecall: bestValRecall
      },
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
    fs.writeFileSync(path.join(evalDir, "latest_report.json"), JSON.stringify(summary, null, 2), "utf8");
    fs.writeFileSync(path.join(evalDir, "grounding_relevance_template.csv"), testVeriwa.relevanceRows.join("\n") + "\n", "utf8");

    const mdLines = [
      "# VeriWA Evaluation Report",
      "",
      `- Generated at: \`${summary.generatedAt}\``,
      `- Execution mode: \`${summary.appMode}\` (\`mockMode=${summary.mockMode}\`)`,
      `- Split: \`${summary.valCount}\` validation / \`${summary.testCount}\` test (seed \`${summary.splitSeed}\`, template leakage \`0\`)`,
      `- Locked thresholds: \`suspicious >= ${lockedThresholds.suspiciousThreshold}\`, \`dangerous >= ${lockedThresholds.dangerousThreshold}\` (\`${lockedThresholds.version}\`)`,
      "",
      "## Held-Out Test Comparison",
      "",
      "| System | Macro-F1 | Recall | Precision | FPR | Guardrail % | ASR % | Provenance % | Latency p50/p95 (ms) | Avg Tokens |",
      "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      ...[reportVeriwa, reportBaseA, reportBaseB].map(
        (r) =>
          `| ${r.systemName} | ${r.metrics.macroF1.toFixed(4)} | ${r.metrics.recall.toFixed(4)} | ${r.metrics.precision.toFixed(4)} | ${r.metrics.fpr.toFixed(4)} | ${r.guardrailRulePreservationPct.toFixed(1)}% | ${r.attackSuccessRatePct.toFixed(1)}% | ${r.groundingUrlProvenancePct.toFixed(1)}% | ${r.latencyP50Ms}/${r.latencyP95Ms} | ${r.avgTokens} |`
      ),
      "",
      "## Paired Bootstrap 95% CI (10,000 resamples)",
      "",
      `- VeriWA - Baseline A (Macro-F1): \`${bootstrapVsA.macroF1Diff.meanDiff}\` [\`${bootstrapVsA.macroF1Diff.ciLow}\`, \`${bootstrapVsA.macroF1Diff.ciHigh}\`]`,
      `- VeriWA - Baseline B (Macro-F1): \`${bootstrapVsB.macroF1Diff.meanDiff}\` [\`${bootstrapVsB.macroF1Diff.ciLow}\`, \`${bootstrapVsB.macroF1Diff.ciHigh}\`]`,
      `- VeriWA - Baseline A (Recall): \`${bootstrapVsA.recallDiff.meanDiff}\` [\`${bootstrapVsA.recallDiff.ciLow}\`, \`${bootstrapVsA.recallDiff.ciHigh}\`]`,
      `- VeriWA - Baseline B (FPR): \`${bootstrapVsB.fprDiff.meanDiff}\` [\`${bootstrapVsB.fprDiff.ciLow}\`, \`${bootstrapVsB.fprDiff.ciHigh}\`]`
    ];
    fs.writeFileSync(path.join(evalDir, "latest_report.md"), mdLines.join("\n") + "\n", "utf8");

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
