import type { LoggerLike } from "../types/contracts.js";

const SENSITIVE_KEY_PATTERN =
  /phone|sender|jid|rawtext|quotedtext|body|authorization|apikey|api_key|accesstoken|auth_token|secret|cookie|password|pass|nik|otp|pin|card|account|email|pepper/i;

const RAW_PHONE_IN_STRING = /(?:\+62|62|0)8\d{7,12}\b/g;
const RAW_JID_IN_STRING = /\d{6,16}(?::\d+)?@(?:s\.whatsapp\.net|g\.us|lid)/gi;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    return value
      .replace(RAW_JID_IN_STRING, "[JID_REDACTED]")
      .replace(RAW_PHONE_IN_STRING, "[PHONE_REDACTED]")
      .slice(0, 300);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return "[UNSERIALIZABLE]";
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface StructuredLoggerOptions {
  minLevel?: LogLevel;
  sink?: (line: string) => void;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

export function createLogger(options: StructuredLoggerOptions = {}): LoggerLike {
  const minWeight = LEVEL_WEIGHT[options.minLevel ?? "info"];
  const sink = options.sink ?? ((line: string) => process.stdout.write(`${line}\n`));

  const write = (level: LogLevel, event: string, meta?: Record<string, unknown>): void => {
    if (LEVEL_WEIGHT[level] < minWeight) return;
    const safeMeta = meta ? (sanitizeValue(meta) as Record<string, unknown>) : {};
    const record = {
      ts: new Date().toISOString(),
      level,
      event,
      ...safeMeta
    };
    sink(JSON.stringify(record));
  };

  return {
    debug: (event, meta) => write("debug", event, meta),
    info: (event, meta) => write("info", event, meta),
    warn: (event, meta) => write("warn", event, meta),
    error: (event, meta) => write("error", event, meta)
  };
}
