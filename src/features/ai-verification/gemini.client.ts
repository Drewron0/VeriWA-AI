import { GoogleGenAI, Type, type ContentListUnion, type Part } from "@google/genai";
import {
  AI_CATEGORIES,
  AI_CONFIDENCE_LEVELS,
  type AiClient,
  type AiTextResult,
  type ReasoningRequest,
  type StructuredVerdictRequest,
  type TokenUsage
} from "./aiVerification.types.js";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_TIMEOUT_MS = 60_000;
const DEFAULT_GEMINI_TEMPERATURE = 0.1;

function extractUsage(
  metadata?: {
    promptTokenCount?: number | undefined;
    candidatesTokenCount?: number | undefined;
    totalTokenCount?: number | undefined;
  }
): TokenUsage {
  const inputTokens = metadata?.promptTokenCount ?? 0;
  const outputTokens = metadata?.candidatesTokenCount ?? 0;
  const totalTokens = metadata?.totalTokenCount ?? inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens };
}

export class GeminiAiClient implements AiClient {
  private readonly ai: GoogleGenAI;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(
    apiKey = process.env.GEMINI_API_KEY ?? "",
    model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    timeoutMs = DEFAULT_GEMINI_TIMEOUT_MS,
    sdkClient?: GoogleGenAI
  ) {
    this.ai = sdkClient ?? new GoogleGenAI({ apiKey });
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async reason(request: ReasoningRequest): Promise<AiTextResult> {
    const parts: Part[] = [{ text: request.prompt }];
    if (request.media) {
      parts.push({
        inlineData: {
          data: request.media.buffer.toString("base64"),
          mimeType: request.media.mimeType
        }
      });
    }

    const contents: ContentListUnion = [{ role: "user", parts }];
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.systemInstruction,
          temperature: DEFAULT_GEMINI_TEMPERATURE,
          abortSignal: AbortSignal.timeout(this.timeoutMs)
        }
      });

      return {
        text: response.text?.trim() ?? "",
        usage: extractUsage(response.usageMetadata)
      };
    } catch (err) {
      throw new Error(`[gemini_step6] ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async extractStructuredVerdict(request: StructuredVerdictRequest): Promise<AiTextResult> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: request.prompt,
        config: {
          systemInstruction: request.systemInstruction,
          temperature: DEFAULT_GEMINI_TEMPERATURE,
          ...(this.model.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              kategori: { type: Type.STRING, enum: [...AI_CATEGORIES] },
              risk_score: { type: Type.INTEGER },
              alasan: { type: Type.STRING },
              confidence: { type: Type.STRING, enum: [...AI_CONFIDENCE_LEVELS] }
            },
            required: ["kategori", "risk_score", "alasan", "confidence"]
          },
          abortSignal: AbortSignal.timeout(this.timeoutMs)
        }
      });

      return {
        text: response.text ?? "",
        usage: extractUsage(response.usageMetadata)
      };
    } catch (err) {
      throw new Error(`[gemini_step7] ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async classifyNaive(request: ReasoningRequest): Promise<AiTextResult> {
    const parts: Part[] = [{ text: request.prompt }];
    if (request.media) {
      parts.push({
        inlineData: {
          data: request.media.buffer.toString("base64"),
          mimeType: request.media.mimeType
        }
      });
    }

    const contents: ContentListUnion = [{ role: "user", parts }];
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.systemInstruction,
          temperature: DEFAULT_GEMINI_TEMPERATURE,
          ...(this.model.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              kategori: { type: Type.STRING, enum: [...AI_CATEGORIES] },
              risk_score: { type: Type.INTEGER },
              alasan: { type: Type.STRING },
              confidence: { type: Type.STRING, enum: [...AI_CONFIDENCE_LEVELS] }
            },
            required: ["kategori", "risk_score", "alasan", "confidence"]
          },
          abortSignal: AbortSignal.timeout(this.timeoutMs)
        }
      });

      return {
        text: response.text ?? "",
        usage: extractUsage(response.usageMetadata)
      };
    } catch (err) {
      throw new Error(`[gemini_naive] ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
