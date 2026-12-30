import { z } from "zod";

const gowaCaptionedMediaSchema = z.object({
  path: z.string().trim().min(1),
  caption: z.string().default("")
});

const gowaMediaFieldSchema = z.union([
  z.string().trim().min(1),
  gowaCaptionedMediaSchema
]);

const gowaMediaInfoSchema = z.object({
  file_length: z.number().int().nonnegative(),
  file_sha256: z.string().min(1),
  mime_type: z.string().min(1),
  file_name: z.string().min(1).optional(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  seconds: z.number().int().nonnegative().optional()
});

export const gowaMessageWebhookSchema = z.object({
  device_id: z.string().trim().min(1),
  device_jid: z.string().trim().min(1).optional(),
  event: z.literal("message"),
  timestamp: z.string().min(1).optional(),
  payload: z.object({
    id: z.string().trim().min(1),
    chat_id: z.string().trim().min(1),
    chat_lid: z.string().trim().min(1).optional(),
    from: z.string().trim().min(1),
    from_lid: z.string().trim().min(1).optional(),
    from_name: z.string().optional(),
    body: z.string().default(""),
    is_from_me: z.boolean(),
    is_business: z.boolean().optional(),
    sender_display_name: z.string().optional(),
    timestamp: z.string().min(1).optional(),
    verified_level: z.string().optional(),
    verified_name: z.string().optional(),
    document: gowaMediaFieldSchema.optional(),
    image: gowaMediaFieldSchema.optional(),
    video: gowaMediaFieldSchema.optional(),
    audio: z.string().trim().min(1).optional(),
    media_info: gowaMediaInfoSchema.optional()
  })
});

export interface IncomingMessage {
  readonly id: string;
  readonly chatId: string;
  readonly from: string;
  readonly body: string;
  readonly deviceId: string;
  readonly hasAttachment: boolean;
  readonly attachmentType?: "document" | "image" | "video" | "audio" | undefined;
  readonly attachmentPath?: string | undefined;
  readonly attachmentFilename?: string | undefined;
  readonly attachmentMime?: string | undefined;
  readonly attachmentSha256Base64?: string | undefined;
  readonly attachmentFileLength?: number | undefined;
}

export interface GowaReplyInput {
  readonly chatId: string;
  readonly message: string;
  readonly replyMessageId: string;
  readonly deviceId: string;
}
