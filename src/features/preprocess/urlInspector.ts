import dns from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { SHORTLINK_DOMAINS } from "./catalogs.js";
import type { TechnicalFlag } from "./preprocess.types.js";

const MAX_URLS_TO_INSPECT = 20;
const SHORTLINK_TIMEOUT_MS = 3_000;
const SHORTLINK_MAX_HOPS = 5;
const SAFE_BROWSING_V5_URL = "https://safebrowsing.googleapis.com/v5/urls:search";
const SAFE_BROWSING_TIMEOUT_MS = 2_500;
const MAX_SAFE_BROWSING_URLS = 50;

const SAFE_BROWSING_THREAT_TYPES: Readonly<Record<number, string>> = Object.freeze({
  1: "MALWARE",
  2: "SOCIAL_ENGINEERING",
  3: "UNWANTED_SOFTWARE",
  4: "POTENTIALLY_HARMFUL_APPLICATION"
});

const URL_EXTRACT_REGEX = /(?:https?|hxxps?):\/\/[^\s<>"{}|\\^`]+/gi;

function readVarint(
  buf: Uint8Array,
  start: number,
  end: number
): { value: number; next: number } | null {
  let value = 0;
  let multiplier = 1;
  let pos = start;

  for (let i = 0; i < 10; i += 1) {
    if (pos >= end) return null;
    const byte = buf[pos]!;
    pos += 1;
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    multiplier *= 128;
  }

  return null;
}

// Decode google.security.safebrowsing.v5.SearchUrlsResponse protobuf wire payload:
// field 1 (len-delimited) = repeated ThreatUrl { field 1 = url, field 2 = repeated ThreatType }.
export function decodeSafeBrowsingV5Protobuf(
  buf: Uint8Array
): Array<{ url: string; threatTypes: string[] }> {
  const threats: Array<{ url: string; threatTypes: string[] }> = [];
  let pos = 0;

  while (pos < buf.length) {
    const tag = readVarint(buf, pos, buf.length);
    if (!tag) break;
    pos = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 0x07;

    if (fieldNumber === 1 && wireType === 2) {
      const len = readVarint(buf, pos, buf.length);
      if (!len) break;
      pos = len.next;
      const msgEnd = pos + len.value;
      if (msgEnd > buf.length) break;

      let threatUrl = "";
      const threatTypes: string[] = [];
      let mPos = pos;

      while (mPos < msgEnd) {
        const mTag = readVarint(buf, mPos, msgEnd);
        if (!mTag) break;
        mPos = mTag.next;
        const mField = Math.floor(mTag.value / 8);
        const mWire = mTag.value & 0x07;

        if (mField === 1 && mWire === 2) {
          const strLen = readVarint(buf, mPos, msgEnd);
          if (!strLen) break;
          mPos = strLen.next;
          const strEnd = mPos + strLen.value;
          if (strEnd > msgEnd) break;
          threatUrl = Buffer.from(buf.buffer, buf.byteOffset + mPos, strLen.value).toString("utf8");
          mPos = strEnd;
        } else if (mField === 2 && mWire === 2) {
          const packedLen = readVarint(buf, mPos, msgEnd);
          if (!packedLen) break;
          mPos = packedLen.next;
          const packedEnd = mPos + packedLen.value;
          if (packedEnd > msgEnd) break;
          while (mPos < packedEnd) {
            const enumVal = readVarint(buf, mPos, packedEnd);
            if (!enumVal) break;
            mPos = enumVal.next;
            const label = SAFE_BROWSING_THREAT_TYPES[enumVal.value];
            if (label) threatTypes.push(label);
          }
          mPos = packedEnd;
        } else if (mField === 2 && mWire === 0) {
          const enumVal = readVarint(buf, mPos, msgEnd);
          if (!enumVal) break;
          mPos = enumVal.next;
          const label = SAFE_BROWSING_THREAT_TYPES[enumVal.value];
          if (label) threatTypes.push(label);
        } else if (mWire === 0) {
          const skipped = readVarint(buf, mPos, msgEnd);
          if (!skipped) break;
          mPos = skipped.next;
        } else if (mWire === 1) {
          if (mPos + 8 > msgEnd) break;
          mPos += 8;
        } else if (mWire === 2) {
          const skipLen = readVarint(buf, mPos, msgEnd);
          if (!skipLen || mPos + skipLen.value > msgEnd) break;
          mPos = skipLen.next + skipLen.value;
        } else if (mWire === 5) {
          if (mPos + 4 > msgEnd) break;
          mPos += 4;
        } else {
          break;
        }
      }

      threats.push({ url: threatUrl, threatTypes });
      pos = msgEnd;
    } else if (wireType === 0) {
      const skipped = readVarint(buf, pos, buf.length);
      if (!skipped) break;
      pos = skipped.next;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) break;
      pos += 8;
    } else if (wireType === 2) {
      const skipLen = readVarint(buf, pos, buf.length);
      if (!skipLen) break;
      pos = skipLen.next + skipLen.value;
      if (pos > buf.length) break;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) break;
      pos += 4;
    } else {
      break;
    }
  }

  return threats;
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
      const dest = await resolveShortlinkSafely(rawUrl, deadlineMs);
      resolvedUrls.push(dest);
      allUrlsToCheck.add(dest);
      try {
        hostnamesToCheck.add(new URL(dest).hostname.toLowerCase());
      } catch {
        // Ignore unparseable destination URL.
      }
    } else {
      resolvedUrls.push(rawUrl);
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
