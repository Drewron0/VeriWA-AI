import dns from "node:dns/promises";
import { isBlockedIpAddress } from "./httpSafe.js";

export interface RdapDomainAgeResult {
  readonly domain: string;
  readonly registeredAt: string | null;
  readonly ageDays: number | null;
  readonly newlyRegistered: boolean;
  readonly degraded: boolean;
}

export interface RdapCheckOptions {
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
  readonly newlyRegisteredDays?: number;
  readonly fetchFn?: typeof fetch;
  readonly lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
  readonly nowMs?: () => number;
}

const DOMAIN_LABEL_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DEFAULT_NEW_DOMAIN_DAYS = 30;
const DEFAULT_TIMEOUT_MS = 2000;
const DEFAULT_MAX_REDIRECTS = 2;
const MS_PER_DAY = 86_400_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "metadata.google.internal", "metadata"]);

interface RdapResponse {
  events?: Array<{
    eventAction?: string;
    eventDate?: string;
  }>;
}

async function isSafeRdapUrl(
  rawUrl: string,
  lookupFn: (hostname: string) => Promise<Array<{ address: string }>>
): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || BLOCKED_HOSTS.has(host)) return null;
  if (!DOMAIN_LABEL_RE.test(host)) return null;

  try {
    const records = await lookupFn(host);
    if (records.length === 0 || records.some((r) => isBlockedIpAddress(r.address))) {
      return null;
    }
  } catch {
    return null;
  }
  return parsed;
}

// Read-only RDAP registration age lookup (zero API key, zero LLM tokens).
// Follows authoritative https redirects (rdap.org -> registry RDAP) with SSRF checks.
export async function checkDomainAgeRdap(
  rawHostname: string,
  options: RdapCheckOptions = {}
): Promise<RdapDomainAgeResult> {
  const domain = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (!DOMAIN_LABEL_RE.test(domain)) {
    return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: false };
  }

  const fetchFn = options.fetchFn ?? fetch;
  const lookupFn = options.lookupFn ?? (async (h) => dns.lookup(h, { all: true }));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const thresholdDays = options.newlyRegisteredDays ?? DEFAULT_NEW_DOMAIN_DAYS;
  const nowMs = options.nowMs ?? (() => Date.now());
  const deadlineMs = nowMs() + timeoutMs;

  let currentUrl = `https://rdap.org/domain/${encodeURIComponent(domain)}`;

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const remaining = deadlineMs - nowMs();
      if (remaining <= 0) {
        return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
      }

      const safeUrl = await isSafeRdapUrl(currentUrl, lookupFn);
      if (!safeUrl) {
        return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
      }

      const res = await fetchFn(safeUrl.toString(), {
        method: "GET",
        headers: {
          Accept: "application/rdap+json, application/json",
          "User-Agent": "VeriWA-AI/1.0"
        },
        redirect: "manual",
        signal: AbortSignal.timeout(remaining)
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop === maxRedirects) {
          return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
        }
        try {
          currentUrl = new URL(location, safeUrl).toString();
        } catch {
          return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
        }
        continue;
      }

      if (!res.ok) {
        return {
          domain,
          registeredAt: null,
          ageDays: null,
          newlyRegistered: false,
          degraded: res.status >= 500 || res.status === 429 || res.status === 403
        };
      }

      const data = (await res.json()) as RdapResponse;
      const regEvent = (data.events ?? []).find((e) => e.eventAction === "registration" && typeof e.eventDate === "string");
      if (!regEvent?.eventDate) {
        return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: false };
      }

      const regMs = Date.parse(regEvent.eventDate);
      if (!Number.isFinite(regMs)) {
        return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: false };
      }

      const ageDays = Math.max(0, Math.floor((nowMs() - regMs) / MS_PER_DAY));
      return {
        domain,
        registeredAt: regEvent.eventDate,
        ageDays,
        newlyRegistered: ageDays < thresholdDays,
        degraded: false
      };
    }

    return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
  } catch {
    return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
  }
}
