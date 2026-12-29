import type { GowaReplyInput } from "./webhook.types.js";

export async function sendGowaReply(input: GowaReplyInput): Promise<void> {
  const baseUrl = (process.env.GOWA_BASE_URL?.trim() || "http://gowa:3000").replace(/\/+$/, "");

  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };

  if (input.deviceId) {
    headers["X-Device-Id"] = input.deviceId;
  }

  const basicUser = process.env.GOWA_BASIC_USER?.trim() ?? "";
  const basicPass = process.env.GOWA_BASIC_PASS ?? "";
  if (basicUser.length > 0) {
    headers["Authorization"] = `Basic ${Buffer.from(`${basicUser}:${basicPass}`).toString("base64")}`;
  }

  const payload: Record<string, string> = {
    phone: input.chatId,
    message: input.message
  };
  if (input.replyMessageId) {
    payload.reply_message_id = input.replyMessageId;
  }

  const res = await fetch(`${baseUrl}/send/message`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5_000)
  });

  if (!res.ok) {
    throw new Error(`GOWA send failed with HTTP ${res.status}`);
  }
}
