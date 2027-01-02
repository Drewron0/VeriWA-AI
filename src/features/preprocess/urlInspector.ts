import dns from "node:dns/promises";
import ipaddr from "ipaddr.js";
import protobuf from "protobufjs";
import type { TechnicalFlag } from "./preprocess.types.js";

const MAX_URLS_TO_INSPECT = 20;
const MAX_REDIRECT_URLS = 5;
const SHORTLINK_TIMEOUT_MS = 3_000;
const SHORTLINK_MAX_HOPS = 5;
const SAFE_BROWSING_V5_URL = "https://safebrowsing.googleapis.com/v5/urls:search";
const SAFE_BROWSING_TIMEOUT_MS = 2_500;
const MAX_SAFE_BROWSING_URLS = 50;

const SAFE_BROWSING_V5_ROOT = protobuf.Root.fromJSON({
  nested: {
    ThreatType: {
      values: {
        THREAT_TYPE_UNSPECIFIED: 0,
        MALWARE: 1,
        SOCIAL_ENGINEERING: 2,
        UNWANTED_SOFTWARE: 3,
        POTENTIALLY_HARMFUL_APPLICATION: 4
      }
    },
    ThreatUrl: {
      fields: {
        url: { type: "string", id: 1 },
        threatTypes: { rule: "repeated", type: "ThreatType", id: 2 }
      }
    },
    SearchUrlsResponse: {
      fields: {
        threats: { rule: "repeated", type: "ThreatUrl", id: 1 }
      }
    }
  }
});
const SearchUrlsResponseType = SAFE_BROWSING_V5_ROOT.lookupType("SearchUrlsResponse");

const URL_EXTRACT_REGEX = /(?:https?|hxxps?):\/\/[^\s<>"{}|\\^`]+/gi;

// Decode google.security.safebrowsing.v5.SearchUrlsResponse protobuf wire payload.
export function decodeSafeBrowsingV5Protobuf(
  buf: Uint8Array
): Array<{ url: string; threatTypes: string[] }> {
  const decoded = SearchUrlsResponseType.decode(buf);
  const obj = SearchUrlsResponseType.toObject(decoded, {
    enums: String,
    arrays: true
  }) as {
    threats?: Array<{ url?: string; threatTypes?: string[] }>;
  };

  return (obj.threats ?? []).map((t) => ({
    url: t.url ?? "",
    threatTypes: (t.threatTypes ?? []).filter((type) => type !== "THREAT_TYPE_UNSPECIFIED")
  }));
}

export interface UrlInspectionResult {
  readonly resolvedUrls: string[];
  readonly flags: TechnicalFlag[];
  readonly evidence: string[];
}

function isPublicUnicastIp(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return false;
  let addr = ipaddr.parse(ip);
  if (addr.kind() === "ipv6" && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  return addr.range() === "unicast";
}

async function resolveShortlinkSafely(startUrl: string, deadlineMs: number): Promise<string> {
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
        const records = await dns.lookup(host, { all: true });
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
      let res = await fetch(current, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal
      });
      if (res.status === 405 || res.status === 501) {
        await res.body?.cancel();
        res = await fetch(current, {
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
  normalizedText: string
): Promise<UrlInspectionResult> {
  const flags: TechnicalFlag[] = [];
  const evidence: string[] = [];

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
  const allUrlsToCheck = new Set<string>();
  const hostnamesToCheck = new Set<string>();
  const validUrls: string[] = [];

  for (const rawUrl of extracted) {
    allUrlsToCheck.add(rawUrl);
    try {
      const parsed = new URL(rawUrl);
      hostnamesToCheck.add(parsed.hostname.toLowerCase());
      validUrls.push(rawUrl);
    } catch {
      continue;
    }
  }

  // Resolve redirects across all URLs (up to MAX_REDIRECT_URLS in parallel) so branded shortlinks
  // and custom redirectors are expanded without relying on a static domain list.
  const redirectTargets = validUrls.slice(0, MAX_REDIRECT_URLS);
  const expandedTargets = await Promise.all(
    redirectTargets.map((rawUrl) => resolveShortlinkSafely(rawUrl, deadlineMs))
  );

  const resolvedUrls: string[] = [];
  for (let i = 0; i < validUrls.length; i += 1) {
    const dest = i < expandedTargets.length ? expandedTargets[i]! : validUrls[i]!;
    resolvedUrls.push(dest);
    allUrlsToCheck.add(dest);
    try {
      // URL().hostname will convert non-ASCII lookalike character into punycode
      hostnamesToCheck.add(new URL(dest).hostname.toLowerCase());
    } catch {
      // Ignore unparseable destination URL.
    }
  }

  // Lightweight Punycode check across raw and resolved hostnames only.
  for (const hostname of hostnamesToCheck) {
    if (hostname.split(".").some((label) => label.startsWith("xn--"))) {
      flags.push("punycode_domain");
      evidence.push("Punycode (xn--) domain label detected");
      break;
    }
  }

  // Google Safe Browsing v5 urls:search endpoint (GET).
  const gsbKey = (process.env.GOOGLE_SAFE_BROWSING_API_KEY ?? "").trim();
  if (gsbKey.length > 0) {
    try {
      const endpoint = new URL(SAFE_BROWSING_V5_URL);
      const urlList = Array.from(allUrlsToCheck).slice(0, MAX_SAFE_BROWSING_URLS);
      for (const u of urlList) {
        endpoint.searchParams.append("urls", u);
      }
      endpoint.searchParams.set("key", gsbKey);

      const res = await fetch(endpoint.toString(), {
        method: "GET",
        signal: AbortSignal.timeout(SAFE_BROWSING_TIMEOUT_MS)
      });
      if (res.ok) {
        const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
        let threats: Array<{ url?: string; threatTypes?: string[] }> = [];

        if (contentType.includes("application/json")) {
          const json = (await res.json()) as {
            threats?: Array<{ url?: string; threatTypes?: string[] }>;
          };
          threats = Array.isArray(json.threats) ? json.threats : [];
        } else {
          const bytes = new Uint8Array(await res.arrayBuffer());
          threats = decodeSafeBrowsingV5Protobuf(bytes);
        }

        if (threats.length > 0) {
          const types = Array.from(new Set(threats.flatMap((t) => t.threatTypes ?? [])));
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
