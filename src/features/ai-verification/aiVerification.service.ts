import type { PreProcessOutput } from "../preprocess/preprocess.types.js";
import {
  step7VerdictSchema,
  type AiAttachment,
  type AiClient,
  type AiVerificationOutput,
  type SearchClient,
  type VerifiedSource
} from "./aiVerification.types.js";
import { GeminiAiClient } from "./gemini.client.js";
import {
  buildStep6UserPrompt,
  buildStep7UserPrompt,
  STEP6_SYSTEM_INSTRUCTION,
  STEP7_SYSTEM_INSTRUCTION
} from "./prompts.js";
import { TavilySearchClient } from "./tavily.client.js";

// Swap these single instances (or call setAiClient / setSearchClient) to change providers.
let defaultClient: AiClient | null = null;
let defaultSearchClient: SearchClient | null = null;

export function setAiClient(client: AiClient | null): void {
  defaultClient = client;
}

export function setSearchClient(client: SearchClient | null): void {
  defaultSearchClient = client;
}

export async function runAiVerification(
  preProcess: PreProcessOutput,
  attachment?: AiAttachment,
  client?: AiClient,
  searchClient?: SearchClient
): Promise<AiVerificationOutput> {
  const aiClient = client ?? defaultClient ?? (defaultClient = new GeminiAiClient());
  const activeSearchClient =
    searchClient ?? defaultSearchClient ?? (defaultSearchClient = new TavilySearchClient());

  // Only forward image/* and audio/* buffers to Gemini; non-media binaries rely on technical_signals.
  const mime = attachment?.mimeType.trim().toLowerCase() ?? "";
  const eligibleMedia =
    attachment && (mime.startsWith("image/") || mime.startsWith("audio/"))
      ? { buffer: attachment.buffer, mimeType: mime }
      : undefined;

  // Fail closed: run search grounding before Gemini so search errors abort before spending AI calls.
  const searchQuery = preProcess.sanitizedText.trim();
  const searchResults = searchQuery.length > 0 ? await activeSearchClient.search(searchQuery) : [];

  // Deduplicate verified sources strictly from SearchClient results.
  const seenUrls = new Set<string>();
  const verifiedSources: VerifiedSource[] = [];
  for (const src of searchResults) {
    const cleanUrl = src.url.trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;

    let isHttpUrl = false;
    try {
      const parsedUrl = new URL(cleanUrl);
      isHttpUrl = parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
    } catch {
      isHttpUrl = false;
    }
    if (!isHttpUrl) continue;

    seenUrls.add(cleanUrl);
    verifiedSources.push({
      title: src.title.trim() || cleanUrl,
      url: cleanUrl
    });
  }

  // Step 6 (C1): Multimodal reasoning grounded with external search snippets.
  const analysisText = await aiClient.reason({
    systemInstruction: STEP6_SYSTEM_INSTRUCTION,
    prompt: buildStep6UserPrompt(preProcess, searchResults),
    media: eligibleMedia
  });

  // Step 7 (C2): Structured JSON classification (no media, no search tools).
  const rawVerdictText = await aiClient.extractStructuredVerdict({
    systemInstruction: STEP7_SYSTEM_INSTRUCTION,
    prompt: buildStep7UserPrompt(analysisText, preProcess.technicalFlags)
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
