import { GoogleGenAI, Type, type ContentListUnion, type Part } from "@google/genai";
import {
  AI_CATEGORIES,
  AI_CONFIDENCE_LEVELS,
  type AiClient,
  type GroundedReasoningRequest,
  type GroundedReasoningResponse,
  type StructuredVerdictRequest,
  type VerifiedSource
} from "./aiVerification.types.js";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_TIMEOUT_MS = 15_000;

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

  async reasonWithGrounding(
    request: GroundedReasoningRequest
  ): Promise<GroundedReasoningResponse> {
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
    const response = await this.ai.models.generateContent({
      model: this.model,
      contents,
      config: {
        systemInstruction: request.systemInstruction,
        tools: [{ googleSearch: {} }],
        abortSignal: AbortSignal.timeout(this.timeoutMs)
      }
    });

    const analysisText = response.text?.trim() ?? "";
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

    const seenUrls = new Set<string>();
    const verifiedSources: VerifiedSource[] = [];
    for (const chunk of chunks) {
      const uri = chunk.web?.uri?.trim();
      if (!uri || seenUrls.has(uri)) continue;
      seenUrls.add(uri);
      verifiedSources.push({
        title: chunk.web?.title?.trim() || uri,
        url: uri
      });
    }

    return { analysisText, verifiedSources };
  }

  async extractStructuredVerdict(request: StructuredVerdictRequest): Promise<string> {
    const response = await this.ai.models.generateContent({
      model: this.model,
      contents: request.prompt,
      config: {
        systemInstruction: request.systemInstruction,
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

    return response.text ?? "";
  }
}
