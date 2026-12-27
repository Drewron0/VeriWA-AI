import { LIMITS } from "../config/thresholds.js";
import type {
  NormalizationResult,
  NormalizedIncomingMessage,
  RouteDecision,
  RuleScoreResult,
  UrlAndRegexResult
} from "../types/contracts.js";

const VAGUE_WORDS = new Set([
  "halo",
  "hai",
  "hi",
  "hello",
  "cek",
  "test",
  "tes",
  "p",
  "ping",
  "ini",
  "beneran",
  "benarkah",
  "hoax",
  "hoaks",
  "asli",
  "palsu",
  "tolong"
]);

function countMeaningfulChars(text: string): number {
  const lettersAndDigits = text.match(/[\p{L}\p{N}]/gu);
  return lettersAndDigits ? lettersAndDigits.length : 0;
}

export function routeMessage(
  msg: NormalizedIncomingMessage,
  normalized: NormalizationResult,
  urlResult: UrlAndRegexResult | null,
  ruleScore: RuleScoreResult,
  warningThreshold?: number
): RouteDecision {
  // Priority 1: Deterministic critical threat bypasses LLM (0 tokens spent).
  if (ruleScore.hasHardBlockTrigger) {
    const trigger = ruleScore.technicalFlags.find((f) => f.hardBlock)?.code ?? "HARD_BLOCK";
    return { path: "hard_block", reasonCode: trigger };
  }

  // Priority 2: Ask for context only when there is genuinely no media, URL, flag, or meaningful text.
  const hasMedia = msg.media !== null || msg.contentType === "image" || msg.contentType === "audio" || msg.contentType === "file";
  const hasUrls = (urlResult?.extractedUrls.length ?? 0) > 0;
  const hasNonInfoFlags = ruleScore.technicalFlags.some((f) => f.weight > 0 || f.severity === "high" || f.severity === "critical");
  const hasQuoted = (msg.quotedText?.trim().length ?? 0) > 0;
  const meaningfulLen = countMeaningfulChars(normalized.nfkcText);
  const singleLower = normalized.nfkcText.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

  if (
    !hasMedia &&
    !hasUrls &&
    !hasNonInfoFlags &&
    !hasQuoted &&
    (meaningfulLen < LIMITS.MIN_MEANINGFUL_TEXT_CHARS || VAGUE_WORDS.has(singleLower))
  ) {
    return { path: "need_context", reasonCode: meaningfulLen === 0 ? "EMPTY_OR_PUNCTUATION" : "TOO_SHORT_OR_VAGUE" };
  }

  // Only bypass a paid decision when a concrete signal already mandates a warning.
  // Never infer safety from a lack of flags.
  if (warningThreshold !== undefined && ruleScore.ruleFloor >= warningThreshold &&
      ruleScore.technicalFlags.some(f => f.weight >= 35)) {
    return { path: "rule_warning", reasonCode: "DETERMINISTIC_WARNING" };
  }
  return { path: "ai_analysis", reasonCode: "FULL_CONTEXT_ANALYSIS" };
}
