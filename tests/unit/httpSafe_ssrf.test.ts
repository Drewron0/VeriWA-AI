import { describe, expect, it, vi } from "vitest";
import { createSafeShortlinkResolver, isBlockedIpAddress, parseSafeHttpUrl } from "../../src/utils/httpSafe.js";

describe("Suite E (SSRF & Resolver) - Hardening, Redirects & Timeout Budgets", () => {
  it("E-03/E-04 rejects userinfo @ and non-HTTP schemes", () => {
    expect(() => parseSafeHttpUrl("https://bca.co.id@evil-site.xyz/login")).toThrow();
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://evil.com", "gopher://127.0.0.1:6379", "intent://foo"]) {
      expect(() => parseSafeHttpUrl(bad)).toThrow();
    }
  });

  it("E-05/E-06/E-07 blocks direct, obfuscated, IPv6, and IPv4-mapped SSRF targets", () => {
    const blockedUrls = [
      "http://127.0.0.1/",
      "http://localhost:3000/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://100.64.0.1/",
      "http://0.0.0.0/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://0177.0.0.1/",
      "http://127.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:169.254.169.254]/",
      "http://[fc00::1]/",
      "http://[fe80::1]/"
    ];
    for (const u of blockedUrls) {
      expect(() => parseSafeHttpUrl(u), u).toThrow();
    }
    expect(isBlockedIpAddress("8.8.8.8")).toBe(false);
    expect(isBlockedIpAddress("103.22.11.44")).toBe(false);
  });

  it("E-08 pins DNS-validated IP to prevent DNS rebinding TOCTOU", async () => {
    const lookupFn = vi
      .fn()
      .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
      .mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    const probeFn = vi.fn().mockResolvedValue({ statusCode: 200, location: null });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://bit.ly/safe-hop");
    expect(res.resolvedStatus).toBe("ok");
    expect(lookupFn).toHaveBeenCalledTimes(1);
    expect(probeFn).toHaveBeenCalledWith(expect.objectContaining({ pinnedIp: "93.184.216.34" }));
  });

  it("E-09 blocks multi-hop redirect straight into cloud metadata IP", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi
      .fn()
      .mockResolvedValueOnce({ statusCode: 302, location: "https://hop.example/step2" })
      .mockResolvedValueOnce({ statusCode: 307, location: "http://169.254.169.254/latest/" });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://bit.ly/evil");
    expect(res.resolvedStatus).toBe("ssrf_blocked");
    expect(probeFn).toHaveBeenCalledTimes(2);
  });

  it("E-10 resolves relative and protocol-relative Location headers cleanly", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi
      .fn()
      .mockResolvedValueOnce({ statusCode: 302, location: "/next/step" })
      .mockResolvedValueOnce({ statusCode: 302, location: "//final.example/landing" })
      .mockResolvedValueOnce({ statusCode: 200, location: null });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://bit.ly/chain");
    expect(res.resolvedStatus).toBe("ok");
    expect(res.finalUrl).toBe("https://final.example/landing");
  });

  it("E-11 flags HTTPS -> HTTP downgrade on redirect", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi
      .fn()
      .mockResolvedValueOnce({ statusCode: 302, location: "http://insecure.example/login" })
      .mockResolvedValueOnce({ statusCode: 200, location: null });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://bit.ly/down");
    expect(res.downgradedToHttp).toBe(true);
  });

  it("E-12 detects infinite redirect loop A -> B -> A", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi
      .fn()
      .mockResolvedValueOnce({ statusCode: 302, location: "https://b.example/loop" })
      .mockResolvedValueOnce({ statusCode: 302, location: "https://a.example/loop" });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://a.example/loop");
    expect(res.resolvedStatus).toBe("loop_detected");
  });

  it("E-13 caps redirect chain at maxHops", async () => {
    let i = 0;
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi.fn().mockImplementation(async () => {
      i += 1;
      return { statusCode: 302, location: `https://hop${i}.example/` };
    });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn, defaultMaxHops: 5 });
    const res = await resolver.resolve("https://bit.ly/many");
    expect(res.resolvedStatus).toBe("too_many_hops");
    expect(res.hops.length).toBeLessThanOrEqual(6);
  });

  it("E-14/E-16 enforces single shared timeout budget across stalled hops", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi.fn().mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve({ statusCode: 302, location: "https://slow.example/next" }), 180);
          signal.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new Error("ABORTED"));
          });
        })
    );

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const t0 = performance.now();
    const res = await resolver.resolve("https://bit.ly/slow", { timeoutMs: 300, maxHops: 5 });
    expect(res.resolvedStatus).toBe("timeout");
    expect(performance.now() - t0).toBeLessThan(650);
  });

  it("E-15 falls back to GET when HEAD returns 405", async () => {
    const lookupFn = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const probeFn = vi
      .fn()
      .mockResolvedValueOnce({ statusCode: 405, location: null })
      .mockResolvedValueOnce({ statusCode: 302, location: "https://dest.example/final" })
      .mockResolvedValueOnce({ statusCode: 200, location: null });

    const resolver = createSafeShortlinkResolver({ lookupFn, probeFn });
    const res = await resolver.resolve("https://bit.ly/no-head");
    expect(res.resolvedStatus).toBe("ok");
    expect(res.finalUrl).toBe("https://dest.example/final");
  });
});
