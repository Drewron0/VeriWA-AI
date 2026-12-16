export interface RateWindowResult {
  allowed: boolean;
  count: number;
  retryAfterMs: number;
  firstExceeded: boolean;
}

// TODO: Swap InMemoryTtlStore for a Redis adapter when running multiple backend replicas.
export interface KeyValueTtlStore<V> {
  get(key: string): V | undefined;
  set(key: string, value: V, ttlMs: number): void;
  setIfAbsent(key: string, value: V, ttlMs: number): boolean;
  delete(key: string): void;
  incrementWithWindow(key: string, windowMs: number, maxRequests: number): RateWindowResult;
  size(): number;
  clear(): void;
  dispose(): void;
}

interface StoreEntry<V> {
  value: V;
  expiresAtMs: number;
}

export interface InMemoryTtlStoreOptions {
  maxEntries: number;
  sweepIntervalMs?: number;
  clock?: () => number;
}

export class InMemoryTtlStore<V> implements KeyValueTtlStore<V> {
  private readonly entries = new Map<string, StoreEntry<V>>();
  private readonly maxEntries: number;
  private readonly clock: () => number;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(options: InMemoryTtlStoreOptions) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.clock = options.clock ?? (() => Date.now());

    const sweepMs = options.sweepIntervalMs ?? 60_000;
    if (sweepMs > 0) {
      this.sweepTimer = setInterval(() => this.sweepExpired(), sweepMs);
      // Allow Node and test runners to exit without waiting for this interval.
      this.sweepTimer.unref();
    }
  }

  public get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.clock() >= entry.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  public set(key: string, value: V, ttlMs: number): void {
    const safeTtl = Math.max(1, ttlMs);
    if (!this.entries.has(key)) {
      this.ensureCapacity();
    }
    this.entries.set(key, {
      value,
      expiresAtMs: this.clock() + safeTtl
    });
  }

  public setIfAbsent(key: string, value: V, ttlMs: number): boolean {
    const existing = this.entries.get(key);
    const now = this.clock();
    if (existing && now < existing.expiresAtMs) {
      return false;
    }
    if (existing) {
      this.entries.delete(key);
    } else {
      this.ensureCapacity();
    }
    this.entries.set(key, {
      value,
      expiresAtMs: now + Math.max(1, ttlMs)
    });
    return true;
  }

  public delete(key: string): void {
    this.entries.delete(key);
  }

  public incrementWithWindow(key: string, windowMs: number, maxRequests: number): RateWindowResult {
    const now = this.clock();
    const safeWindow = Math.max(1, windowMs);
    const existing = this.entries.get(key);

    if (!existing || now >= existing.expiresAtMs) {
      if (existing) {
        this.entries.delete(key);
      } else {
        this.ensureCapacity();
      }
      this.entries.set(key, {
        value: 1 as unknown as V,
        expiresAtMs: now + safeWindow
      });
      return {
        allowed: 1 <= maxRequests,
        count: 1,
        retryAfterMs: 0,
        firstExceeded: 1 === maxRequests + 1
      };
    }

    const current = typeof existing.value === "number" ? existing.value : 0;
    const nextCount = current + 1;
    existing.value = nextCount as unknown as V;
    const allowed = nextCount <= maxRequests;
    const retryAfterMs = allowed ? 0 : Math.max(0, existing.expiresAtMs - now);

    return {
      allowed,
      count: nextCount,
      retryAfterMs,
      firstExceeded: nextCount === maxRequests + 1
    };
  }

  public size(): number {
    return this.entries.size;
  }

  public clear(): void {
    this.entries.clear();
  }

  public dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.entries.clear();
  }

  private ensureCapacity(): void {
    if (this.entries.size < this.maxEntries) return;
    this.sweepExpired();
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  private sweepExpired(): void {
    const now = this.clock();
    for (const [k, entry] of this.entries) {
      if (now >= entry.expiresAtMs) {
        this.entries.delete(k);
      }
    }
  }
}
