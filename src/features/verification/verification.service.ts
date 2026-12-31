import { runAiVerification } from "../ai-verification/aiVerification.service.js";
import { decideRoute } from "../preprocess/decisionRoute.js";
import { runPreProcess } from "../preprocess/preprocess.service.js";
import { downloadGowaMedia } from "../webhook/gowa.client.js";
import type { IncomingMessage } from "../webhook/webhook.types.js";
import { applyPostProcessingGuardrail } from "./guardrail.js";
import {
  formatDegradedFallback,
  HARD_BLOCK_MESSAGE,
  TOO_BRIEF_MESSAGE
} from "./replyMessages.js";
import { ReplyMessage } from "./verification.types.js";
import { formatVerdictForWhatsApp } from "./whatsappFormatter.js";

export async function processContent(message: IncomingMessage): Promise<ReplyMessage> {
  const attachment = message.hasAttachment
    ? await downloadGowaMedia(message.id, message.deviceId, {
        filename: message.attachmentFilename,
        mimeDeclared: message.attachmentMime
      })
    : undefined;

  const output = await runPreProcess({
    text: message.body,
    hasAttachment: message.hasAttachment,
    attachment,
    attachmentFilename: message.attachmentFilename
  });

  const route = decideRoute(output);
  // Log structural signals only; never log raw message text, filenames, or phone numbers.
  console.log(
    JSON.stringify({
      event: "preprocess_complete",
      route,
      ruleFloor: output.ruleFloor,
      hardBlock: output.hardBlock,
      technicalFlags: output.technicalFlags,
      hasAttachment: output.hasAttachment
    })
  );

  if (route === "HARD_BLOCK") {
    return HARD_BLOCK_MESSAGE;
  }

  if (route === "TOO_BRIEF") {
    return TOO_BRIEF_MESSAGE;
  }

  if ((process.env.GEMINI_API_KEY ?? "").trim().length === 0) {
    console.log(JSON.stringify({ event: "ai_verification_skipped", reason: "api_key_not_configured" }));
    return formatDegradedFallback(null, output);
  }

  if ((process.env.TAVILY_API_KEY ?? "").trim().length === 0) {
    console.log(
      JSON.stringify({ event: "ai_verification_skipped", reason: "tavily_api_key_not_configured" })
    );
    return formatDegradedFallback(null, output);
  }

  const aiAttachment =
    attachment?.mediaBuffer && attachment.mimeDeclared
      ? { buffer: attachment.mediaBuffer, mimeType: attachment.mimeDeclared }
      : undefined;

  try {
    const aiVerdict = await runAiVerification(output, aiAttachment);
    const finalVerdict = applyPostProcessingGuardrail(output, aiVerdict);
    console.log(
      JSON.stringify({
        event: "ai_verification_complete",
        status: finalVerdict.status,
        kategori: finalVerdict.kategori,
        llmScore: finalVerdict.llmScore,
        ruleFloor: finalVerdict.ruleFloor,
        finalScore: finalVerdict.finalScore,
        floorApplied: finalVerdict.floorApplied,
        confidence: finalVerdict.confidence,
        sourceCount: finalVerdict.verifiedSources.length
      })
    );

    return formatVerdictForWhatsApp(finalVerdict);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_verification_degraded",
        error: err instanceof Error ? err.message : "unknown_error"
      })
    );
    return formatDegradedFallback(err, output);
  }
}
