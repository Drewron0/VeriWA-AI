import type { IncomingMessage } from "./webhook.types.js";

// Simplified placeholder processor before the full detection pipeline is wired in.
export function processContent(message: IncomingMessage): string {
  void message;
  return "Hello";
}
