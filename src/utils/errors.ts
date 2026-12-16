export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "WEBHOOK_AUTH_FAILED"
  | "RATE_LIMITED"
  | "DUPLICATE_MESSAGE"
  | "PAYLOAD_TOO_LARGE"
  | "SSRF_BLOCKED"
  | "ZIP_BOMB_DETECTED"
  | "EXTERNAL_TIMEOUT"
  | "SCHEMA_VALIDATION_FAILED"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly httpStatus: number;
  public readonly exposeMessage: boolean;

  constructor(code: AppErrorCode, message: string, httpStatus = 500, exposeMessage = false) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.httpStatus = httpStatus;
    this.exposeMessage = exposeMessage;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super("VALIDATION_ERROR", message, 400, true);
  }
}

export class WebhookAuthError extends AppError {
  constructor(message = "Invalid webhook signature") {
    super("WEBHOOK_AUTH_FAILED", message, 401, true);
  }
}

export class RateLimitError extends AppError {
  public readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super("RATE_LIMITED", "Too many requests", 429, true);
    this.retryAfterMs = retryAfterMs;
  }
}

export class DuplicateMessageError extends AppError {
  constructor() {
    super("DUPLICATE_MESSAGE", "Duplicate message ignored", 200, true);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Payload exceeds allowed size limit") {
    super("PAYLOAD_TOO_LARGE", message, 413, true);
  }
}

export class SsrfBlockedError extends AppError {
  constructor(message = "URL target blocked by SSRF policy") {
    super("SSRF_BLOCKED", message, 400, false);
  }
}

export class ZipBombError extends AppError {
  constructor(message = "Archive exceeds safe decompression bounds") {
    super("ZIP_BOMB_DETECTED", message, 400, false);
  }
}

export class ExternalTimeoutError extends AppError {
  constructor(message = "External service timed out") {
    super("EXTERNAL_TIMEOUT", message, 504, false);
  }
}

export class SchemaValidationError extends AppError {
  constructor(message = "Model output failed schema validation") {
    super("SCHEMA_VALIDATION_FAILED", message, 502, false);
  }
}
