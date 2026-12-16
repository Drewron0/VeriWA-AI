import type { IngressResult, NormalizedIncomingMessage, PipelineDependencies } from "../types/contracts.js";

export function runStage01Ingress(
  msg: NormalizedIncomingMessage,
  deps: PipelineDependencies
): IngressResult {
  // 1. Prevent infinite self-reply loops from bot's own echoed messages.
  if (msg.isFromMe) {
    return { action: "ignored_self_echo" };
  }

  // 2. Acknowledge and skip non-actionable event types so GOWA stops retrying.
  if (msg.contentType === "reaction" || msg.contentType === "revoked" || msg.contentType === "unsupported") {
    return { action: "ignored_non_actionable" };
  }

  // 3. Respect group-chat noise policy unless bot is explicitly mentioned.
  if (msg.chatType === "group" && deps.config.ignoreGroupUnlessMentioned && !msg.isMentioningBot) {
    return { action: "ignored_group_noise" };
  }

  // 4. Atomic idempotency deduplication before consuming rate-limit budget on webhook retries.
  const dedupKey = `dedup:${msg.messageId}`;
  const claimed = deps.dedupStore.setIfAbsent(dedupKey, "in_flight", deps.config.dedupTtlMs);
  if (!claimed) {
    return { action: "duplicate_ignored" };
  }

  const releaseDedup = (): void => {
    deps.dedupStore.delete(dedupKey);
  };

  // 5. Per-sender fixed-window rate limiter with single cooldown notice per window (anti-ban).
  const rateKey = `rate:${msg.senderKey}`;
  const rateResult = deps.rateLimitStore.incrementWithWindow(
    rateKey,
    deps.config.rateLimitWindowMs,
    deps.config.rateLimitMaxRequests
  );
  if (!rateResult.allowed) {
    const cooldownKey = `cool:${msg.senderKey}`;
    const sendCooldownNotice =
      rateResult.firstExceeded ||
      deps.cooldownNoticeStore.setIfAbsent(cooldownKey, true, deps.config.rateLimitWindowMs);
    if (rateResult.firstExceeded) {
      deps.cooldownNoticeStore.set(cooldownKey, true, deps.config.rateLimitWindowMs);
    }
    return {
      action: "rate_limited",
      sendCooldownNotice,
      retryAfterMs: rateResult.retryAfterMs,
      releaseDedup
    };
  }

  return { action: "process", releaseDedup };
}
