import { hashAndInspectStream } from "../preprocess/fileInspector.js";
import type { StreamedAttachment } from "../preprocess/preprocess.types.js";
import type { GowaReplyInput } from "./webhook.types.js";

const SEND_TIMEOUT_MS = 5_000;
const DOWNLOAD_TIMEOUT_MS = 8_000;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

function buildGowaHeaders(deviceId: string, includeJsonContentType: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Device-Id": deviceId
  };
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }

  const basicUser = process.env.GOWA_BASIC_USER?.trim() ?? "";
  const basicPass = process.env.GOWA_BASIC_PASS ?? "";
  if (basicUser.length > 0) {
    headers["Authorization"] = `Basic ${Buffer.from(`${basicUser}:${basicPass}`).toString("base64")}`;
  }

  return headers;
}

function getGowaBaseUrl(): string {
  return (process.env.GOWA_BASE_URL?.trim() || "http://gowa:3000").replace(/\/+$/, "");
}

export async function sendGowaReply(input: GowaReplyInput): Promise<void> {
  const baseUrl = getGowaBaseUrl();
  const headers = buildGowaHeaders(input.deviceId, true);

  const payload = {
    phone: input.chatId,
    message: input.message,
    reply_message_id: input.replyMessageId
  };

  const res = await fetch(`${baseUrl}/send/message`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(`GOWA send failed with HTTP ${res.status}`);
  }
}

export async function downloadGowaMedia(
  messageId: string,
  deviceId: string,
  meta?: { filename?: string | undefined; mimeDeclared?: string | undefined }
): Promise<StreamedAttachment | undefined> {
  const baseUrl = getGowaBaseUrl();
  const headers = buildGowaHeaders(deviceId, false);

  try {
    const res = await fetch(
      `${baseUrl}/message/${encodeURIComponent(messageId)}/download`,
      {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
      }
    );
    if (!res.ok || !res.body) {
      console.warn(
        JSON.stringify({
          event: "gowa_media_download_failed",
          status: res.status
        })
      );
      return undefined;
    }

    return await hashAndInspectStream(res.body, {
      filename: meta?.filename,
      mimeDeclared: meta?.mimeDeclared,
      maxBytes: MAX_MEDIA_BYTES
    });
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "gowa_media_download_failed",
        error: err instanceof Error ? err.message : "unknown_error"
      })
    );
    return undefined;
  }
}
