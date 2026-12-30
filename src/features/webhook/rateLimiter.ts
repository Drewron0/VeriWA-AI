import crypto from "node:crypto";

export type RateLimitDecision = "allow" | "limit_with_notice" | "limit_silent";

export const RATE_LIMIT_COOLDOWN_MESSAGE =
  "Too many messages in a short time. Please wait a moment before sending another message.";

interface RateLimitEntry {
  count: number;
  resetAt: number;
  noticeSent: boolean;
}

// TODO: Swap in-memory rate-limit Map for Redis when scaling beyond a single replica.
export class RateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>();
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(
    private readonly maxRequests = 5,
    private readonly windowMs = 60_000,
    private readonly maxEntries = 5_000
  ) {
    this.sweepTimer = setInterval(() => this.pruneExpired(), Math.max(windowMs, 10_000));
    this.sweepTimer.unref();
  }

  check(senderId: string): RateLimitDecision {
    const now = Date.now();
    // Hash sender JIDs so raw phone numbers never sit in memory.
    const secret = process.env.GOWA_WEBHOOK_SECRET?.trim() || "veriwa-local-pepper";
    const key = crypto
      .createHmac("sha256", secret)
      .update(senderId.trim().toLowerCase())
      .digest("hex");

    const entry = this.entries.get(key);
    if (!entry || now >= entry.resetAt) {
      this.entries.delete(key);
      if (this.entries.size >= this.maxEntries) {
        this.pruneExpired(now);
      }
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }

      this.entries.set(key, { count: 1, resetAt: now + this.windowMs, noticeSent: false });
      return "allow";
    }

    if (entry.count < this.maxRequests) {
      entry.count += 1;
      return "allow";
    }

    if (!entry.noticeSent) {
      entry.noticeSent = true;
      return "limit_with_notice";
    }

    return "limit_silent";
  }

  clear(): void {
    this.entries.clear();
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    this.entries.clear();
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, entry] of this.entries) {
      if (now >= entry.resetAt) {
        this.entries.delete(key);
      }
    }
  }
}

const rawMax = Number(process.env.RATE_LIMIT_MAX_REQUESTS);
const rawWindow = Number(process.env.RATE_LIMIT_WINDOW_MS);

export const senderRateLimiter = new RateLimiter(
  Number.isInteger(rawMax) && rawMax >= 1 ? rawMax : 5,
  Number.isInteger(rawWindow) && rawWindow >= 1_000 ? rawWindow : 60_000
);
