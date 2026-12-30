import crypto from "node:crypto";

export type RateLimitDecision = "allow" | "limit_with_notice" | "limit_silent";

export const RATE_LIMIT_COOLDOWN_MESSAGE =
  "Too many messages in a short time. Please wait a moment before sending another message.";

export interface RateLimiterOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly maxEntries: number;
  readonly now?: () => number;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
  noticeSent: boolean;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 5;
const DEFAULT_MAX_ENTRIES = 5_000;

// TODO: Swap in-memory rate-limit Map for Redis when scaling beyond a single replica.
export class FixedWindowRateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(options: RateLimiterOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.maxEntries = options.maxEntries;
    this.now = options.now ?? (() => Date.now());

    this.sweepTimer = setInterval(() => {
      const currentTime = this.now();
      for (const [key, entry] of this.entries) {
        if (currentTime >= entry.resetAt) {
          this.entries.delete(key);
        }
      }
    }, Math.max(this.windowMs, 10_000));
    this.sweepTimer.unref();
  }

  check(senderId: string): RateLimitDecision {
    const currentTime = this.now();
    // Hash sender JIDs so raw phone numbers never sit in memory.
    const secret = process.env.GOWA_WEBHOOK_SECRET?.trim() || "veriwa-local-pepper";
    const key = crypto
      .createHmac("sha256", secret)
      .update(senderId.trim().toLowerCase())
      .digest("hex");

    const existing = this.entries.get(key);
    if (!existing || currentTime >= existing.resetAt) {
      if (existing) {
        this.entries.delete(key);
      }

      if (this.entries.size >= this.maxEntries) {
        for (const [entryKey, entry] of this.entries) {
          if (currentTime >= entry.resetAt) {
            this.entries.delete(entryKey);
          }
        }
      }
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }

      this.entries.set(key, {
        count: 1,
        resetAt: currentTime + this.windowMs,
        noticeSent: false
      });
      return "allow";
    }

    if (existing.count < this.maxRequests) {
      existing.count += 1;
      return "allow";
    }

    if (!existing.noticeSent) {
      existing.noticeSent = true;
      return "limit_with_notice";
    }

    return "limit_silent";
  }

  size(): number {
    return this.entries.size;
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    this.entries.clear();
  }
}

let defaultLimiter: FixedWindowRateLimiter | null = null;

export function checkSenderRateLimit(senderId: string): RateLimitDecision {
  if (!defaultLimiter) {
    const parsedWindow = Number(process.env.RATE_LIMIT_WINDOW_MS ?? String(DEFAULT_WINDOW_MS));
    const windowMs =
      Number.isInteger(parsedWindow) && parsedWindow >= 1_000 && parsedWindow <= 3_600_000
        ? parsedWindow
        : DEFAULT_WINDOW_MS;

    const parsedMax = Number(process.env.RATE_LIMIT_MAX_REQUESTS ?? String(DEFAULT_MAX_REQUESTS));
    const maxRequests =
      Number.isInteger(parsedMax) && parsedMax >= 1 && parsedMax <= 500
        ? parsedMax
        : DEFAULT_MAX_REQUESTS;

    defaultLimiter = new FixedWindowRateLimiter({
      windowMs,
      maxRequests,
      maxEntries: DEFAULT_MAX_ENTRIES
    });
  }

  return defaultLimiter.check(senderId);
}

export function resetSenderRateLimiter(): void {
  if (defaultLimiter) {
    defaultLimiter.dispose();
    defaultLimiter = null;
  }
}

export function disposeSenderRateLimiter(): void {
  resetSenderRateLimiter();
}
