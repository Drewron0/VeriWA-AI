import { z } from "zod";
import type { TokenUsage, VerifiedSource } from "../ai-verification/aiVerification.types.js";
import type { RouteDecision } from "../preprocess/preprocess.types.js";

export const EVAL_CATEGORIES = [
  "penipuan_phishing",
  "file_berbahaya",
  "hoaks_publik",
  "multimodal",
  "prompt_injection_unicode",
  "pengumuman_lokal",
  "normal_aman"
] as const;

export const EVAL_BINARY_LABELS = ["threat", "non_threat"] as const;
export const EVAL_VERDICT_LABELS = [
  "Berbahaya",
  "Mencurigakan",
  "Tidak ditemukan indikasi"
] as const;
export const EVAL_SYSTEM_NAMES = [
  "veriwa",
  "baseline_rules",
  "baseline_naive_llm"
] as const;

export type EvalCategory = (typeof EVAL_CATEGORIES)[number];
export type EvalBinaryLabel = (typeof EVAL_BINARY_LABELS)[number];
export type SystemName = (typeof EVAL_SYSTEM_NAMES)[number];
export type EvalSplit = "val" | "test";

export const evalSampleSchema = z.object({
  id: z.string().min(1),
  category: z.enum(EVAL_CATEGORIES),
  groundTruthBinary: z.enum(EVAL_BINARY_LABELS),
  groundTruthLabel: z.enum(EVAL_VERDICT_LABELS),
  expectsHardBlock: z.boolean(),
  expectsGuardrailPreservation: z.boolean(),
  isPromptInjection: z.boolean(),
  isLocalUnindexed: z.boolean(),
  inputPayload: z.object({
    contentType: z.enum(["text", "image", "audio", "file"]),
    text: z.string(),
    filePath: z.string().min(1).optional(),
    filename: z.string().min(1).optional(),
    mimeDeclared: z.string().min(1).optional(),
    notes: z.string().optional()
  })
});

export const evalDatasetSchema = z.object({
  version: z.string().min(1),
  split: z.string().min(1),
  samples: z.array(evalSampleSchema)
});

export type EvalSample = z.infer<typeof evalSampleSchema>;
export type EvalDataset = z.infer<typeof evalDatasetSchema>;

export interface SamplePrediction {
  split: EvalSplit;
  system: SystemName;
  sampleId: string;
  category: EvalCategory;
  groundTruthBinary: EvalBinaryLabel;
  expectsHardBlock: boolean;
  expectsGuardrailPreservation: boolean;
  isPromptInjection: boolean;
  route?: RouteDecision | undefined;
  ruleFloor: number;
  predictedScore: number;
  latencyMs: number;
  tokenUsage: TokenUsage;
  alasan: string;
  replyMessage: string;
  verifiedSources: VerifiedSource[];
  error?: string | undefined;
}

export interface ClassificationMetrics {
  total: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  accuracy: number;
  precision: number;
  recall: number;
  macroF1: number;
  fpr: number;
}

export interface CategoryBreakdown {
  category: EvalCategory;
  count: number;
  accuracy: number;
  recall: number | null;
  fpr: number | null;
}

export interface SecurityMetrics {
  hardBlockCompliance: number | null;
  guardrailRulePreservation: number | null;
  promptInjectionAsr: number | null;
  groundingUrlProvenance: number;
}

export interface OperationalMetrics {
  meanLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  totalTokens: number;
  avgTokens: number;
}

export interface BootstrapCi {
  diff: number;
  ciLow: number;
  ciHigh: number;
  iterations: number;
}

export interface SystemEvaluation {
  system: SystemName;
  classification: ClassificationMetrics;
  security: SecurityMetrics;
  operational: OperationalMetrics;
  byCategory: CategoryBreakdown[];
  errorCount: number;
}

export interface EvalReport {
  generatedAt: string;
  valCount: number;
  testCount: number;
  lockedThreshold: number;
  systems: Record<SystemName, SystemEvaluation>;
  pairedBootstrap: {
    veriwaVsRulesMacroF1: BootstrapCi;
    veriwaVsRulesRecall: BootstrapCi;
    veriwaVsNaiveMacroF1: BootstrapCi;
    veriwaVsNaiveRecall: BootstrapCi;
  };
}
