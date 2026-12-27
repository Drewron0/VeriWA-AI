import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { NextFunction, Request, Response } from "express";

type RawBodyRequest = IncomingMessage & { rawBody?: Buffer };

export function captureWebhookRawBody(
  req: IncomingMessage,
  _res: ServerResponse,
  buf: Buffer
): void {
  // Copy exact raw bytes before JSON parsing so HMAC verification matches GOWA's payload.
  (req as RawBodyRequest).rawBody = Buffer.from(buf);
}

export function verifyGowaSignature(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const secret = process.env.GOWA_WEBHOOK_SECRET?.trim() ?? "";
  if (secret.length === 0) {
    console.error(
      JSON.stringify({
        event: "webhook_signature_rejected",
        reason: "secret_not_configured"
      })
    );
    res.status(500).json({ ok: false, error: "WEBHOOK_SECRET_NOT_CONFIGURED" });
    return;
  }

  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!Buffer.isBuffer(rawBody)) {
    console.warn(
      JSON.stringify({
        event: "webhook_signature_rejected",
        reason: "missing_raw_body"
      })
    );
    res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }

  const header = req.headers["x-hub-signature-256"];
  if (typeof header !== "string") {
    console.warn(
      JSON.stringify({
        event: "webhook_signature_rejected",
        reason: "missing_header"
      })
    );
    res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }

  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(header.trim());
  const hexDigest = match?.[1];
  if (!hexDigest) {
    console.warn(
      JSON.stringify({
        event: "webhook_signature_rejected",
        reason: "invalid_format"
      })
    );
    res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }

  const provided = Buffer.from(hexDigest, "hex");
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    console.warn(
      JSON.stringify({
        event: "webhook_signature_rejected",
        reason: "signature_mismatch"
      })
    );
    res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }

  next();
}
