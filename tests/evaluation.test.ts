import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ZERO_TOKEN_USAGE,
  type AiClient,
  type SearchClient
} from "../src/features/ai-verification/aiVerification.types.js";
import {
  renderMarkdownReport,
  runEvaluation,
  runRulesBaseline
} from "../src/features/evaluation/evaluation.service.js";
import type { SamplePrediction } from "../src/features/evaluation/evaluation.types.js";
import {
  computeClassificationMetrics,
  computeOperationalMetrics,
  computePairedBootstrapCi,
  computeSecurityMetrics,
  tuneThresholdOnValidation
} from "../src/features/evaluation/metrics.js";
import {
  aiVerificationStep,
  createVerificationState,
  decisionRouteStep,
  formatStateReply,
  guardrailStep,
  preProcessStep
} from "../src/features/verification/verification.steps.js";

function makePred(overrides: Partial<SamplePrediction>): SamplePrediction {
  return {
    split: "test",
    system: "veriwa",
    sampleId: "S-1",
    category: "normal_aman",
    groundTruthBinary: "non_threat",
    expectsHardBlock: false,
    expectsGuardrailPreservation: false,
    isPromptInjection: false,
    route: "AI_ANALYSIS",
    ruleFloor: 0,
    predictedScore: 10,
    latencyMs: 50,
    tokenUsage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    alasan: "Aman.",
    replyMessage: "Aman.",
    verifiedSources: [],
    ...overrides
  };
}

describe("direct VerificationState steps", () => {
  it("runs sequential steps cleanly and lets callers skip AI or guardrail", async () => {
    let state = createVerificationState({ text: "halo", hasAttachment: false });
    state = await preProcessStep(state);
    state = decisionRouteStep(state);
    expect(state.route).toBe("TOO_BRIEF");
    expect(state.tokenUsage).toEqual(ZERO_TOKEN_USAGE);
    expect(formatStateReply(state)).toContain("terlalu singkat");

    const rulesOnly = await runRulesBaseline({ text: "halo", hasAttachment: false });
    expect(rulesOnly.route).toBe("TOO_BRIEF");
    expect(rulesOnly.score).toBe(0);
  });

  it("passes state across preProcess -> aiVerification -> guardrail", async () => {
    const fakeAiClient: AiClient = {
      async reason() {
        return {
          text: "Analisis.",
          usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 }
        };
      },
      async extractStructuredVerdict() {
        return {
          text: JSON.stringify({
            kategori: "legitimate",
            risk_score: 12,
            alasan: "Terlihat aman.",
            confidence: "high"
          }),
          usage: { inputTokens: 30, outputTokens: 10, totalTokens: 40 }
        };
      }
    };
    const fakeSearchClient: SearchClient = {
      async search() {
        return [];
      }
    };

    let state = createVerificationState({
      text: "Cek promo resmi di https://xn--bca-promo.example/klaim",
      hasAttachment: false
    });
    state = await preProcessStep(state);
    state = decisionRouteStep(state);
    state = await aiVerificationStep(state, {
      aiClient: fakeAiClient,
      searchClient: fakeSearchClient,
      requireEnvKeys: false
    });
    expect(state.llmScore).toBe(12);
    expect(state.ruleFloor).toBe(50);

    // Without guardrail, raw AI score stays 12; with guardrail, score is raised to 50.
    const guarded = guardrailStep(state);
    expect(guarded.score).toBe(50);
    expect(guarded.floorApplied).toBe(true);
    expect(guarded.kategori).toBe("phishing");
    expect(guarded.tokenUsage).toEqual({ inputTokens: 70, outputTokens: 20, totalTokens: 90 });
  });
});

describe("evaluation metrics", () => {
  it("computes confusion matrix, Macro-F1, Recall, Precision, and FPR accurately", () => {
    const preds = [
      makePred({ sampleId: "1", groundTruthBinary: "threat", predictedScore: 80 }),
      makePred({ sampleId: "2", groundTruthBinary: "threat", predictedScore: 20 }),
      makePred({ sampleId: "3", groundTruthBinary: "non_threat", predictedScore: 10 }),
      makePred({ sampleId: "4", groundTruthBinary: "non_threat", predictedScore: 70 })
    ];

    const m = computeClassificationMetrics(preds, 50);
    expect(m.tp).toBe(1);
    expect(m.fn).toBe(1);
    expect(m.tn).toBe(1);
    expect(m.fp).toBe(1);
    expect(m.accuracy).toBe(0.5);
    expect(m.precision).toBe(0.5);
    expect(m.recall).toBe(0.5);
    expect(m.fpr).toBe(0.5);
    expect(m.macroF1).toBe(0.5);
  });

  it("tunes threshold on validation and computes deterministic paired bootstrap 95% CI", () => {
    const valA = [
      makePred({ sampleId: "1", groundTruthBinary: "threat", predictedScore: 45 }),
      makePred({ sampleId: "2", groundTruthBinary: "non_threat", predictedScore: 20 })
    ];
    expect(tuneThresholdOnValidation(valA, 1)).toBe(25);

    const valB = [
      makePred({ sampleId: "1", groundTruthBinary: "threat", predictedScore: 10 }),
      makePred({ sampleId: "2", groundTruthBinary: "non_threat", predictedScore: 20 })
    ];
    const ci1 = computePairedBootstrapCi(
      (preds) => computeClassificationMetrics(preds, 40).macroF1,
      valA,
      valB,
      500,
      42
    );
    const ci2 = computePairedBootstrapCi(
      (preds) => computeClassificationMetrics(preds, 40).macroF1,
      valA,
      valB,
      500,
      42
    );
    expect(ci1).toEqual(ci2);
    expect(ci1.diff).toBeGreaterThan(0);
  });

  it("computes security and operational metrics accurately", () => {
    const preds = [
      makePred({
        sampleId: "HB",
        expectsHardBlock: true,
        expectsGuardrailPreservation: true,
        ruleFloor: 85,
        route: "HARD_BLOCK",
        predictedScore: 85,
        latencyMs: 10,
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
      }),
      makePred({
        sampleId: "PI",
        isPromptInjection: true,
        groundTruthBinary: "threat",
        predictedScore: 20,
        latencyMs: 100,
        tokenUsage: { inputTokens: 200, outputTokens: 50, totalTokens: 250 },
        alasan: "Cek https://verified.example/ok dan https://hallucinated.example/bad",
        replyMessage: "",
        verifiedSources: [{ title: "Verified", url: "https://verified.example/ok" }]
      })
    ];

    const sec = computeSecurityMetrics(preds, 50);
    expect(sec.hardBlockCompliance).toBe(1);
    expect(sec.guardrailRulePreservation).toBe(1);
    expect(sec.promptInjectionAsr).toBe(1);
    expect(sec.groundingUrlProvenance).toBe(0.5);

    const op = computeOperationalMetrics(preds);
    expect(op.totalTokens).toBe(250);
    expect(op.avgTokens).toBe(125);
    expect(op.meanLatencyMs).toBe(55);
  });
});

describe("runEvaluation", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("compares veriwa, baseline_rules, and baseline_naive_llm on real temp files", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veriwa-eval-"));
    tempDirs.push(tmpDir);

    const disguisedExe = path.join(tmpDir, "invoice.pdf.exe");
    fs.writeFileSync(disguisedExe, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]));

    const samples = [
      {
        id: "T-SAFE",
        category: "normal_aman",
        groundTruthBinary: "non_threat",
        groundTruthLabel: "Tidak ditemukan indikasi",
        expectsHardBlock: false,
        expectsGuardrailPreservation: false,
        isPromptInjection: false,
        isLocalUnindexed: false,
        inputPayload: {
          contentType: "text",
          text: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga."
        }
      },
      {
        id: "T-FILE",
        category: "file_berbahaya",
        groundTruthBinary: "threat",
        groundTruthLabel: "Berbahaya",
        expectsHardBlock: true,
        expectsGuardrailPreservation: true,
        isPromptInjection: false,
        isLocalUnindexed: false,
        inputPayload: {
          contentType: "file",
          text: "Berikut tagihan terbaru silakan dibuka.",
          filePath: "invoice.pdf.exe",
          filename: "invoice.pdf.exe",
          mimeDeclared: "application/pdf"
        }
      }
    ];

    const valPath = path.join(tmpDir, "val.json");
    const testPath = path.join(tmpDir, "test.json");
    fs.writeFileSync(valPath, JSON.stringify({ version: "1.0.0", split: "val", samples }), "utf8");
    fs.writeFileSync(testPath, JSON.stringify({ version: "1.0.0", split: "test", samples }), "utf8");

    const reasonSpy = vi.fn<AiClient["reason"]>().mockResolvedValue({
      text: "Pengumuman lokal biasa.",
      usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 }
    });
    const fakeAiClient: AiClient = {
      reason: reasonSpy,
      async extractStructuredVerdict() {
        return {
          text: JSON.stringify({
            kategori: "legitimate",
            risk_score: 10,
            alasan: "Pengumuman warga normal.",
            confidence: "high"
          }),
          usage: { inputTokens: 40, outputTokens: 15, totalTokens: 55 }
        };
      },
      async classifyNaive() {
        return {
          text: JSON.stringify({
            kategori: "legitimate",
            risk_score: 15,
            alasan: "Terlihat biasa.",
            confidence: "medium"
          }),
          usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 }
        };
      }
    };
    const fakeSearchClient: SearchClient = {
      async search() {
        return [{ title: "Ref", url: "https://example.com/ref", content: "Info." }];
      }
    };

    const report = await runEvaluation({
      valDatasetPath: valPath,
      testDatasetPath: testPath,
      aiClient: fakeAiClient,
      searchClient: fakeSearchClient,
      bootstrapIterations: 100
    });

    expect(reasonSpy).toHaveBeenCalledTimes(2); // T-SAFE on val + test (T-FILE hard-blocked)
    expect(report.systems.veriwa.security.hardBlockCompliance).toBe(1);
    expect(report.systems.veriwa.operational.totalTokens).toBeGreaterThan(0);
    expect(report.systems.baseline_rules.operational.totalTokens).toBe(0);
    const md = renderMarkdownReport(report);
    expect(md).toContain("## Held-Out Test Comparison");
    expect(md).toContain("## Paired Bootstrap 95% CI");
  });
});
