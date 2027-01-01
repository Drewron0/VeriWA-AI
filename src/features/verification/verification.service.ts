import { downloadGowaMedia } from "../webhook/gowa.client.js";
import type { IncomingMessage } from "../webhook/webhook.types.js";
import {
  aiVerificationStep,
  createVerificationState,
  decisionRouteStep,
  formatStateReply,
  guardrailStep,
  preProcessStep
} from "./verification.steps.js";
import type { ReplyMessage } from "./verification.types.js";

export async function processContent(message: IncomingMessage): Promise<ReplyMessage> {
  const attachment = message.hasAttachment
    ? await downloadGowaMedia(message.id, message.deviceId, {
        filename: message.attachmentFilename,
        mimeDeclared: message.attachmentMime
      })
    : undefined;

  let state = createVerificationState({
    text: message.body,
    hasAttachment: message.hasAttachment,
    attachment,
    attachmentFilename: message.attachmentFilename
  });

  state = await preProcessStep(state);
  state = decisionRouteStep(state);

  // Log structural signals only; never log raw message text, filenames, or phone numbers.
  console.log(
    JSON.stringify({
      event: "preprocess_complete",
      route: state.route,
      ruleFloor: state.ruleFloor,
      hardBlock: state.hardBlock,
      technicalFlags: state.technicalFlags,
      hasAttachment: state.hasAttachment
    })
  );

  if (state.route === "AI_ANALYSIS") {
    state = await aiVerificationStep(state);
    if (!state.degradedError) {
      state = guardrailStep(state);
    }
  }

  if (
    state.degradedError === "api_key_not_configured" ||
    state.degradedError === "tavily_api_key_not_configured"
  ) {
    console.log(JSON.stringify({ event: "ai_verification_skipped", reason: state.degradedError }));
  } else if (state.degradedError !== undefined) {
    console.error(
      JSON.stringify({
        event: "ai_verification_degraded",
        error: state.degradedError
      })
    );
  } else if (state.route === "AI_ANALYSIS") {
    console.log(
      JSON.stringify({
        event: "ai_verification_complete",
        status: state.status,
        kategori: state.kategori,
        llmScore: state.llmScore,
        ruleFloor: state.ruleFloor,
        finalScore: state.score,
        floorApplied: state.floorApplied,
        confidence: state.confidence,
        sourceCount: state.verifiedSources.length,
        inputTokens: state.tokenUsage.inputTokens,
        outputTokens: state.tokenUsage.outputTokens,
        totalTokens: state.tokenUsage.totalTokens
      })
    );
  }

  return formatStateReply(state);
}
