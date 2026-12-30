import crypto from "node:crypto";
import { z } from "zod";
import { ValidationError } from "../utils/errors.js";
import type { ChatType, IncomingMedia, MessageContentType, NormalizedIncomingMessage } from "../types/contracts.js";

const gowaEnvelopeSchema = z.object({
  event: z.string().optional(),
  device_id: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  message_id: z.string().optional(),
  id: z.string().optional(),
  from: z.string().optional(),
  sender: z.string().optional(),
  chat_id: z.string().optional(),
  is_from_me: z.boolean().optional(),
  from_me: z.boolean().optional(),
  body: z.string().optional(),
  text: z.string().optional(),
  type: z.string().optional(),
  timestamp: z.union([z.number(), z.string()]).optional()
}).passthrough();

export interface ParseWebhookOptions {
  senderHashPepper: string;
  maxTextChars: number;
  botMentionKeywords: readonly string[];
  nowMs?: number;
}

// Strip WhatsApp multi-device companion suffix (e.g. 62812:12@s.whatsapp.net -> 62812@s.whatsapp.net).
export function canonicalizeJid(rawJid: string): string {
  const trimmed = rawJid.trim().toLowerCase();
  const atIndex = trimmed.indexOf("@");
  if (atIndex === -1) return trimmed;
  const userPart = trimmed.slice(0, atIndex);
  const domainPart = trimmed.slice(atIndex);
  const colonIndex = userPart.indexOf(":");
  const baseUser = colonIndex === -1 ? userPart : userPart.slice(0, colonIndex);
  return `${baseUser}${domainPart}`;
}

export function hashSenderKey(canonicalJid: string, pepper: string): string {
  return crypto.createHmac("sha256", pepper).update(canonicalJid, "utf8").digest("hex").slice(0, 24);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractVcardUrls(vcard: string): string {
  const lines = vcard.split(/\r?\n/);
  const urls: string[] = [];
  for (const line of lines) {
    const match = line.match(/^(?:item\d+\.)?URL(?:;[^:]*)?:(.+)$/i);
    if (match?.[1]) {
      urls.push(match[1].trim());
    }
  }
  return urls.join("\n");
}

function detectContentAndMedia(
  eventName: string,
  data: Record<string, unknown>,
  maxTextChars: number
): { contentType: MessageContentType; text: string; quotedText: string | null; media: IncomingMedia | null; isForwarded: boolean } {
  const loweredEvent = eventName.toLowerCase();
  const messageObj = asRecord(data["message"]);
  if (data["message"] !== undefined && messageObj === null && typeof data["message"] !== "string") {
    throw new ValidationError("Malformed message field in webhook payload");
  }

  if (loweredEvent.includes("reaction") || asRecord(data["reaction"])) {
    return { contentType: "reaction", text: "", quotedText: null, media: null, isForwarded: false };
  }
  if (loweredEvent.includes("revoke") || loweredEvent.includes("delete") || asRecord(data["revoked"])) {
    return { contentType: "revoked", text: "", quotedText: null, media: null, isForwarded: false };
  }
  if (loweredEvent.includes("receipt") || loweredEvent.includes("protocol") || loweredEvent.includes("presence")) {
    return { contentType: "unsupported", text: "", quotedText: null, media: null, isForwarded: false };
  }

  const rawType = asString(data["type"]).toLowerCase();
  const rawMessageText =
    (typeof data["message"] === "string" ? data["message"] : "") ||
    asString(messageObj?.["text"]) ||
    asString(messageObj?.["conversation"]) ||
    asString(data["body"]) ||
    asString(data["text"]);

  const caption = asString(data["caption"]) || asString(messageObj?.["caption"]);
  const quotedObj = asRecord(data["quoted_message"]) ?? asRecord(data["replied_message"]) ?? asRecord(messageObj?.["quoted"]);
  const quotedRaw =
    asString(data["quoted_text"]) ||
    asString(data["quoted_body"]) ||
    asString(data["replied_text"]) ||
    asString(quotedObj?.["text"]) ||
    asString(quotedObj?.["body"]) ||
    asString(quotedObj?.["caption"]);
  const quotedText = quotedRaw.length > 0 ? quotedRaw.slice(0, maxTextChars) : null;
  const isForwarded = Boolean(data["is_forwarded"] ?? data["forwarded"] ?? (Number(data["forwarding_score"] ?? 0) > 0));

  const rawImage = data["image"] ?? messageObj?.["image"];
  const imageObj = typeof rawImage === "string" && rawImage ? { path: rawImage } : asRecord(rawImage);
  // GOWA v10 sends a static file path, or a path and caption, after auto-download.
  const voice = data["audio"] ?? data["ptt"] ?? messageObj?.["audio"];
  const audioObj = typeof voice === "string" && voice ? { path: voice } : asRecord(voice);
  const rawDoc = data["document"] ?? data["file"] ?? messageObj?.["document"];
  const docObj = typeof rawDoc === "string" && rawDoc ? { path: rawDoc } : asRecord(rawDoc);
  const rawVideo = data["video"] ?? messageObj?.["video"];
  const videoObj = typeof rawVideo === "string" && rawVideo ? { path: rawVideo } : asRecord(rawVideo);
  const mediaInfo = asRecord(data["media_info"]);
  const stickerObj = asRecord(data["sticker"]) ?? asRecord(messageObj?.["sticker"]);
  const locationObj = asRecord(data["location"]) ?? asRecord(messageObj?.["location"]);
  const contactObj = asRecord(data["contact"]) ?? asRecord(messageObj?.["contact"]);

  const buildMedia = (obj: Record<string, unknown> | null, fallbackMime?: string): IncomingMedia => {
    const filename = asString(obj?.["filename"] ?? obj?.["file_name"] ?? mediaInfo?.["file_name"] ?? data["filename"]);
    const mimeDeclared = asString(obj?.["mime_type"] ?? obj?.["mimetype"] ?? mediaInfo?.["mime_type"] ?? data["mime_type"]) || fallbackMime;
    const downloadUrl = asString(obj?.["url"] ?? obj?.["media_url"] ?? obj?.["path"] ?? data["media_url"]);
    const rawByteLen = obj?.["file_length"] ?? obj?.["size"] ?? mediaInfo?.["file_length"] ?? data["file_length"];
    const byteLength = typeof rawByteLen === "number" && Number.isFinite(rawByteLen) ? rawByteLen : undefined;
    const base64Data = asString(obj?.["base64"] ?? data["media_base64"]);
    const media: IncomingMedia = {};
    if (filename) media.filename = filename;
    if (mimeDeclared) media.mimeDeclared = mimeDeclared;
    if (downloadUrl) media.downloadUrl = downloadUrl;
    if (byteLength !== undefined) media.byteLength = byteLength;
    if (base64Data) {
      media.bufferRef = Buffer.from(base64Data, "base64");
      media.byteLength = media.bufferRef.length;
    }
    return media;
  };

  if (rawType === "reaction") {
    return { contentType: "reaction", text: "", quotedText: null, media: null, isForwarded };
  }
  if (rawType === "revoked" || rawType === "deleted") {
    return { contentType: "revoked", text: "", quotedText: null, media: null, isForwarded };
  }
  if (imageObj || rawType === "image" || rawType === "view_once_image") {
    return {
      contentType: "image",
      text: (caption || rawMessageText || asString(imageObj?.["caption"])).slice(0, maxTextChars),
      quotedText,
      media: buildMedia(imageObj, "image/jpeg"),
      isForwarded
    };
  }
  if (audioObj || rawType === "audio" || rawType === "ptt" || rawType === "voice") {
    return {
      contentType: "audio",
      text: (caption || rawMessageText || asString(audioObj?.["caption"])).slice(0, maxTextChars),
      quotedText,
      media: buildMedia(audioObj, "audio/ogg"),
      isForwarded
    };
  }
  if (docObj || rawType === "document" || rawType === "file") {
    return {
      contentType: "file",
      text: (caption || rawMessageText || asString(docObj?.["caption"])).slice(0, maxTextChars),
      quotedText,
      media: buildMedia(docObj),
      isForwarded
    };
  }
  if (videoObj || rawType === "video") {
    const videoText = (caption || rawMessageText || asString(videoObj?.["caption"])).slice(0, maxTextChars);
    return {
      contentType: videoText.length > 0 ? "text" : "unsupported",
      text: videoText,
      quotedText,
      media: null,
      isForwarded
    };
  }
  if (stickerObj || rawType === "sticker") {
    return { contentType: "sticker", text: "", quotedText, media: null, isForwarded };
  }
  if (locationObj || rawType === "location") {
    const locName = asString(locationObj?.["name"] ?? locationObj?.["address"]);
    return { contentType: "location", text: locName.slice(0, maxTextChars), quotedText, media: null, isForwarded };
  }
  if (contactObj || rawType === "contact" || rawType === "vcard") {
    const vcard = asString(contactObj?.["vcard"] ?? data["vcard"]);
    const extracted = extractVcardUrls(vcard);
    return {
      contentType: "contact",
      text: [asString(contactObj?.["display_name"]), extracted].filter(Boolean).join("\n").slice(0, maxTextChars),
      quotedText,
      media: null,
      isForwarded
    };
  }
  if (rawMessageText.length > 0 || caption.length > 0 || rawType === "text" || rawType === "") {
    if (rawMessageText.length === 0 && caption.length === 0 && rawType === "" && quotedText === null) {
      return { contentType: "unsupported", text: "", quotedText: null, media: null, isForwarded };
    }
    return {
      contentType: "text",
      text: (rawMessageText || caption).slice(0, maxTextChars),
      quotedText,
      media: null,
      isForwarded
    };
  }

  return { contentType: "unsupported", text: "", quotedText, media: null, isForwarded };
}

export function parseGowaWebhookPayload(
  rawBody: unknown,
  options: ParseWebhookOptions
): NormalizedIncomingMessage {
  const envelopeParsed = gowaEnvelopeSchema.safeParse(rawBody);
  if (!envelopeParsed.success) {
    throw new ValidationError("Malformed GOWA webhook JSON envelope");
  }

  const envelope = envelopeParsed.data;
  const data: Record<string, unknown> = envelope.payload ? envelope.payload : (envelope as Record<string, unknown>);
  const eventName = asString(envelope.event);

  const rawMessageId =
    asString(data["message_id"]) ||
    asString(data["id"]) ||
    asString(envelope.message_id) ||
    asString(envelope.id);

  const rawChatId = asString(data["chat_id"]) || asString(envelope.chat_id);
  const rawSender =
    asString(data["from"]) ||
    asString(data["sender"]) ||
    asString(envelope.from) ||
    asString(envelope.sender);

  const isNonActionableEvent =
    eventName.toLowerCase().includes("receipt") ||
    eventName.toLowerCase().includes("protocol") ||
    eventName.toLowerCase().includes("reaction") ||
    eventName.toLowerCase().includes("revoke");

  if (!rawMessageId && !isNonActionableEvent) {
    throw new ValidationError("Missing message_id in webhook payload");
  }
  if (!rawSender && !rawChatId && !isNonActionableEvent) {
    throw new ValidationError("Missing sender JID in webhook payload");
  }

  const canonicalSender = canonicalizeJid(rawSender || rawChatId || "unknown@s.whatsapp.net");
  const chatJid = rawChatId ? canonicalizeJid(rawChatId) : canonicalSender;
  const isNonPrivateChannel =
    chatJid.endsWith("@broadcast") ||
    chatJid.endsWith("@newsletter") ||
    canonicalSender.endsWith("@broadcast") ||
    canonicalSender.endsWith("@newsletter");
  const chatType: ChatType = chatJid.endsWith("@g.us") ? "group" : "dm";
  const isFromMe = Boolean(data["is_from_me"] ?? data["from_me"] ?? envelope.is_from_me ?? envelope.from_me ?? false);
  const deviceId = asString(envelope.device_id ?? data["device_id"]);

  const extracted = isNonPrivateChannel
    ? { contentType: "unsupported" as MessageContentType, text: "", quotedText: null, media: null, isForwarded: false }
    : detectContentAndMedia(eventName, data, options.maxTextChars);

  const mentionText = extracted.text.toLowerCase();
  const isMentioningBot =
    Boolean(data["is_mentioned"] ?? data["mentioned_bot"]) ||
    options.botMentionKeywords.some((kw) => mentionText.includes(kw));

  const senderKey = hashSenderKey(canonicalSender, options.senderHashPepper);

  return {
    requestId: crypto.randomUUID(),
    messageId: rawMessageId || `event-${crypto.randomUUID()}`,
    senderKey,
    chatType,
    isFromMe,
    isForwarded: extracted.isForwarded,
    isMentioningBot,
    contentType: extracted.contentType,
    rawText: extracted.text,
    quotedText: extracted.quotedText,
    media: extracted.media,
    receivedAtMs: options.nowMs ?? Date.now(),
    replyToJid: chatJid,
    ...(deviceId ? { deviceId } : {})
  };
}
