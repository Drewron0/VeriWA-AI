import type { Request, Response } from "express";

// Single stateless webhook receiver for GOWA (signature check deferred for initial testing).
export function handleGowaWebhook(req: Request, res: Response): void {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    res.status(400).json({ ok: false, error: "INVALID_JSON_OBJECT" });
    return;
  }

  const receivedAt = new Date().toISOString();
  const keys = Object.keys(body);
  const contentLength = Number(req.headers["content-length"] ?? 0);

  // Log safe metadata only so raw message bodies and phone numbers never reach stdout.
  console.log(
    JSON.stringify({
      event: "webhook_received",
      receivedAt,
      keyCount: keys.length,
      keys,
      contentLength: Number.isFinite(contentLength) ? contentLength : 0
    })
  );

  res.status(200).json({ ok: true, receivedAt });
}
