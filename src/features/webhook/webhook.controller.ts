import type { Request, Response } from "express";
import { sendGowaReply } from "./gowa.client.js";
import { processContent } from "./webhook.processor.js";
import type { IncomingMessage } from "./webhook.types.js";

// Single stateless webhook receiver for GOWA (protected by HMAC-SHA256 middleware).
export async function handleGowaWebhook(req: Request, res: Response): Promise<void> {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    res.status(400).json({ ok: false, error: "INVALID_JSON_OBJECT" });
    return;
  }
  console.log(JSON.stringify(req.body, null, 2));

  const receivedAt = new Date().toISOString();
  const keys = Object.keys(body);
  const contentLength = Number(req.headers["content-length"] ?? 0);

  // Log safe metadata only so raw message bodies and phone numbers never reach stdout.
  console.log(
    JSON.stringify({
      event: "webhook_received",
      receivedAt,
      keyCount: keys.length,
      keys,
      contentLength: Number.isFinite(contentLength) ? contentLength : 0
    })
  );

  const record = body as Record<string, unknown>;
  const eventName = typeof record.event === "string" ? record.event.trim().toLowerCase() : "";
  if (eventName !== "message") {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "non_message_event" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  const rawPayload = record.payload;
  if (typeof rawPayload !== "object" || rawPayload === null || Array.isArray(rawPayload)) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "missing_payload" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  const payload = rawPayload as Record<string, unknown>;
  // Drop outgoing/self events to prevent infinite reply echo loops.
  if (payload.is_from_me === true || payload.from_me === true) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "from_me" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  const rawChatId = typeof payload.chat_id === "string" ? payload.chat_id.trim() : "";
  const rawFrom = typeof payload.from === "string" ? payload.from.trim() : "";
  const chatId = rawChatId || rawFrom;
  const from = rawFrom || chatId;

  if (chatId.length === 0) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "missing_chat_id" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  // Private chats only: skip groups, status broadcasts, and channels.
  const lowerChat = chatId.toLowerCase();
  const lowerFrom = from.toLowerCase();
  if (
    lowerChat.endsWith("@g.us") ||
    lowerChat.endsWith("@broadcast") ||
    lowerChat.endsWith("@newsletter") ||
    lowerFrom.endsWith("@g.us") ||
    lowerFrom.endsWith("@broadcast") ||
    lowerFrom.endsWith("@newsletter")
  ) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "non_private_chat" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  const bodyText =
    typeof payload.body === "string"
      ? payload.body
      : typeof payload.text === "string"
        ? payload.text
        : "";
  const id = typeof payload.id === "string" && payload.id.trim().length > 0 ? payload.id.trim() : null;
  const deviceId =
    typeof record.device_id === "string" && record.device_id.trim().length > 0
      ? record.device_id.trim()
      : null;

  const message: IncomingMessage = { id, chatId, from, body: bodyText, deviceId };
  const replyText = processContent(message);

  try {
    await sendGowaReply({
      chatId: message.chatId,
      message: replyText,
      replyMessageId: message.id,
      deviceId: message.deviceId
    });
    console.log(JSON.stringify({ event: "webhook_replied", receivedAt }));
  } catch (err) {
    // Still return 200 so GOWA does not retry 5x and send duplicate replies.
    console.error(
      JSON.stringify({
        event: "webhook_reply_failed",
        error: err instanceof Error ? err.message : "unknown_error"
      })
    );
  }

  res.status(200).json({ ok: true, receivedAt });
}
