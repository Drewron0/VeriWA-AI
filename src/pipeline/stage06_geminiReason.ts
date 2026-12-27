import { normalizeText } from "./stage02_normalize.js";
import { LIMITS } from "../config/thresholds.js";
import { maskPii } from "./stage03b_urlAndRegex.js";
import type {
  GeminiAdapter,
  GeminiReasoningDraft,
  NormalizedIncomingMessage,
  RuleScoreResult,
  UrlAndRegexResult
} from "../types/contracts.js";

export async function runStage06GeminiReason(params: {
  msg: NormalizedIncomingMessage;
  urlResult: UrlAndRegexResult;
  ruleScore: RuleScoreResult;
  gemini: GeminiAdapter;
  signal?: AbortSignal;
}): Promise<GeminiReasoningDraft> {
  const { msg, urlResult, ruleScore, gemini, signal } = params;

  const quotedMaskedText = msg.quotedText ? maskPii(normalizeText(msg.quotedText).nfkcText).masked : null;

  // Guard multimodal audio/image buffers so 0-byte or oversized media never crash Gemini calls.
  let safeMedia = msg.media;
  if (safeMedia?.bufferRef) {
    const isAudio = msg.contentType === "audio";
    const cap = isAudio ? LIMITS.MAX_GEMINI_AUDIO_BYTES : LIMITS.MAX_INLINE_MEDIA_BYTES;
    if (safeMedia.bufferRef.length === 0 || safeMedia.bufferRef.length > cap) {
      safeMedia = null;
    }
  }

  return gemini.reasonWithGrounding({
    requestId: msg.requestId,
    maskedText: msg.quotedText ? maskPii(normalizeText(msg.rawText).nfkcText).masked : urlResult.maskedTextForLlm,
    quotedMaskedText,
    domainSummary: urlResult.domainSummary,
    technicalFlags: ruleScore.technicalFlags,
    degradedDependencies: ruleScore.degradedDependencies,
    media: safeMedia,
    contentType: msg.contentType,
    ...(signal ? { signal } : {})
  });
}
