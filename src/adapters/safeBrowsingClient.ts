import { LIMITS } from "../config/thresholds.js";
import type { SafeBrowsingAdapter, SafeBrowsingResult, SafeBrowsingThreatType } from "../types/contracts.js";

export interface SafeBrowsingClientOptions {
  apiKey: string;
  timeoutMs: number;
  fetchFn?: typeof fetch;
  clock?: () => number;
  failureThreshold?: number;
  cooldownMs?: number;
}

interface GsbResponse {
  matches?: Array<{
    threatType?: string;
    threat?: { url?: string };
  }>;
}

export function createSafeBrowsingClient(options: SafeBrowsingClientOptions): SafeBrowsingAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const clock = options.clock ?? (() => Date.now());
  const failureThreshold = options.failureThreshold ?? LIMITS.CIRCUIT_BREAKER_THRESHOLD;
  const cooldownMs = options.cooldownMs ?? LIMITS.CIRCUIT_BREAKER_COOLDOWN_MS;

  let consecutiveFailures = 0;
  let openedAtMs: number | null = null;
  let halfOpen = false;

  const getCircuitState = (): "closed" | "open" | "half_open" => {
    if (openedAtMs === null) return "closed";
    if (clock() - openedAtMs >= cooldownMs) {
      halfOpen = true;
      return "half_open";
    }
    return "open";
  };

  const recordSuccess = (): void => {
    consecutiveFailures = 0;
    openedAtMs = null;
    halfOpen = false;
  };

  const recordFailure = (): void => {
    consecutiveFailures += 1;
    if (consecutiveFailures >= failureThreshold || halfOpen) {
      openedAtMs = clock();
      halfOpen = false;
    }
  };

  return {
    getCircuitState,

    async checkUrls(urls, parentSignal): Promise<SafeBrowsingResult> {
      const uniqueUrls = Array.from(new Set(urls.filter((u) => u.startsWith("http://") || u.startsWith("https://"))));
      if (uniqueUrls.length === 0) {
        return { matches: new Map(), degraded: false, circuitOpen: false };
      }

      if (options.apiKey.trim().length === 0) {
        return { matches: new Map(), degraded: true, circuitOpen: false };
      }

      const state = getCircuitState();
      if (state === "open") {
        return { matches: new Map(), degraded: true, circuitOpen: true };
      }

      const endpoint = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(options.apiKey)}`;
      const payload = {
        client: { clientId: "veriwa-ai", clientVersion: "1.0.0" },
        threatInfo: {
          threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
          platformTypes: ["ANY_PLATFORM"],
          threatEntryTypes: ["URL"],
          threatEntries: uniqueUrls.map((url) => ({ url }))
        }
      };

      const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
      const signal = parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;

      try {
        const res = await fetchFn(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal
        });

        if (!res.ok) {
          recordFailure();
          return { matches: new Map(), degraded: true, circuitOpen: false };
        }

        const data = (await res.json()) as GsbResponse;
        recordSuccess();
        const matches = new Map<string, SafeBrowsingThreatType>();
        for (const match of data.matches ?? []) {
          const matchedUrl = match.threat?.url;
          const threatType = match.threatType;
          if (
            matchedUrl &&
            (threatType === "MALWARE" ||
              threatType === "SOCIAL_ENGINEERING" ||
              threatType === "UNWANTED_SOFTWARE" ||
              threatType === "POTENTIALLY_HARMFUL_APPLICATION")
          ) {
            matches.set(matchedUrl, threatType);
          }
        }
        return { matches, degraded: false, circuitOpen: false };
      } catch {
        recordFailure();
        return { matches: new Map(), degraded: true, circuitOpen: false };
      }
    }
  };
}
