import type { Request, Response } from "express";
import { sendGowaReply } from "./gowa.client.js";
import { messageDeduplicator } from "./messageDeduplicator.js";
import { RATE_LIMIT_COOLDOWN_MESSAGE, senderRateLimiter } from "./rateLimiter.js";
import { processContent } from "../verification/verification.service.js";
import { gowaMessageWebhookSchema, type IncomingMessage } from "./webhook.types.js";
import { ReplyMessage } from "../verification/verification.types.js";

// Single stateless webhook receiver for GOWA (protected by HMAC-SHA256 middleware).
export function handleGowaWebhook(req: Request, res: Response): void {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    res.status(400).json({ ok: false, error: "INVALID_JSON_OBJECT" });
    return;
  }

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

  const parsed = gowaMessageWebhookSchema.safeParse(body);

  if (!parsed.success) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "invalid_or_non_message_event" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  const { device_id: deviceId, payload } = parsed.data;

  // Drop outgoing/self events to prevent infinite reply echo loops.
  // Gowa also trigger webhook even it is sending a message, not only receiving a message
  if (payload.is_from_me) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "from_me" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  // Private chats only: skip groups, status broadcasts, and channels.
  const lowerChat = payload.chat_id.toLowerCase();
  const lowerFrom = payload.from.toLowerCase();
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

  // Claim message ID before rate limiting so GOWA retries neither re-run AI nor burn quota.
  if (!messageDeduplicator.claim(payload.id)) {
    console.log(JSON.stringify({ event: "webhook_skipped", reason: "duplicate_message_id" }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  // Rate Limit Silent (7th, 8th,... message)
  const rateDecision = senderRateLimiter.check(payload.from);
  if (rateDecision === "limit_silent") {
    console.log(JSON.stringify({ event: "webhook_rate_limited", noticeSent: false }));
    res.status(200).json({ ok: true, receivedAt });
    return;
  }

  let attachmentType: IncomingMessage["attachmentType"];
  let rawMediaField: string | { path: string; caption: string } | undefined;
  if (payload.document !== undefined) {
    attachmentType = "document";
    rawMediaField = payload.document;
  } else if (payload.image !== undefined) {
    attachmentType = "image";
    rawMediaField = payload.image;
  } else if (payload.video !== undefined) {
    attachmentType = "video";
    rawMediaField = payload.video;
  } else if (payload.audio !== undefined) {
    attachmentType = "audio";
    rawMediaField = payload.audio;
  }

  const attachmentPath =
    typeof rawMediaField === "string" ? rawMediaField : rawMediaField?.path;
  const attachmentFilename = payload.media_info?.file_name ?? attachmentPath;
  const attachmentMime = payload.media_info?.mime_type;
  const attachmentSha256Base64 = payload.media_info?.file_sha256;
  const attachmentFileLength = payload.media_info?.file_length;

  const message: IncomingMessage = {
    id: payload.id,
    chatId: payload.chat_id,
    from: payload.from,
    body: payload.body,
    deviceId,
    hasAttachment: attachmentPath !== undefined,
    attachmentType,
    attachmentPath,
    attachmentFilename,
    attachmentMime,
    attachmentSha256Base64,
    attachmentFileLength
  };

  // Acknowledge immediately so slow AI/media calls never trigger GOWA retry storms.
  res.status(200).json({ ok: true, receivedAt });

  void (async () => {
    let replyText: ReplyMessage;
    try {
      if (rateDecision === "limit_with_notice") {
        console.log(JSON.stringify({ event: "webhook_rate_limited", noticeSent: true }));
        replyText = RATE_LIMIT_COOLDOWN_MESSAGE;
      } else {
        replyText = await processContent(message);
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "webhook_processing_failed",
          error: err instanceof Error ? err.message : "unknown_error"
        })
      );
      return;
    }

    try {
      await sendGowaReply({
        chatId: message.chatId,
        message: replyText,
        replyMessageId: message.id,
        deviceId: message.deviceId
      });
      console.log(JSON.stringify({ event: "webhook_replied", receivedAt }));
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "webhook_reply_failed",
          error: err instanceof Error ? err.message : "unknown_error"
        })
      );
    }
  })();
}
