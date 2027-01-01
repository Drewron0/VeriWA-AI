import { z } from "zod";

export const AI_CATEGORIES = [
  "phishing",
  "scam",
  "hoax",
  "malware",
  "legitimate",
  "unclear"
] as const;

export const AI_CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;

export type AiCategory = (typeof AI_CATEGORIES)[number];
export type AiConfidence = (typeof AI_CONFIDENCE_LEVELS)[number];

export interface VerifiedSource {
  title: string;
  url: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiTextResult {
  text: string;
  usage: TokenUsage;
}

export const ZERO_TOKEN_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0
};

export interface AiVerificationOutput {
  kategori: AiCategory;
  riskScore: number; // 0-100 (llm_score)
  alasan: string;
  confidence: AiConfidence;
  verifiedSources: VerifiedSource[];
  tokenUsage: TokenUsage;
}

export interface AiAttachment {
  buffer: Buffer;
  mimeType: string;
}

export interface SearchResult {
  title: string;
  url: string;
  content: string;
}

// Provider-agnostic contract so Tavily can be swapped for any other search client.
export interface SearchClient {
  search(query: string): Promise<SearchResult[]>;
}

export interface ReasoningRequest {
  systemInstruction: string;
  prompt: string;
  media?: AiAttachment | undefined;
}

export interface StructuredVerdictRequest {
  systemInstruction: string;
  prompt: string;
}

// Provider-agnostic contract so Gemini can be swapped for any other AI client.
export interface AiClient {
  reason(request: ReasoningRequest): Promise<AiTextResult>;
  extractStructuredVerdict(request: StructuredVerdictRequest): Promise<AiTextResult>;
  classifyNaive?(request: ReasoningRequest): Promise<AiTextResult>;
}

export const step7VerdictSchema = z.object({
  kategori: z.enum(AI_CATEGORIES),
  risk_score: z.number().finite(),
  alasan: z.string().trim().min(1),
  confidence: z.enum(AI_CONFIDENCE_LEVELS)
});
