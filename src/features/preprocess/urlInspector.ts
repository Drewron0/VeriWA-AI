import dns from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { BRAND_ALLOWLIST, SHORTLINK_DOMAINS } from "./catalogs.js";
import type { PreProcessDeps, TechnicalFlag } from "./preprocess.types.js";
import { hasMixedScriptsInToken, toConfusableSkeleton } from "./textNormalizer.js";

const MAX_URLS_TO_INSPECT = 20;
const SHORTLINK_TIMEOUT_MS = 3_000;
const SHORTLINK_MAX_HOPS = 5;
const SAFE_BROWSING_V5_URL = "https://safebrowsing.googleapis.com/v5/urls:search";
const SAFE_BROWSING_TIMEOUT_MS = 2_500;
const MAX_SAFE_BROWSING_URLS = 50;

const HIGH_RISK_TLDS = new Set([
  "xyz",
  "top",
  "click",
  "tk",
  "ml",
  "ga",
  "cf",
  "gq",
  "buzz",
  "icu",
  "vip",
  "cfd",
  "sbs",
  "work",
  "loan"
]);

const URL_EXTRACT_REGEX = /(?:https?|hxxps?):\/\/[^\s<>"{}|\\^`]+/gi;

export interface UrlInspectionResult {
  readonly resolvedUrls: string[];
  readonly flags: TechnicalFlag[];
  readonly evidence: string[];
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= n; j += 1) dp[0]![j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }
  return dp[m]![n]!;
}

function isPublicUnicastIp(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return false;
  let addr = ipaddr.parse(ip);
  if (addr.kind() === "ipv6" && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  return addr.range() === "unicast";
}

async function resolveShortlinkSafely(
  startUrl: string,
  fetchFn: typeof fetch,
  dnsLookupFn: (hostname: string) => Promise<{ address: string }[]>,
  deadlineMs: number
): Promise<string> {
  let current = startUrl;

  for (let hop = 0; hop < SHORTLINK_MAX_HOPS; hop += 1) {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) break;

    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      break;
    }

    // SSRF guard: allow http/https only and reject embedded userinfo (@).
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") break;
    if (parsed.username.length > 0 || parsed.password.length > 0) break;

    const host = parsed.hostname.toLowerCase();
    if (host.length === 0) break;

    // Validate resolved IP addresses to block private, loopback, link-local, and metadata endpoints.
    if (ipaddr.isValid(host)) {
      if (!isPublicUnicastIp(host)) break;
    } else {
      try {
        const records = await dnsLookupFn(host);
        if (records.length === 0 || records.some((r) => !isPublicUnicastIp(r.address))) {
          break;
        }
      } catch {
        break;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    timer.unref();

    try {
      let res = await fetchFn(current, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal
      });
      if (res.status === 405 || res.status === 501) {
        await res.body?.cancel();
        res = await fetchFn(current, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal
        });
      }
      await res.body?.cancel();

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) break;
        current = new URL(location, current).toString();
        continue;
      }
      break;
    } catch {
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  return current;
}

export async function inspectUrls(
  rawText: string,
  normalizedText: string,
  deps?: PreProcessDeps
): Promise<UrlInspectionResult> {
  const flags: TechnicalFlag[] = [];
  const evidence: string[] = [];

  const fetchFn = deps?.fetchImpl ?? globalThis.fetch;
  const dnsLookupFn =
    deps?.dnsLookup ?? ((hostname: string) => dns.lookup(hostname, { all: true }));

  // Defang common obfuscations before extracting URLs.
  const combined = `${rawText}\n${normalizedText}`
    .replace(/\bhxxps:\/\//gi, "https://")
    .replace(/\bhxxp:\/\//gi, "http://")
    .replace(/\[\.\]/g, ".")
    .replace(/\(\.\)/g, ".");

  const extracted: string[] = [];
  const seen = new Set<string>();
  URL_EXTRACT_REGEX.lastIndex = 0;
  for (const match of combined.matchAll(URL_EXTRACT_REGEX)) {
    const cleaned = match[0].replace(/[),.;!?]+$/, "");
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      extracted.push(cleaned);
    }
    if (extracted.length >= MAX_URLS_TO_INSPECT) break;
  }

  if (extracted.length === 0) {
    return { resolvedUrls: [], flags, evidence };
  }

  const deadlineMs = Date.now() + SHORTLINK_TIMEOUT_MS;
  const resolvedUrls: string[] = [];
  const allUrlsToCheck = new Set<string>();
  const hostnamesToCheck = new Set<string>();

  for (const rawUrl of extracted) {
    allUrlsToCheck.add(rawUrl);
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }

    const host = parsed.hostname.toLowerCase();
    hostnamesToCheck.add(host);

    if (SHORTLINK_DOMAINS.has(host)) {
      const dest = await resolveShortlinkSafely(rawUrl, fetchFn, dnsLookupFn, deadlineMs);
      resolvedUrls.push(dest);
      allUrlsToCheck.add(dest);
      if (dest !== rawUrl) {
        flags.push("shortlink_resolved");
        evidence.push(`Shortlink ${host} expanded to destination URL`);
      }
      try {
        hostnamesToCheck.add(new URL(dest).hostname.toLowerCase());
      } catch {
        // Ignore unparseable destination URL.
      }
    } else {
      resolvedUrls.push(rawUrl);
    }
  }

  // Domain spoofing checks across raw and resolved hostnames.
  for (const hostname of hostnamesToCheck) {
    const labels = hostname.split(".").filter((l) => l.length > 0);
    for (const label of labels) {
      if (label.startsWith("xn--")) {
        flags.push("text_obfuscated");
        evidence.push("Punycode (xn--) domain label detected");
      }
      if (hasMixedScriptsInToken(label)) {
        flags.push("text_obfuscated");
        evidence.push("Mixed-script homoglyph characters detected in domain label");
      }
    }

    const tld = labels[labels.length - 1] ?? "";
    if (HIGH_RISK_TLDS.has(tld)) {
      flags.push("suspicious_tld");
      evidence.push(`High-risk TLD detected (.${tld})`);
    }

    const skeletonHost = toConfusableSkeleton(hostname).toLowerCase();
    const isAllowlisted = BRAND_ALLOWLIST.some((brand) =>
      brand.domains.some((d) => skeletonHost === d || skeletonHost.endsWith(`.${d}`))
    );
    if (isAllowlisted) continue;

    const skeletonLabels = skeletonHost.split(".").filter((l) => l.length > 0);
    const domainCore = skeletonLabels.length >= 2 ? (skeletonLabels[skeletonLabels.length - 2] ?? "") : "";

    let matchedBrand = false;
    for (const brand of BRAND_ALLOWLIST) {
      // Catch subdomain impersonation (e.g. bca.co.id.verify-login.xyz).
      if (brand.domains.some((d) => skeletonHost.includes(`${d}.`))) {
        flags.push("typosquat_domain");
        evidence.push(`Possible ${brand.name} domain impersonation detected`);
        matchedBrand = true;
        break;
      }

      // Skip fuzzy edit-distance checks for short tokens (< minFuzzyLen) to avoid false positives.
      if (brand.token.length < brand.minFuzzyLen || domainCore.length === 0) continue;

      const dist = damerauLevenshtein(domainCore, brand.token);
      const maxAllowed = brand.token.length >= 7 ? 2 : 1;
      if (dist <= maxAllowed) {
        flags.push("typosquat_domain");
        evidence.push(`Possible ${brand.name} typosquatting domain detected`);
        matchedBrand = true;
        break;
      }
    }
    if (matchedBrand) continue;
  }

  // Google Safe Browsing v5 urls:search endpoint (GET).
  const gsbKey = (deps?.safeBrowsingApiKey ?? process.env.GOOGLE_SAFE_BROWSING_API_KEY ?? "").trim();
  if (gsbKey.length > 0) {
    try {
      const endpoint = new URL(SAFE_BROWSING_V5_URL);
      const urlList = Array.from(allUrlsToCheck).slice(0, MAX_SAFE_BROWSING_URLS);
      for (const u of urlList) {
        endpoint.searchParams.append("urls", u);
      }
      endpoint.searchParams.set("key", gsbKey);

      const res = await fetchFn(endpoint.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(SAFE_BROWSING_TIMEOUT_MS)
      });
      if (res.ok) {
        const json = (await res.json()) as {
          threats?: Array<{ url?: string; threatTypes?: string[] }>;
        };
        if (Array.isArray(json.threats) && json.threats.length > 0) {
          const types = Array.from(
            new Set(json.threats.flatMap((t) => t.threatTypes ?? []))
          );
          flags.push("safe_browsing_match");
          evidence.push(
            types.length > 0
              ? `Google Safe Browsing v5 threat match (${types.join(", ")})`
              : "Google Safe Browsing v5 threat match"
          );
        }
      }
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: "safe_browsing_lookup_degraded",
          error: err instanceof Error ? err.message : "unknown_error"
        })
      );
    }
  }

  return {
    resolvedUrls: Array.from(new Set(resolvedUrls)),
    flags,
    evidence
  };
}
