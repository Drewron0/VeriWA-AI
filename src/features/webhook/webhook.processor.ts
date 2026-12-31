import { runAiVerification } from "../ai-verification/aiVerification.service.js";
import { runPreProcess } from "../preprocess/preprocess.service.js";
import { decideRoute } from "../preprocess/decisionRoute.js";
import { downloadGowaMedia } from "./gowa.client.js";
import {
  formatDegradedFallback,
  HARD_BLOCK_MESSAGE,
  TOO_BRIEF_MESSAGE
} from "./replyMessages.js";
import type { IncomingMessage } from "./webhook.types.js";

export async function processContent(message: IncomingMessage): Promise<string> {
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
    const verdict = await runAiVerification(output, aiAttachment);
    console.log(
      JSON.stringify({
        event: "ai_verification_complete",
        kategori: verdict.kategori,
        riskScore: verdict.riskScore,
        confidence: verdict.confidence,
        sourceCount: verdict.verifiedSources.length
      })
    );

    const lines = [
      `Kategori: ${verdict.kategori}`,
      `Skor Risiko: ${verdict.riskScore}/100`,
      `Confidence level : ${verdict.confidence}`,
      `Alasan: ${verdict.alasan}`
    ];
    if (verdict.verifiedSources.length > 0) {
      lines.push("Sumber:");
      for (const src of verdict.verifiedSources) {
        lines.push(`- ${src.title}: ${src.url}`);
      }
    }
    return lines.join("\n");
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
