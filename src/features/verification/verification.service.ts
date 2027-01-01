import { downloadGowaMedia } from "../webhook/gowa.client.js";
import type { IncomingMessage } from "../webhook/webhook.types.js";
import {
  createAiVerificationStage,
  decisionRouteStage,
  formatReplyStage,
  guardrailStage,
  preProcessStage,
  runVerificationPipeline
} from "./pipeline.js";
import { GENERAL_FALLBACK_MESSAGE } from "./replyMessages.js";
import type { ReplyMessage, VerificationStage } from "./verification.types.js";

const VERIWA_STAGES: readonly VerificationStage[] = [
  preProcessStage,
  decisionRouteStage,
  createAiVerificationStage(),
  guardrailStage,
  formatReplyStage
];

export async function processContent(message: IncomingMessage): Promise<ReplyMessage> {
  const attachment = message.hasAttachment
    ? await downloadGowaMedia(message.id, message.deviceId, {
        filename: message.attachmentFilename,
        mimeDeclared: message.attachmentMime
      })
    : undefined;

  const ctx = await runVerificationPipeline(
    {
      text: message.body,
      hasAttachment: message.hasAttachment,
      attachment,
      attachmentFilename: message.attachmentFilename
    },
    VERIWA_STAGES
  );

  // Log structural signals only; never log raw message text, filenames, or phone numbers.
  if (ctx.preProcess && ctx.route) {
    console.log(
      JSON.stringify({
        event: "preprocess_complete",
        route: ctx.route,
        ruleFloor: ctx.preProcess.ruleFloor,
        hardBlock: ctx.preProcess.hardBlock,
        technicalFlags: ctx.preProcess.technicalFlags,
        hasAttachment: ctx.preProcess.hasAttachment
      })
    );
  }

  if (
    ctx.degradedError === "api_key_not_configured" ||
    ctx.degradedError === "tavily_api_key_not_configured"
  ) {
    console.log(JSON.stringify({ event: "ai_verification_skipped", reason: ctx.degradedError }));
  } else if (ctx.degradedError !== undefined) {
    console.error(
      JSON.stringify({
        event: "ai_verification_degraded",
        error: ctx.degradedError
      })
    );
  } else if (ctx.finalVerdict && ctx.route === "AI_ANALYSIS") {
    console.log(
      JSON.stringify({
        event: "ai_verification_complete",
        status: ctx.finalVerdict.status,
        kategori: ctx.finalVerdict.kategori,
        llmScore: ctx.finalVerdict.llmScore,
        ruleFloor: ctx.finalVerdict.ruleFloor,
        finalScore: ctx.finalVerdict.finalScore,
        floorApplied: ctx.finalVerdict.floorApplied,
        confidence: ctx.finalVerdict.confidence,
        sourceCount: ctx.finalVerdict.verifiedSources.length,
        inputTokens: ctx.tokenUsage.inputTokens,
        outputTokens: ctx.tokenUsage.outputTokens,
        totalTokens: ctx.tokenUsage.totalTokens
      })
    );
  }

  return ctx.replyMessage ?? GENERAL_FALLBACK_MESSAGE;
}
