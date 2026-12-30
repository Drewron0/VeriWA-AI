import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config/env.js";
import { checkDomainAgeRdap } from "../../src/utils/rdapCheck.js";

const NOW = Date.parse("2026-12-30T00:00:00.000Z");
const publicLookup = async () => [{ address: "93.184.216.34" }];

describe("RDAP domain-age checker", () => {
  it("flags newly registered domains (< 30 days) after following https redirect", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://rdap.registry.example/domain/promo-baru.xyz" } })
      )
      .mockResolvedValueOnce(
        Response.json({
          events: [{ eventAction: "registration", eventDate: "2026-12-20T00:00:00.000Z" }]
        })
      );
    const res = await checkDomainAgeRdap("promo-baru.xyz", { fetchFn, lookupFn: publicLookup, nowMs: () => NOW });
    expect(res.newlyRegistered).toBe(true);
    expect(res.ageDays).toBe(10);
    expect(res.degraded).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("blocks SSRF redirects to private IPs or http downgrade", async () => {
    const privateLookup = async (h: string) =>
      h === "rdap.org" ? [{ address: "93.184.216.34" }] : [{ address: "127.0.0.1" }];
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://internal.example/domain/a.com" } })
      );
    const r1 = await checkDomainAgeRdap("a.com", { fetchFn, lookupFn: privateLookup, nowMs: () => NOW });
    expect(r1.degraded).toBe(true);
    expect(r1.newlyRegistered).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const httpRedirect = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "http://rdap.example.com/domain/a.com" } })
      );
    const r2 = await checkDomainAgeRdap("a.com", { fetchFn: httpRedirect, lookupFn: publicLookup, nowMs: () => NOW });
    expect(r2.degraded).toBe(true);
    expect(httpRedirect).toHaveBeenCalledTimes(1);
  });

  it("treats established domains (>= 30 days) as not newly registered", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        events: [{ eventAction: "registration", eventDate: "2018-05-01T00:00:00.000Z" }]
      })
    );
    const res = await checkDomainAgeRdap("bca.co.id", { fetchFn, lookupFn: publicLookup, nowMs: () => NOW });
    expect(res.newlyRegistered).toBe(false);
    expect(res.ageDays).toBeGreaterThan(3000);
    expect(res.degraded).toBe(false);
  });

  it("rejects invalid/IP hostnames without making a network request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const res = await checkDomainAgeRdap("127.0.0.1", { fetchFn, lookupFn: publicLookup });
    expect(res.newlyRegistered).toBe(false);
    expect(res.degraded).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("degrades gracefully on network errors, 429, and 404", async () => {
    const errFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("timeout");
    });
    expect((await checkDomainAgeRdap("example.com", { fetchFn: errFetch, lookupFn: publicLookup })).degraded).toBe(true);

    const rateFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
    expect((await checkDomainAgeRdap("example.com", { fetchFn: rateFetch, lookupFn: publicLookup })).degraded).toBe(true);

    const notFound = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    const r404 = await checkDomainAgeRdap("missing-domain.example", { fetchFn: notFound, lookupFn: publicLookup });
    expect(r404.degraded).toBe(false);
    expect(r404.ageDays).toBeNull();
  });

  it("parses optional ENABLE_RDAP_CHECK, ROLE_FIRST_VOICE, and GEMINI_THINKING_BUDGET cleanly", () => {
    const empty = loadConfig({ NODE_ENV: "test", APP_MODE: "demo_offline", GEMINI_THINKING_BUDGET: "" });
    expect(empty.enableRdapCheck).toBe(false);
    expect(empty.roleFirstVoice).toBe(false);
    expect(empty.geminiThinkingBudget).toBeUndefined();

    const enabled = loadConfig({
      NODE_ENV: "test",
      APP_MODE: "demo_offline",
      ENABLE_RDAP_CHECK: "true",
      ROLE_FIRST_VOICE: "true",
      GEMINI_THINKING_BUDGET: "256"
    });
    expect(enabled.enableRdapCheck).toBe(true);
    expect(enabled.roleFirstVoice).toBe(true);
    expect(enabled.geminiThinkingBudget).toBe(256);

    expect(() => loadConfig({ NODE_ENV: "test", GEMINI_THINKING_BUDGET: "-1" })).toThrow();
  });
});
