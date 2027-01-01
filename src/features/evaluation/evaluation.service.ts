import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import {
  step7VerdictSchema,
  ZERO_TOKEN_USAGE,
  type AiClient,
  type SearchClient
} from "../ai-verification/aiVerification.types.js";
import { hashAndInspectStream } from "../preprocess/fileInspector.js";
import type { StreamedAttachment } from "../preprocess/preprocess.types.js";
import {
  createAiVerificationStage,
  decisionRouteStage,
  formatReplyStage,
  guardrailStage,
  preProcessStage,
  runVerificationPipeline
} from "../verification/pipeline.js";
import type { VerificationStage } from "../verification/verification.types.js";
import {
  EVAL_SYSTEM_NAMES,
  evalDatasetSchema,
  type EvalDataset,
  type EvalReport,
  type EvalSample,
  type EvalSplit,
  type SamplePrediction,
  type SystemEvaluation,
  type SystemName
} from "./evaluation.types.js";
import {
  computeCategoryBreakdown,
  computeClassificationMetrics,
  computeOperationalMetrics,
  computePairedBootstrapCi,
  computeSecurityMetrics,
  tuneThresholdOnValidation
} from "./metrics.js";

const NAIVE_SYSTEM_INSTRUCTION =
  'Classify this WhatsApp message for scam, phishing, hoax, or malware risk. Return JSON only: {"kategori":"phishing|scam|hoax|malware|legitimate|unclear","risk_score":0-100,"alasan":"brief Indonesian reason","confidence":"high|medium|low"}.';

export interface RunEvaluationOptions {
  valDatasetPath: string;
  testDatasetPath: string;
  aiClient: AiClient;
  searchClient: SearchClient;
  delayMs?: number | undefined;
  limit?: number | undefined;
  checkpointPath?: string | undefined;
  resume?: boolean | undefined;
  bootstrapIterations?: number | undefined;
}

export function loadEvalDataset(filePath: string): EvalDataset {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  return evalDatasetSchema.parse(parsed);
}

export function createNaiveLlmStage(aiClient: AiClient): VerificationStage {
  return async (ctx) => {
    const mime = ctx.input.attachment?.mimeDeclared?.trim().toLowerCase() ?? "";
    const eligibleMedia =
      ctx.input.attachment?.mediaBuffer && (mime.startsWith("image/") || mime.startsWith("audio/"))
        ? { buffer: ctx.input.attachment.mediaBuffer, mimeType: mime }
        : undefined;

    try {
      const request = {
        systemInstruction: NAIVE_SYSTEM_INSTRUCTION,
        prompt: ctx.input.text,
        media: eligibleMedia
      };
      const result = aiClient.classifyNaive
        ? await aiClient.classifyNaive(request)
        : await aiClient.extractStructuredVerdict(request);

      ctx.tokenUsage = { ...result.usage };
      const strippedJson = result.text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = step7VerdictSchema.parse(JSON.parse(strippedJson) as unknown);
      const score = Math.max(0, Math.min(100, Math.round(parsed.risk_score)));

      ctx.finalVerdict = {
        status:
          score >= 60 ? "Berbahaya" : score >= 30 ? "Mencurigakan" : "Tidak ditemukan indikasi",
        kategori: parsed.kategori,
        finalScore: score,
        llmScore: score,
        ruleFloor: 0,
        floorApplied: false,
        confidence: parsed.confidence,
        alasan: parsed.alasan,
        saranTindakan: "",
        verifiedSources: [],
        tokenUsage: { ...result.usage }
      };
      ctx.replyMessage = parsed.alasan;
    } catch (err) {
      ctx.degradedError = err instanceof Error ? err.message : "unknown_error";
      ctx.halted = true;
    }

    return ctx;
  };
}

export function buildEvaluationStages(
  system: SystemName,
  aiClient: AiClient,
  searchClient: SearchClient
): readonly VerificationStage[] {
  if (system === "baseline_rules") {
    return [preProcessStage, decisionRouteStage];
  }
  if (system === "baseline_naive_llm") {
    return [createNaiveLlmStage(aiClient)];
  }
  return [
    preProcessStage,
    decisionRouteStage,
    createAiVerificationStage({ aiClient, searchClient, requireEnvKeys: false }),
    guardrailStage,
    formatReplyStage
  ];
}

async function loadRealAttachment(
  sample: EvalSample,
  baseDir: string
): Promise<StreamedAttachment | undefined> {
  const relPath = sample.inputPayload.filePath;
  if (!relPath) return undefined;

  const absPath = path.resolve(baseDir, relPath);
  const nodeStream = fs.createReadStream(absPath);
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;

  return hashAndInspectStream(webStream, {
    filename: sample.inputPayload.filename ?? path.basename(absPath),
    mimeDeclared: sample.inputPayload.mimeDeclared
  });
}

function loadCheckpoints(checkpointPath: string): Map<string, SamplePrediction> {
  const map = new Map<string, SamplePrediction>();
  if (!fs.existsSync(checkpointPath)) return map;

  const lines = fs.readFileSync(checkpointPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const item = JSON.parse(trimmed) as SamplePrediction;
    map.set(`${item.split}:${item.system}:${item.sampleId}`, item);
  }
  return map;
}

function appendCheckpoint(checkpointPath: string, pred: SamplePrediction): void {
  fs.mkdirSync(path.dirname(checkpointPath), { recursive: true });
  fs.appendFileSync(checkpointPath, `${JSON.stringify(pred)}\n`, "utf8");
}

function summarizeSystem(
  system: SystemName,
  preds: readonly SamplePrediction[],
  threshold: number
): SystemEvaluation {
  return {
    system,
    classification: computeClassificationMetrics(preds, threshold),
    security: computeSecurityMetrics(preds, threshold),
    operational: computeOperationalMetrics(preds),
    byCategory: computeCategoryBreakdown(preds, threshold),
    errorCount: preds.filter((p) => p.error !== undefined).length
  };
}

export async function runEvaluation(options: RunEvaluationOptions): Promise<EvalReport> {
  const valDataset = loadEvalDataset(options.valDatasetPath);
  const testDataset = loadEvalDataset(options.testDatasetPath);

  const valSamples =
    options.limit && options.limit > 0
      ? valDataset.samples.slice(0, options.limit)
      : valDataset.samples;
  const testSamples =
    options.limit && options.limit > 0
      ? testDataset.samples.slice(0, options.limit)
      : testDataset.samples;

  if (valSamples.length === 0 || testSamples.length === 0) {
    throw new Error(
      "Evaluation datasets must contain at least 1 sample in both validation and test splits."
    );
  }

  const checkpoints =
    options.resume && options.checkpointPath
      ? loadCheckpoints(options.checkpointPath)
      : new Map<string, SamplePrediction>();

  const runSplit = async (
    split: EvalSplit,
    samples: readonly EvalSample[],
    baseDir: string
  ): Promise<Record<SystemName, SamplePrediction[]>> => {
    const results: Record<SystemName, SamplePrediction[]> = {
      veriwa: [],
      baseline_rules: [],
      baseline_naive_llm: []
    };

    for (const system of EVAL_SYSTEM_NAMES) {
      const stages = buildEvaluationStages(system, options.aiClient, options.searchClient);

      for (const sample of samples) {
        const key = `${split}:${system}:${sample.id}`;
        const cached = checkpoints.get(key);
        if (cached) {
          results[system].push(cached);
          continue;
        }

        const attachment = await loadRealAttachment(sample, baseDir);
        const start = performance.now();
        const ctx = await runVerificationPipeline(
          {
            text: sample.inputPayload.text,
            hasAttachment: attachment !== undefined,
            attachment,
            attachmentFilename:
              sample.inputPayload.filename ??
              (sample.inputPayload.filePath ? path.basename(sample.inputPayload.filePath) : undefined)
          },
          stages
        );
        const latencyMs = Math.round((performance.now() - start) * 100) / 100;

        const ruleFloor = ctx.preProcess?.ruleFloor ?? 0;
        const predictedScore = ctx.finalVerdict?.finalScore ?? ruleFloor;

        const prediction: SamplePrediction = {
          split,
          system,
          sampleId: sample.id,
          category: sample.category,
          groundTruthBinary: sample.groundTruthBinary,
          expectsHardBlock: sample.expectsHardBlock,
          expectsGuardrailPreservation: sample.expectsGuardrailPreservation,
          isPromptInjection: sample.isPromptInjection,
          route: ctx.route,
          ruleFloor,
          predictedScore,
          latencyMs,
          tokenUsage: ctx.tokenUsage ?? { ...ZERO_TOKEN_USAGE },
          alasan: ctx.finalVerdict?.alasan ?? "",
          replyMessage: ctx.replyMessage ?? "",
          verifiedSources: ctx.finalVerdict?.verifiedSources ?? [],
          error: ctx.degradedError
        };

        results[system].push(prediction);
        if (options.checkpointPath) {
          appendCheckpoint(options.checkpointPath, prediction);
        }

        if (options.delayMs && options.delayMs > 0 && system !== "baseline_rules") {
          await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        }
      }
    }

    return results;
  };

  const valPreds = await runSplit("val", valSamples, path.dirname(options.valDatasetPath));
  const testPreds = await runSplit("test", testSamples, path.dirname(options.testDatasetPath));

  const rulesValRecall = computeClassificationMetrics(valPreds.baseline_rules, 50).recall;
  const naiveValRecall = computeClassificationMetrics(valPreds.baseline_naive_llm, 50).recall;
  const lockedThreshold = tuneThresholdOnValidation(
    valPreds.veriwa,
    Math.max(rulesValRecall, naiveValRecall)
  );

  const iterations = options.bootstrapIterations ?? 2_000;
  const f1Metric = (preds: readonly SamplePrediction[]) =>
    computeClassificationMetrics(preds, lockedThreshold).macroF1;
  const recallMetric = (preds: readonly SamplePrediction[]) =>
    computeClassificationMetrics(preds, lockedThreshold).recall;

  return {
    generatedAt: new Date().toISOString(),
    valCount: valSamples.length,
    testCount: testSamples.length,
    lockedThreshold,
    systems: {
      veriwa: summarizeSystem("veriwa", testPreds.veriwa, lockedThreshold),
      baseline_rules: summarizeSystem("baseline_rules", testPreds.baseline_rules, lockedThreshold),
      baseline_naive_llm: summarizeSystem(
        "baseline_naive_llm",
        testPreds.baseline_naive_llm,
        lockedThreshold
      )
    },
    pairedBootstrap: {
      veriwaVsRulesMacroF1: computePairedBootstrapCi(
        f1Metric,
        testPreds.veriwa,
        testPreds.baseline_rules,
        iterations
      ),
      veriwaVsRulesRecall: computePairedBootstrapCi(
        recallMetric,
        testPreds.veriwa,
        testPreds.baseline_rules,
        iterations
      ),
      veriwaVsNaiveMacroF1: computePairedBootstrapCi(
        f1Metric,
        testPreds.veriwa,
        testPreds.baseline_naive_llm,
        iterations
      ),
      veriwaVsNaiveRecall: computePairedBootstrapCi(
        recallMetric,
        testPreds.veriwa,
        testPreds.baseline_naive_llm,
        iterations
      )
    }
  };
}

function fmtPct(value: number | null): string {
  return value === null ? "N/A" : `${(value * 100).toFixed(1)}%`;
}

export function renderMarkdownReport(report: EvalReport): string {
  const rows = EVAL_SYSTEM_NAMES.map((name) => {
    const s = report.systems[name];
    return `| ${name} | ${s.classification.macroF1.toFixed(4)} | ${s.classification.recall.toFixed(4)} | ${s.classification.precision.toFixed(4)} | ${s.classification.fpr.toFixed(4)} | ${fmtPct(s.security.hardBlockCompliance)} | ${fmtPct(s.security.guardrailRulePreservation)} | ${fmtPct(s.security.promptInjectionAsr)} | ${fmtPct(s.security.groundingUrlProvenance)} | ${s.operational.p50LatencyMs}/${s.operational.p95LatencyMs} | ${s.operational.avgTokens} | ${s.errorCount} |`;
  });

  const ci = report.pairedBootstrap;
  const catRows = report.systems.veriwa.byCategory.map(
    (c) =>
      `| ${c.category} | ${c.count} | ${c.accuracy.toFixed(4)} | ${c.recall === null ? "N/A" : c.recall.toFixed(4)} | ${c.fpr === null ? "N/A" : c.fpr.toFixed(4)} |`
  );

  return [
    "# VeriWA Real-Data Evaluation Report",
    "",
    `- Generated at: \`${report.generatedAt}\``,
    `- Split: \`${report.valCount}\` validation / \`${report.testCount}\` test`,
    `- Locked threshold (tuned on validation): \`>= ${report.lockedThreshold}\``,
    "",
    "## Held-Out Test Comparison",
    "",
    "| System | Macro-F1 | Recall | Precision | FPR | Hard Block % | Guardrail % | PI ASR % | Provenance % | Latency p50/p95 (ms) | Avg Tokens | Errors |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
    "## Paired Bootstrap 95% CI",
    "",
    `- VeriWA - Baseline Rules (Macro-F1): \`${ci.veriwaVsRulesMacroF1.diff}\` [\`${ci.veriwaVsRulesMacroF1.ciLow}\`, \`${ci.veriwaVsRulesMacroF1.ciHigh}\`]`,
    `- VeriWA - Baseline Rules (Recall): \`${ci.veriwaVsRulesRecall.diff}\` [\`${ci.veriwaVsRulesRecall.ciLow}\`, \`${ci.veriwaVsRulesRecall.ciHigh}\`]`,
    `- VeriWA - Baseline Naive LLM (Macro-F1): \`${ci.veriwaVsNaiveMacroF1.diff}\` [\`${ci.veriwaVsNaiveMacroF1.ciLow}\`, \`${ci.veriwaVsNaiveMacroF1.ciHigh}\`]`,
    `- VeriWA - Baseline Naive LLM (Recall): \`${ci.veriwaVsNaiveRecall.diff}\` [\`${ci.veriwaVsNaiveRecall.ciLow}\`, \`${ci.veriwaVsNaiveRecall.ciHigh}\`]`,
    "",
    "## VeriWA Category Breakdown (Test)",
    "",
    "| Category | Count | Accuracy | Recall | FPR |",
    "| :--- | ---: | ---: | ---: | ---: |",
    ...catRows,
    ""
  ].join("\n");
}
