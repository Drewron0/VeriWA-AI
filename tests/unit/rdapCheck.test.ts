import { describe, expect, it, vi } from "vitest";
import { checkDomainAgeRdap } from "../../src/utils/rdapCheck.js";

const NOW = Date.parse("2026-12-30T00:00:00.000Z");

describe("RDAP domain-age checker", () => {
  it("flags newly registered domains (< 30 days) without requiring an API key", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        events: [{ eventAction: "registration", eventDate: "2026-12-20T00:00:00.000Z" }]
      })
    );
    const res = await checkDomainAgeRdap("promo-baru.xyz", { fetchFn, nowMs: () => NOW });
    expect(res.newlyRegistered).toBe(true);
    expect(res.ageDays).toBe(10);
    expect(res.degraded).toBe(false);
    expect(fetchFn.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("treats established domains (>= 30 days) as not newly registered", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        events: [{ eventAction: "registration", eventDate: "2018-05-01T00:00:00.000Z" }]
      })
    );
    const res = await checkDomainAgeRdap("bca.co.id", { fetchFn, nowMs: () => NOW });
    expect(res.newlyRegistered).toBe(false);
    expect(res.ageDays).toBeGreaterThan(3000);
    expect(res.degraded).toBe(false);
  });

  it("rejects invalid/IP hostnames without making a network request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const res = await checkDomainAgeRdap("127.0.0.1", { fetchFn });
    expect(res.newlyRegistered).toBe(false);
    expect(res.degraded).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("degrades gracefully on network errors and 429/5xx responses", async () => {
    const errFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("timeout");
    });
    const r1 = await checkDomainAgeRdap("example.com", { fetchFn: errFetch });
    expect(r1.degraded).toBe(true);
    expect(r1.newlyRegistered).toBe(false);

    const rateFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
    const r2 = await checkDomainAgeRdap("example.com", { fetchFn: rateFetch });
    expect(r2.degraded).toBe(true);
    expect(r2.newlyRegistered).toBe(false);
  });

  it("returns non-degraded unknown result on 404 or missing registration event", async () => {
    const notFound = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    const r1 = await checkDomainAgeRdap("missing-domain.example", { fetchFn: notFound });
    expect(r1.degraded).toBe(false);
    expect(r1.ageDays).toBeNull();
  });
});
