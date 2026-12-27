import { z } from "zod";
import type {
  GeminiAdapter,
  GeminiAnalysisResult,
  GeminiReasoningDraft,
  RuleScoreResult,
  TokenUsage
} from "../types/contracts.js";

const threatCategorySchema = z.enum([
  "penipuan_klasik",
  "phishing",
  "malware",
  "hoaks_publik",
  "manipulasi_multimodal",
  "prompt_injection",
  "pengumuman_lokal",
  "aman"
]);

const structuredOutputSchema = z
  .object({
    kategori: threatCategorySchema,
    risk_score: z.number().finite().min(0).max(100).transform((n) => Math.round(n)),
    alasan: z
      .array(z.string().trim().min(1).max(280))
      .min(1)
      .max(6),
    confidence: z.number().finite().min(0).max(1),
    klaim_utama: z
      .array(z.string().trim().min(1).max(220))
      .max(5)
      .default([]),
    is_local_unindexed: z.boolean().default(false)
  })
  .strip();

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

export function parseStructuredGeminiJson(rawText: string) {
  const cleaned = extractJsonText(rawText);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const validated = structuredOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    return null;
  }
  return validated.data;
}

export async function runStage07StructuredOutput(params: {
  requestId: string;
  draft: GeminiReasoningDraft;
  ruleScore: RuleScoreResult;
  gemini: GeminiAdapter;
  signal?: AbortSignal;
}): Promise<{ analysis: GeminiAnalysisResult | null; totalUsage: TokenUsage; degraded: boolean; errorCode?: string }> {
  const { requestId, draft, ruleScore, gemini, signal } = params;

  if (draft.degraded || draft.safetyBlocked || draft.rawAnalysisText.trim().length === 0) {
    return {
      analysis: null,
      totalUsage: draft.tokenUsage,
      degraded: true,
      errorCode: draft.errorCode ?? "STAGE6_UNAVAILABLE"
    };
  }

  if (draft.directJson) {
    const validated = parseStructuredGeminiJson(draft.rawAnalysisText);
    if (!validated) return { analysis: null, totalUsage: draft.tokenUsage, degraded: true, errorCode: "SCHEMA_VALIDATION_FAILED" };
    return {
      analysis: { ...validated, groundingChunks: [], tokenUsage: draft.tokenUsage, mockMode: draft.mockMode },
      totalUsage: draft.tokenUsage,
      degraded: false
    };
  }

  const stage7 = await gemini.extractStructuredJson({
    requestId,
    rawAnalysisText: draft.rawAnalysisText,
    technicalFlags: ruleScore.technicalFlags,
    ...(signal ? { signal } : {})
  });

  const totalUsage: TokenUsage = {
    inputTokens: draft.tokenUsage.inputTokens + stage7.tokenUsage.inputTokens,
    outputTokens: draft.tokenUsage.outputTokens + stage7.tokenUsage.outputTokens,
    totalTokens: draft.tokenUsage.totalTokens + stage7.tokenUsage.totalTokens
  };

  if (stage7.degraded || stage7.rawText.trim().length === 0) {
    return {
      analysis: null,
      totalUsage,
      degraded: true,
      errorCode: stage7.errorCode ?? "STAGE7_UNAVAILABLE"
    };
  }

  const validated = parseStructuredGeminiJson(stage7.rawText);
  if (!validated) {
    return {
      analysis: null,
      totalUsage,
      degraded: true,
      errorCode: "SCHEMA_VALIDATION_FAILED"
    };
  }

  return {
    analysis: {
      ...validated,
      // Always propagate grounding chunks exclusively from Stage 6 API metadata.
      groundingChunks: draft.groundingChunks,
      tokenUsage: totalUsage,
      mockMode: draft.mockMode || stage7.mockMode
    },
    totalUsage,
    degraded: false
  };
}
