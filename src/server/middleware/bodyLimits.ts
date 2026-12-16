import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import express from "express";
import { PayloadTooLargeError, ValidationError, WebhookAuthError } from "../../utils/errors.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export function createJsonBodyParser(maxBytes: number) {
  const parser = express.json({
    limit: maxBytes,
    strict: true,
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = Buffer.from(buf);
    }
  });

  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      const errObj = err as { type?: string; status?: number };
      if (errObj.type === "entity.too.large" || errObj.status === 413) {
        next(new PayloadTooLargeError(`JSON body exceeds limit (${maxBytes} bytes)`));
        return;
      }
      next(new ValidationError("Malformed JSON request body"));
    });
  };
}

export function computeHmacSha256Hex(rawBody: Buffer, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifyWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  secret: string,
  allowInsecureLocalDemo: boolean
): void {
  if (!secret || secret.trim().length === 0) {
    if (allowInsecureLocalDemo) return;
    throw new WebhookAuthError("Webhook secret is not configured");
  }

  if (!signatureHeader || signatureHeader.trim().length === 0) {
    if (allowInsecureLocalDemo) return;
    throw new WebhookAuthError("Missing webhook signature header");
  }

  if (!rawBody) {
    throw new WebhookAuthError("Missing raw request body for HMAC verification");
  }

  const normalizedHeader = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
  const expectedHex = computeHmacSha256Hex(rawBody, secret).toLowerCase();

  const providedBuf = Buffer.from(normalizedHeader, "utf8");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  // Guard byte length first because crypto.timingSafeEqual throws RangeError on mismatch.
  if (providedBuf.length !== expectedBuf.length) {
    throw new WebhookAuthError("Invalid webhook signature");
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    throw new WebhookAuthError("Invalid webhook signature");
  }
}
