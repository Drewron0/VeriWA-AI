export interface RdapDomainAgeResult {
  readonly domain: string;
  readonly registeredAt: string | null;
  readonly ageDays: number | null;
  readonly newlyRegistered: boolean;
  readonly degraded: boolean;
}

export interface RdapCheckOptions {
  readonly timeoutMs?: number;
  readonly newlyRegisteredDays?: number;
  readonly fetchFn?: typeof fetch;
  readonly nowMs?: () => number;
}

const DOMAIN_LABEL_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DEFAULT_NEW_DOMAIN_DAYS = 30;
const DEFAULT_TIMEOUT_MS = 1500;
const MS_PER_DAY = 86_400_000;

interface RdapResponse {
  events?: Array<{
    eventAction?: string;
    eventDate?: string;
  }>;
}

// Read-only RDAP registration age lookup (zero API key, zero LLM tokens).
// Newly registered domains (< 30 days) are a general phishing risk signal
// that cannot overfit to specific message wording.
export async function checkDomainAgeRdap(
  rawHostname: string,
  options: RdapCheckOptions = {}
): Promise<RdapDomainAgeResult> {
  const domain = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (!DOMAIN_LABEL_RE.test(domain)) {
    return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: false };
  }

  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const thresholdDays = options.newlyRegisteredDays ?? DEFAULT_NEW_DOMAIN_DAYS;
  const nowMs = options.nowMs ?? (() => Date.now());
  const endpoint = `https://rdap.org/domain/${encodeURIComponent(domain)}`;

  try {
    const res = await fetchFn(endpoint, {
      method: "GET",
      headers: { Accept: "application/rdap+json, application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!res.ok) {
      return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: res.status >= 500 || res.status === 429 };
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
  } catch {
    return { domain, registeredAt: null, ageDays: null, newlyRegistered: false, degraded: true };
  }
}
