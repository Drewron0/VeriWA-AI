export interface IncomingMessage {
  readonly id: string | null;
  readonly chatId: string;
  readonly from: string;
  readonly body: string;
  readonly deviceId: string | null;
}

export interface GowaReplyInput {
  readonly chatId: string;
  readonly message: string;
  readonly replyMessageId: string | null;
  readonly deviceId: string | null;
}
