import type { PreProcessOutput } from "../preprocess/preprocess.types.js";
import {
  step7VerdictSchema,
  type AiAttachment,
  type AiClient,
  type AiVerificationOutput,
  type SearchClient,
  type SearchResult,
  type VerifiedSource
} from "./aiVerification.types.js";
import { GeminiAiClient } from "./gemini.client.js";
import {
  buildClaimSearchQuery,
  buildDomainSearchQuery,
  buildStep6UserPrompt,
  buildStep7UserPrompt,
  STEP6_SYSTEM_INSTRUCTION,
  STEP7_SYSTEM_INSTRUCTION
} from "./prompts.js";
import { TavilySearchClient } from "./tavily.client.js";

const MAX_STEP6_SEARCH_RESULTS = 8;
const MAX_VERIFIED_SOURCES = 5;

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
  const activeSearchClient = searchClient ?? defaultSearchClient ?? (defaultSearchClient = new TavilySearchClient());

  // Only forward image/* and audio/* buffers to Gemini; non-media binaries rely on technical_signals.
  const mime = attachment?.mimeType.trim().toLowerCase() ?? "";
  const eligibleMedia =
    attachment && (mime.startsWith("image/") || mime.startsWith("audio/"))
      ? { buffer: attachment.buffer, mimeType: mime }
      : undefined;

  // Fail closed: run claim + domain searches in parallel before Gemini so errors abort before AI calls.
  const claimQuery = buildClaimSearchQuery(preProcess.sanitizedText);
  const domainQuery = buildDomainSearchQuery(preProcess.resolvedUrls, preProcess.sanitizedText);
  const queries: string[] = [];
  if (claimQuery.length > 0) queries.push(claimQuery);
  if (domainQuery.length > 0 && domainQuery !== claimQuery) queries.push(domainQuery);

  const batches =
    queries.length > 0
      ? await Promise.all(queries.map((query) => activeSearchClient.search(query)))
      : [];

  // Interleave and deduplicate results across claim and domain queries so both perspectives survive caps.
  const seenUrls = new Set<string>();
  const dedupedSearchResults: SearchResult[] = [];
  const maxBatchLength = batches.reduce((max, batch) => Math.max(max, batch.length), 0);
  for (let i = 0; i < maxBatchLength && dedupedSearchResults.length < MAX_STEP6_SEARCH_RESULTS; i += 1) {
    for (const batch of batches) {
      const src = batch[i];
      if (!src) continue;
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
      dedupedSearchResults.push({
        title: src.title.trim() || cleanUrl,
        url: cleanUrl,
        content: src.content.trim()
      });
      if (dedupedSearchResults.length >= MAX_STEP6_SEARCH_RESULTS) break;
    }
  }

  const verifiedSources: VerifiedSource[] = dedupedSearchResults
    .slice(0, MAX_VERIFIED_SOURCES)
    .map((src) => ({ title: src.title, url: src.url }));

  // Step 6 (C1): Multimodal reasoning grounded with external search snippets.
  const step6 = await aiClient.reason({
    systemInstruction: STEP6_SYSTEM_INSTRUCTION,
    prompt: buildStep6UserPrompt(preProcess, dedupedSearchResults),
    media: eligibleMedia
  });

  // Step 7 (C2): Structured JSON classification (no media, no search tools).
  const step7 = await aiClient.extractStructuredVerdict({
    systemInstruction: STEP7_SYSTEM_INSTRUCTION,
    prompt: buildStep7UserPrompt(step6.text, preProcess.technicalFlags)
  });

  const strippedJson = step7.text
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
    verifiedSources,
    tokenUsage: {
      inputTokens: step6.usage.inputTokens + step7.usage.inputTokens,
      outputTokens: step6.usage.outputTokens + step7.usage.outputTokens,
      totalTokens: step6.usage.totalTokens + step7.usage.totalTokens
    }
  };
}
