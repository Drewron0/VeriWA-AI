import { z } from "zod";

const mediaFieldSchema = z.union([z.string(), z.record(z.string(), z.unknown())]);

export const gowaMessageWebhookSchema = z.object({
  device_id: z.string().trim().min(1),
  event: z.literal("message"),
  payload: z.object({
    id: z.string().trim().min(1),
    chat_id: z.string().trim().min(1),
    from: z.string().trim().min(1),
    body: z.string().default(""),
    is_from_me: z.boolean(),
    document: mediaFieldSchema.optional(),
    image: mediaFieldSchema.optional(),
    audio: mediaFieldSchema.optional(),
    video: mediaFieldSchema.optional(),
    media_info: z
      .object({
        mime_type: z.string().optional(),
        file_name: z.string().optional(),
        file_length: z.number().optional()
      })
      .optional()
  })
});

export interface IncomingMessage {
  readonly id: string;
  readonly chatId: string;
  readonly from: string;
  readonly body: string;
  readonly deviceId: string;
  readonly hasAttachment: boolean;
  readonly attachmentFilename?: string | undefined;
  readonly attachmentMime?: string | undefined;
}

export interface GowaReplyInput {
  readonly chatId: string;
  readonly message: string;
  readonly replyMessageId: string;
  readonly deviceId: string;
}
