import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";

const TEST_SECRET = "test-webhook-secret-value-123456";

function signPayload(rawBody: string, secret: string = TEST_SECRET): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

describe("POST /webhook/gowa HMAC-SHA256 verification", () => {
  let previousSecret: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.GOWA_WEBHOOK_SECRET;
    process.env.GOWA_WEBHOOK_SECRET = TEST_SECRET;
  });

  afterEach(() => {
    if (previousSecret === undefined) {
      delete process.env.GOWA_WEBHOOK_SECRET;
    } else {
      process.env.GOWA_WEBHOOK_SECRET = previousSecret;
    }
  });

  it("accepts a valid lowercase X-Hub-Signature-256 header", async () => {
    const rawBody = JSON.stringify({ event: "message", payload: { id: "msg-1" } });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      receivedAt: expect.any(String)
    });
  });

  it("accepts a valid uppercase hex digest", async () => {
    const rawBody = JSON.stringify({ event: "message" });
    const upperSig = `sha256=${crypto
      .createHmac("sha256", TEST_SECRET)
      .update(rawBody)
      .digest("hex")
      .toUpperCase()}`;

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", upperSig)
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("rejects requests with missing X-Hub-Signature-256 header", async () => {
    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ event: "message" }));

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
  });

  it("rejects malformed signature headers", async () => {
    const rawBody = JSON.stringify({ event: "message" });
    const rawHex = crypto.createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex");

    const badHeaders = [
      rawHex,
      "sha256=short",
      `sha256=${"g".repeat(64)}`,
      `sha512=${rawHex}`
    ];

    for (const header of badHeaders) {
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", header)
        .send(rawBody);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
    }
  });

  it("rejects wrong secret, tampered body, and raw whitespace differences", async () => {
    const signedBody = '{"event":"msg"}';

    const wrongSecretRes = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(signedBody, "wrong-secret"))
      .send(signedBody);
    expect(wrongSecretRes.status).toBe(401);
    expect(wrongSecretRes.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });

    const tamperedRes = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(signedBody))
      .send('{"event":"tampered"}');
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });

    const whitespaceRes = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(signedBody))
      .send('{"event": "msg"}');
    expect(whitespaceRes.status).toBe(401);
    expect(whitespaceRes.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
  });

  it("fails closed with 500 when GOWA_WEBHOOK_SECRET is missing or whitespace", async () => {
    const rawBody = JSON.stringify({ event: "message" });

    delete process.env.GOWA_WEBHOOK_SECRET;
    const missingRes = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);
    expect(missingRes.status).toBe(500);
    expect(missingRes.body).toEqual({ ok: false, error: "WEBHOOK_SECRET_NOT_CONFIGURED" });

    process.env.GOWA_WEBHOOK_SECRET = "   ";
    const blankRes = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);
    expect(blankRes.status).toBe(500);
    expect(blankRes.body).toEqual({ ok: false, error: "WEBHOOK_SECRET_NOT_CONFIGURED" });
  });

  it("returns 400 INVALID_JSON_OBJECT for signed non-object JSON", async () => {
    const rawBody = "[]";

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: "INVALID_JSON_OBJECT" });
  });

  it("returns 400 INVALID_JSON for malformed JSON body", async () => {
    const rawBody = "{not-valid-json";

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: "INVALID_JSON" });
  });

  it("rejects non-JSON content type with 401 INVALID_WEBHOOK_SIGNATURE", async () => {
    const rawBody = JSON.stringify({ event: "message" });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "text/plain")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
  });
});
