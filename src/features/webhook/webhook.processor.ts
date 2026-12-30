import { runPreProcess } from "../preprocess/preprocess.service.js";
import type { RouteDecision } from "../preprocess/preprocess.types.js";
import { decideRoute } from "../preprocess/router.js";
import { downloadGowaMedia } from "./gowa.client.js";
import type { IncomingMessage } from "./webhook.types.js";

export async function processContent(message: IncomingMessage): Promise<RouteDecision> {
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

  return route;
}
