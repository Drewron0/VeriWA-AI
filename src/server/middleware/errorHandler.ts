import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/errors.js";
import type { LoggerLike } from "../../types/contracts.js";

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "script-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'"
    ].join("; ")
  );
  next();
}

export function createErrorHandler(logger: LoggerLike) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof AppError) {
      if (err.httpStatus >= 500) {
        logger.error("http_app_error", { errorCode: err.code, status: err.httpStatus });
      }
      res.status(err.httpStatus).json({
        error: {
          code: err.code,
          message: err.exposeMessage ? err.message : "Request failed safely"
        }
      });
      return;
    }

    logger.error("http_unhandled_error", {
      errorCode: err instanceof Error ? err.name : "INTERNAL_ERROR"
    });
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error"
      }
    });
  };
}
