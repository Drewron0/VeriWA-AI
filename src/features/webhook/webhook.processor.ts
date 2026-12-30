import type { IncomingMessage } from "./webhook.types.js";

export function processContent(message: IncomingMessage): string {
  void message;
  return "Hello";
}
