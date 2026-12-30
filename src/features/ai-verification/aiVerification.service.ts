import type { PreProcessOutput } from "../preprocess/preprocess.types.js";
import {
  step7VerdictSchema,
  type AiAttachment,
  type AiClient,
  type AiVerificationOutput,
  type VerifiedSource
} from "./aiVerification.types.js";
import { GeminiAiClient } from "./gemini.client.js";
import {
  buildStep6UserPrompt,
  buildStep7UserPrompt,
  STEP6_SYSTEM_INSTRUCTION,
  STEP7_SYSTEM_INSTRUCTION
} from "./prompts.js";

// Swap this single factory/instance (or call setAiClient) to change AI providers.
let defaultClient: AiClient | null = null;

export function setAiClient(client: AiClient | null): void {
  defaultClient = client;
}

export async function runAiVerification(
  preProcess: PreProcessOutput,
  attachment?: AiAttachment,
  client?: AiClient
): Promise<AiVerificationOutput> {
  const aiClient = client ?? defaultClient ?? (defaultClient = new GeminiAiClient());

  // Only forward image/* and audio/* buffers to Gemini; non-media binaries rely on technical_signals.
  const mime = attachment?.mimeType.trim().toLowerCase() ?? "";
  const eligibleMedia =
    attachment && (mime.startsWith("image/") || mime.startsWith("audio/"))
      ? { buffer: attachment.buffer, mimeType: mime }
      : undefined;

  // Step 6 (C1): Multimodal reasoning + Google Search grounding.
  const step6 = await aiClient.reasonWithGrounding({
    systemInstruction: STEP6_SYSTEM_INSTRUCTION,
    prompt: buildStep6UserPrompt(preProcess),
    media: eligibleMedia
  });

  // Deduplicate verified sources strictly from Step 6 groundingMetadata.
  const seenUrls = new Set<string>();
  const verifiedSources: VerifiedSource[] = [];
  for (const src of step6.verifiedSources) {
    const cleanUrl = src.url.trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);
    verifiedSources.push({
      title: src.title.trim() || cleanUrl,
      url: cleanUrl
    });
  }

  // Step 7 (C2): Structured JSON classification (no media, no googleSearch).
  const rawVerdictText = await aiClient.extractStructuredVerdict({
    systemInstruction: STEP7_SYSTEM_INSTRUCTION,
    prompt: buildStep7UserPrompt(step6.analysisText, preProcess.technicalFlags)
  });

  const strippedJson = rawVerdictText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsedJson: unknown = JSON.parse(strippedJson);
  const verdict = step7VerdictSchema.parse(parsedJson);
  const riskScore = Math.max(0, Math.min(100, Math.round(verdict.risk_score)));

  return {
    kategori: verdict.kategori,
    riskScore,
    alasan: verdict.alasan,
    confidence: verdict.confidence,
    verifiedSources
  };
}
