import { z } from "zod";

export const gowaMessageWebhookSchema = z.object({
  device_id: z.string().trim().min(1),
  event: z.literal("message"),
  payload: z.object({
    id: z.string().trim().min(1),
    chat_id: z.string().trim().min(1),
    from: z.string().trim().min(1),
    body: z.string().default(""),
    is_from_me: z.boolean()
  })
});

export interface IncomingMessage {
  readonly id: string;
  readonly chatId: string;
  readonly from: string;
  readonly body: string;
  readonly deviceId: string;
}

export interface GowaReplyInput {
  readonly chatId: string;
  readonly message: string;
  readonly replyMessageId: string;
  readonly deviceId: string;
}
