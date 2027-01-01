import { runAiVerification } from "../ai-verification/aiVerification.service.js";
import {
  ZERO_TOKEN_USAGE,
  type AiClient,
  type SearchClient
} from "../ai-verification/aiVerification.types.js";
import { decideRoute } from "../preprocess/decisionRoute.js";
import { runPreProcess } from "../preprocess/preprocess.service.js";
import type { TechnicalFlag } from "../preprocess/preprocess.types.js";
import { applyPostProcessingGuardrail } from "./guardrail.js";
import {
  formatDegradedFallback,
  HARD_BLOCK_MESSAGE,
  TOO_BRIEF_MESSAGE
} from "./replyMessages.js";
import type {
  ReplyMessage,
  VerificationInput,
  VerificationState
} from "./verification.types.js";
import { formatVerdictForWhatsApp } from "./whatsappFormatter.js";

const HARD_BLOCK_MALWARE_FLAGS: ReadonlySet<TechnicalFlag> = new Set([
  "malwarebazaar_match",
  "double_extension_exec",
  "magic_bytes_mismatch",
  "plain_executable"
]);

export function createVerificationState(input: VerificationInput): VerificationState {
  return {
    rawText: input.text,
    hasAttachment: input.hasAttachment,
    attachment: input.attachment,
    attachmentFilename: input.attachmentFilename,
    sanitizedText: input.text,
    resolvedUrls: [],
    technicalFlags: [],
    evidence: [],
    ruleFloor: 0,
    hardBlock: false,
    route: "AI_ANALYSIS",
    llmScore: 0,
    score: 0,
    floorApplied: false,
    status: "Tidak ditemukan indikasi",
    kategori: "unclear",
    confidence: "low",
    alasan: "",
    saranTindakan: "",
    verifiedSources: [],
    tokenUsage: { ...ZERO_TOKEN_USAGE }
  };
}

export async function preProcessStep(state: VerificationState): Promise<VerificationState> {
  const out = await runPreProcess({
    text: state.rawText,
    hasAttachment: state.hasAttachment,
    attachment: state.attachment,
    attachmentFilename: state.attachmentFilename
  });

  return {
    ...state,
    sanitizedText: out.sanitizedText,
    resolvedUrls: out.resolvedUrls,
    technicalFlags: out.technicalFlags,
    evidence: out.evidence,
    ruleFloor: out.ruleFloor,
    hardBlock: out.hardBlock,
    score: out.ruleFloor
  };
}

export function decisionRouteStep(state: VerificationState): VerificationState {
  const route = decideRoute(state);
  if (route !== "HARD_BLOCK") {
    return { ...state, route };
  }

  const isMalware = state.technicalFlags.some((f) => HARD_BLOCK_MALWARE_FLAGS.has(f));
  return {
    ...state,
    route,
    status: "Berbahaya",
    kategori: isMalware ? "malware" : "phishing",
    score: state.ruleFloor,
    floorApplied: true,
    confidence: "high",
    alasan: state.evidence.join("; ") || "Ancaman terdeteksi oleh pemeriksaan awal.",
    saranTindakan: HARD_BLOCK_MESSAGE
  };
}

export async function aiVerificationStep(
  state: VerificationState,
  options?: {
    aiClient?: AiClient;
    searchClient?: SearchClient;
    requireEnvKeys?: boolean;
  }
): Promise<VerificationState> {
  const requireEnvKeys = options?.requireEnvKeys ?? true;
  if (requireEnvKeys) {
    if ((process.env.GEMINI_API_KEY ?? "").trim().length === 0) {
      return { ...state, degradedError: "api_key_not_configured" };
    }
    if ((process.env.TAVILY_API_KEY ?? "").trim().length === 0) {
      return { ...state, degradedError: "tavily_api_key_not_configured" };
    }
  }

  const aiAttachment =
    state.attachment?.mediaBuffer && state.attachment.mimeDeclared
      ? { buffer: state.attachment.mediaBuffer, mimeType: state.attachment.mimeDeclared }
      : undefined;

  try {
    const ai = await runAiVerification(
      state,
      aiAttachment,
      options?.aiClient,
      options?.searchClient
    );

    return {
      ...state,
      llmScore: ai.riskScore,
      score: ai.riskScore,
      kategori: ai.kategori,
      alasan: ai.alasan,
      confidence: ai.confidence,
      verifiedSources: ai.verifiedSources,
      tokenUsage: {
        inputTokens: state.tokenUsage.inputTokens + ai.tokenUsage.inputTokens,
        outputTokens: state.tokenUsage.outputTokens + ai.tokenUsage.outputTokens,
        totalTokens: state.tokenUsage.totalTokens + ai.tokenUsage.totalTokens
      }
    };
  } catch (err) {
    return {
      ...state,
      degradedError: err instanceof Error ? err.message : "unknown_error"
    };
  }
}

export function guardrailStep(state: VerificationState): VerificationState {
  const final = applyPostProcessingGuardrail(state, {
    kategori: state.kategori,
    riskScore: state.llmScore,
    alasan: state.alasan,
    confidence: state.confidence,
    verifiedSources: state.verifiedSources,
    tokenUsage: state.tokenUsage
  });

  return {
    ...state,
    status: final.status,
    kategori: final.kategori,
    score: final.finalScore,
    llmScore: final.llmScore,
    ruleFloor: final.ruleFloor,
    floorApplied: final.floorApplied,
    confidence: final.confidence,
    alasan: final.alasan,
    saranTindakan: final.saranTindakan,
    verifiedSources: final.verifiedSources,
    tokenUsage: final.tokenUsage
  };
}

export function formatStateReply(state: VerificationState): ReplyMessage {
  if (state.route === "HARD_BLOCK") {
    return HARD_BLOCK_MESSAGE;
  }
  if (state.route === "TOO_BRIEF") {
    return TOO_BRIEF_MESSAGE;
  }
  if (state.degradedError !== undefined) {
    const err =
      state.degradedError === "api_key_not_configured" ||
      state.degradedError === "tavily_api_key_not_configured"
        ? null
        : state.degradedError;
    return formatDegradedFallback(err, state);
  }

  return formatVerdictForWhatsApp({
    status: state.status,
    kategori: state.kategori,
    finalScore: state.score,
    llmScore: state.llmScore,
    ruleFloor: state.ruleFloor,
    floorApplied: state.floorApplied,
    confidence: state.confidence,
    alasan: state.alasan,
    saranTindakan: state.saranTindakan,
    verifiedSources: state.verifiedSources,
    tokenUsage: state.tokenUsage
  });
}
