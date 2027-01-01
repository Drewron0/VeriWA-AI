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
  VerificationContext,
  VerificationInput,
  VerificationStage
} from "./verification.types.js";
import { formatVerdictForWhatsApp } from "./whatsappFormatter.js";

const HARD_BLOCK_MALWARE_FLAGS: ReadonlySet<TechnicalFlag> = new Set([
  "malwarebazaar_match",
  "double_extension_exec",
  "magic_bytes_mismatch",
  "plain_executable"
]);

export async function runVerificationPipeline(
  input: VerificationInput,
  stages: readonly VerificationStage[]
): Promise<VerificationContext> {
  let ctx: VerificationContext = {
    input,
    tokenUsage: { ...ZERO_TOKEN_USAGE }
  };

  for (const stage of stages) {
    if (ctx.halted) break;
    ctx = await stage(ctx);
  }

  return ctx;
}

export const preProcessStage: VerificationStage = async (ctx) => {
  ctx.preProcess = await runPreProcess(ctx.input);
  return ctx;
};

export const decisionRouteStage: VerificationStage = (ctx) => {
  if (!ctx.preProcess) {
    throw new Error("[pipeline] preProcessStage must run before decisionRouteStage");
  }

  const route = decideRoute(ctx.preProcess);
  ctx.route = route;

  if (route === "HARD_BLOCK") {
    const isMalware = ctx.preProcess.technicalFlags.some((f) => HARD_BLOCK_MALWARE_FLAGS.has(f));
    ctx.finalVerdict = {
      status: "Berbahaya",
      kategori: isMalware ? "malware" : "phishing",
      finalScore: ctx.preProcess.ruleFloor,
      llmScore: 0,
      ruleFloor: ctx.preProcess.ruleFloor,
      floorApplied: true,
      confidence: "high",
      alasan:
        ctx.preProcess.evidence.join("; ") || "Ancaman terdeteksi oleh pemeriksaan awal.",
      saranTindakan: HARD_BLOCK_MESSAGE,
      verifiedSources: [],
      tokenUsage: { ...ZERO_TOKEN_USAGE }
    };
    ctx.replyMessage = HARD_BLOCK_MESSAGE;
    ctx.halted = true;
  } else if (route === "TOO_BRIEF") {
    ctx.replyMessage = TOO_BRIEF_MESSAGE;
    ctx.halted = true;
  }

  return ctx;
};

export function createAiVerificationStage(options?: {
  aiClient?: AiClient;
  searchClient?: SearchClient;
  requireEnvKeys?: boolean;
}): VerificationStage {
  const requireEnvKeys = options?.requireEnvKeys ?? true;

  return async (ctx) => {
    if (!ctx.preProcess) {
      throw new Error("[pipeline] preProcessStage must run before aiVerificationStage");
    }

    if (requireEnvKeys) {
      if ((process.env.GEMINI_API_KEY ?? "").trim().length === 0) {
        ctx.degradedError = "api_key_not_configured";
        ctx.replyMessage = formatDegradedFallback(null, ctx.preProcess);
        ctx.halted = true;
        return ctx;
      }

      if ((process.env.TAVILY_API_KEY ?? "").trim().length === 0) {
        ctx.degradedError = "tavily_api_key_not_configured";
        ctx.replyMessage = formatDegradedFallback(null, ctx.preProcess);
        ctx.halted = true;
        return ctx;
      }
    }

    const aiAttachment =
      ctx.input.attachment?.mediaBuffer && ctx.input.attachment.mimeDeclared
        ? { buffer: ctx.input.attachment.mediaBuffer, mimeType: ctx.input.attachment.mimeDeclared }
        : undefined;

    try {
      const aiVerdict = await runAiVerification(
        ctx.preProcess,
        aiAttachment,
        options?.aiClient,
        options?.searchClient
      );
      ctx.aiVerdict = aiVerdict;
      ctx.tokenUsage = {
        inputTokens: ctx.tokenUsage.inputTokens + aiVerdict.tokenUsage.inputTokens,
        outputTokens: ctx.tokenUsage.outputTokens + aiVerdict.tokenUsage.outputTokens,
        totalTokens: ctx.tokenUsage.totalTokens + aiVerdict.tokenUsage.totalTokens
      };
    } catch (err) {
      ctx.degradedError = err instanceof Error ? err.message : "unknown_error";
      ctx.replyMessage = formatDegradedFallback(err, ctx.preProcess);
      ctx.halted = true;
    }

    return ctx;
  };
}

export const guardrailStage: VerificationStage = (ctx) => {
  if (ctx.preProcess && ctx.aiVerdict) {
    ctx.finalVerdict = applyPostProcessingGuardrail(ctx.preProcess, ctx.aiVerdict);
  }
  return ctx;
};

export const formatReplyStage: VerificationStage = (ctx) => {
  if (ctx.finalVerdict) {
    ctx.replyMessage = formatVerdictForWhatsApp(ctx.finalVerdict);
  }
  return ctx;
};
