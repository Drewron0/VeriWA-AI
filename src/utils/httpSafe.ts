import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { SsrfBlockedError } from "./errors.js";
import type { ShortlinkResolveResult, ShortlinkResolverAdapter } from "../types/contracts.js";

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddressRecord[]>;

export interface ProbeResponse {
  statusCode: number;
  location: string | null;
}

export type HttpProbeFn = (params: {
  url: URL;
  pinnedIp: string;
  pinnedFamily: number;
  method: "HEAD" | "GET";
  signal: AbortSignal;
}) => Promise<ProbeResponse>;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "ip6-localhost",
  "ip6-loopback"
]);

const DEFAULT_SHORTLINK_TIMEOUT_MS = 3000;
const DEFAULT_MAX_HOPS = 5;

function parseObfuscatedIpv4(host: string): string | null {
  const cleaned = host.trim().toLowerCase();
  if (/^\d+$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
    }
    return null;
  }
  if (/^0x[0-9a-f]+$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 16);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
    }
    return null;
  }

  const parts = cleaned.split(".");
  if (parts.length < 2 || parts.length > 4) return null;
  const parsed: number[] = [];
  for (const part of parts) {
    if (part.length === 0) return null;
    if (/^0x[0-9a-f]+$/.test(part)) {
      parsed.push(Number.parseInt(part, 16));
    } else if (/^0[0-7]+$/.test(part)) {
      parsed.push(Number.parseInt(part, 8));
    } else if (/^\d+$/.test(part)) {
      parsed.push(Number.parseInt(part, 10));
    } else {
      return null;
    }
  }

  const last = parsed[parsed.length - 1];
  if (last === undefined) return null;
  for (let i = 0; i < parsed.length - 1; i += 1) {
    const p = parsed[i];
    if (p === undefined || p < 0 || p > 255) return null;
  }
  const remainingBytes = 5 - parsed.length;
  const maxLast = Math.pow(256, remainingBytes) - 1;
  if (last < 0 || last > maxLast) return null;

  let value = 0;
  for (let i = 0; i < parsed.length - 1; i += 1) {
    value = value * 256 + (parsed[i] ?? 0);
  }
  value = value * Math.pow(256, remainingBytes) + last;
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (!ipaddr.isValid(cleaned)) return true;

  let addr = ipaddr.parse(cleaned);
  if (addr.kind() === "ipv6") {
    const v6 = addr as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      addr = v6.toIPv4Address();
    } else {
      const lower = cleaned.toLowerCase();
      if (lower === "fd00:ec2::254" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
        return true;
      }
      return v6.range() !== "unicast";
    }
  }

  const v4 = addr as ipaddr.IPv4;
  const range = v4.range();
  if (range !== "unicast") return true;

  const octets = v4.octets;
  const a = octets[0] ?? 0;
  const b = octets[1] ?? 0;
  const c = octets[2] ?? 0;

  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

export function parseSafeHttpUrl(rawUrl: string): { url: URL; normalizedIpLiteral: string | null } {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError("Malformed URL rejected");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError(`Disallowed URL scheme: ${url.protocol}`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new SsrfBlockedError("Embedded URL credentials rejected");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname.length === 0 || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".local")) {
    throw new SsrfBlockedError("Blocked internal hostname");
  }

  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(unbracketed) > 0) {
    if (isBlockedIpAddress(unbracketed)) {
      throw new SsrfBlockedError("Blocked IP literal target");
    }
    return { url, normalizedIpLiteral: unbracketed };
  }

  const obfuscatedIpv4 = parseObfuscatedIpv4(hostname);
  if (obfuscatedIpv4 !== null) {
    if (isBlockedIpAddress(obfuscatedIpv4)) {
      throw new SsrfBlockedError("Blocked obfuscated IP target");
    }
    return { url, normalizedIpLiteral: obfuscatedIpv4 };
  }

  return { url, normalizedIpLiteral: null };
}

export async function defaultDnsLookup(hostname: string): Promise<DnsAddressRecord[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
}

export function defaultHttpProbe(params: {
  url: URL;
  pinnedIp: string;
  pinnedFamily: number;
  method: "HEAD" | "GET";
  signal: AbortSignal;
}): Promise<ProbeResponse> {
  return new Promise((resolve, reject) => {
    const client = params.url.protocol === "https:" ? https : http;
    const defaultPort = params.url.protocol === "https:" ? 443 : 80;
    const port = params.url.port ? Number(params.url.port) : defaultPort;

    // Pin the socket directly to the pre-validated IP to prevent DNS rebinding TOCTOU.
    const lookup: Parameters<typeof http.request>[1] extends { lookup?: infer L } ? L : never = (
      _hostname,
      _opts,
      cb
    ) => {
      cb(null, params.pinnedIp, params.pinnedFamily);
    };

    const req = client.request(
      {
        hostname: params.url.hostname,
        port,
        path: `${params.url.pathname}${params.url.search}`,
        method: params.method,
        signal: params.signal,
        headers: {
          Host: params.url.host,
          "User-Agent": "VeriWA-LinkCheck/1.0",
          Accept: "*/*"
        },
        lookup,
        servername: params.url.protocol === "https:" ? params.url.hostname.replace(/^\[|\]$/g, "") : undefined
      },
      (res) => {
        const rawLocation = res.headers.location;
        const location = typeof rawLocation === "string" ? rawLocation : null;
        const statusCode = res.statusCode ?? 0;
        // Abort body immediately so large/tarpit responses never fill RAM or stall.
        res.destroy();
        resolve({ statusCode, location });
      }
    );

    req.on("error", (err) => {
      reject(err);
    });
    req.end();
  });
}

export async function validateAndPinTarget(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup
): Promise<{ url: URL; pinnedIp: string; pinnedFamily: number }> {
  const { url, normalizedIpLiteral } = parseSafeHttpUrl(rawUrl);

  if (normalizedIpLiteral !== null) {
    const family = net.isIP(normalizedIpLiteral);
    return {
      url,
      pinnedIp: normalizedIpLiteral,
      pinnedFamily: family === 6 ? 6 : 4
    };
  }

  const records = await lookupFn(url.hostname);
  if (records.length === 0) {
    throw new Error("DNS_EMPTY");
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new SsrfBlockedError("Hostname resolved to blocked IP range");
    }
  }
  const chosen = records[0];
  if (!chosen) {
    throw new Error("DNS_EMPTY");
  }
  return {
    url,
    pinnedIp: chosen.address,
    pinnedFamily: chosen.family === 6 ? 6 : 4
  };
}

export interface SafeShortlinkResolverOptions {
  defaultTimeoutMs?: number;
  defaultMaxHops?: number;
  lookupFn?: DnsLookupFn;
  probeFn?: HttpProbeFn;
}

export function createSafeShortlinkResolver(
  options: SafeShortlinkResolverOptions = {}
): ShortlinkResolverAdapter {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_SHORTLINK_TIMEOUT_MS;
  const defaultMaxHops = options.defaultMaxHops ?? DEFAULT_MAX_HOPS;
  const lookupFn = options.lookupFn ?? defaultDnsLookup;
  const probeFn = options.probeFn ?? defaultHttpProbe;

  return {
    async resolve(startUrl, callOptions): Promise<ShortlinkResolveResult> {
      const maxHops = callOptions?.maxHops ?? defaultMaxHops;
      const timeoutMs = callOptions?.timeoutMs ?? defaultTimeoutMs;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("SHORTLINK_TIMEOUT")), timeoutMs);
      timer.unref();

      const onParentAbort = (): void => {
        controller.abort(callOptions?.signal?.reason ?? new Error("PARENT_ABORT"));
      };
      if (callOptions?.signal) {
        if (callOptions.signal.aborted) {
          clearTimeout(timer);
          return {
            finalUrl: startUrl,
            hops: [startUrl],
            resolvedStatus: "timeout",
            downgradedToHttp: false,
            errorCode: "SHORTLINK_TIMEOUT"
          };
        }
        callOptions.signal.addEventListener("abort", onParentAbort, { once: true });
      }

      const hops: string[] = [];
      const visited = new Set<string>();
      let currentUrl = startUrl;
      let downgradedToHttp = false;
      let sawHttps = false;

      try {
        for (let hop = 0; hop <= maxHops; hop += 1) {
          hops.push(currentUrl);
          if (visited.has(currentUrl)) {
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "loop_detected",
              downgradedToHttp,
              errorCode: "LOOP_DETECTED"
            };
          }
          visited.add(currentUrl);

          let pinned: { url: URL; pinnedIp: string; pinnedFamily: number };
          try {
            pinned = await validateAndPinTarget(currentUrl, lookupFn);
          } catch (err) {
            if (err instanceof SsrfBlockedError) {
              return {
                finalUrl: currentUrl,
                hops,
                resolvedStatus: "ssrf_blocked",
                downgradedToHttp,
                errorCode: err.code
              };
            }
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "dns_error",
              downgradedToHttp,
              errorCode: "DNS_ERROR"
            };
          }

          if (pinned.url.protocol === "https:") {
            sawHttps = true;
          } else if (sawHttps && pinned.url.protocol === "http:") {
            downgradedToHttp = true;
          }

          let response: ProbeResponse;
          try {
            response = await probeFn({
              url: pinned.url,
              pinnedIp: pinned.pinnedIp,
              pinnedFamily: pinned.pinnedFamily,
              method: "HEAD",
              signal: controller.signal
            });
            if (response.statusCode === 405 || response.statusCode === 403 || response.statusCode === 400) {
              response = await probeFn({
                url: pinned.url,
                pinnedIp: pinned.pinnedIp,
                pinnedFamily: pinned.pinnedFamily,
                method: "GET",
                signal: controller.signal
              });
            }
          } catch {
            const timedOut = controller.signal.aborted;
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: timedOut ? "timeout" : "http_error",
              downgradedToHttp,
              errorCode: timedOut ? "SHORTLINK_TIMEOUT" : "HTTP_ERROR"
            };
          }

          const isRedirect =
            response.statusCode >= 300 && response.statusCode < 400 && response.location !== null;
          if (!isRedirect) {
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "ok",
              downgradedToHttp
            };
          }

          if (hop === maxHops) {
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "too_many_hops",
              downgradedToHttp,
              errorCode: "TOO_MANY_HOPS"
            };
          }

          let nextUrl: URL;
          try {
            nextUrl = new URL(response.location ?? "", pinned.url);
          } catch {
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "ssrf_blocked",
              downgradedToHttp,
              errorCode: "INVALID_REDIRECT"
            };
          }
          if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
            return {
              finalUrl: currentUrl,
              hops,
              resolvedStatus: "ssrf_blocked",
              downgradedToHttp,
              errorCode: "DISALLOWED_REDIRECT_SCHEME"
            };
          }
          if (sawHttps && nextUrl.protocol === "http:") {
            downgradedToHttp = true;
          }
          currentUrl = nextUrl.toString();
        }

        return {
          finalUrl: currentUrl,
          hops,
          resolvedStatus: "too_many_hops",
          downgradedToHttp
        };
      } finally {
        clearTimeout(timer);
        if (callOptions?.signal) {
          callOptions.signal.removeEventListener("abort", onParentAbort);
        }
      }
    }
  };
}
