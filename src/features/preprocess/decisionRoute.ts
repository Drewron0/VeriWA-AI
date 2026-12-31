import type { PreProcessOutput, RouteDecision } from "./preprocess.types.js";

const MIN_TEXT_LENGTH = 15; // Enough for at least a short claim/sentence

export function decideRoute(output: PreProcessOutput): RouteDecision {
  // 1. Highest priority: objective threat already confirmed
  if (output.hardBlock) {
    return "HARD_BLOCK";
  }

  // 2. Second: nothing analyzable (no media, no links, no flags, and very short text)
  const hasSignals =
    output.hasAttachment ||
    output.resolvedUrls.length > 0 ||
    output.technicalFlags.length > 0;

  if (!hasSignals && output.sanitizedText.trim().length < MIN_TEXT_LENGTH) {
    return "TOO_BRIEF";
  }

  // 3. Default: send to Gemini (text claims, images/audio, links, or ruleFloor = 50 cases)
  return "AI_ANALYSIS";
}
