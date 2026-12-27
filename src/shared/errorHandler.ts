import type { NextFunction, Request, Response } from "express";

export function errorHandler(
  err: unknown, _req: Request, res: Response, _next: NextFunction
): void {
  const candidate = typeof err === "object" && err !== null
      ? (err as Partial<{ status: number; statusCode: number; type: string }>)
      : {};
  const status = candidate.status ?? candidate.statusCode;

  if (candidate.type === "entity.too.large" || status === 413) {
    res.status(413).json({ ok: false, error: "PAYLOAD_TOO_LARGE" });
    return;
  }

  if (candidate.type === "entity.parse.failed" || status === 400) {
    res.status(400).json({ ok: false, error: "INVALID_JSON" });
    return;
  }

  res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
}
