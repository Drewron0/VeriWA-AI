// TODO: swap in-memory deduplication for Redis SET NX EX when running multiple replicas.
export class MessageDeduplicator {
  private readonly seen = new Map<string, number>();
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(
    private readonly ttlMs = 600_000,
    private readonly maxEntries = 10_000
  ) {
    this.sweepTimer = setInterval(
      () => this.pruneExpired(),
      Math.max(Math.min(ttlMs, 60_000), 10_000)
    );
    this.sweepTimer.unref();
  }

  claim(messageId: string): boolean {
    const now = Date.now();
    const key = messageId.trim();
    if (!key) {
      return true;
    }

    const expiresAt = this.seen.get(key);
    if (expiresAt !== undefined && now < expiresAt) {
      return false;
    }

    this.seen.delete(key);
    if (this.seen.size >= this.maxEntries) {
      this.pruneExpired(now);
    }
    if (this.seen.size >= this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey !== undefined) {
        this.seen.delete(oldestKey);
      }
    }

    this.seen.set(key, now + this.ttlMs);
    return true;
  }

  clear(): void {
    this.seen.clear();
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    this.seen.clear();
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, expiresAt] of this.seen) {
      if (now >= expiresAt) {
        this.seen.delete(key);
      }
    }
  }
}

export const messageDeduplicator = new MessageDeduplicator();
