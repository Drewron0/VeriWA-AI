import type { AppConfig } from "../config/env.js";
import type { GowaAdapter, LoggerLike } from "../types/contracts.js";
import { PayloadTooLargeError, SsrfBlockedError } from "../utils/errors.js";

export interface GowaClientOptions {
  config: AppConfig;
  logger: LoggerLike;
  fetchFn?: typeof fetch;
  maxRetries?: number;
  baseBackoffMs?: number;
  downloadTimeoutMs?: number;
}

export function createGowaClient(options: GowaClientOptions): GowaAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const maxRetries = options.maxRetries ?? 2;
  const baseBackoffMs = options.baseBackoffMs ?? 200;
  const downloadTimeoutMs = options.downloadTimeoutMs ?? 5000;
  const allowedOrigin = new URL(options.config.gowaBaseUrl).origin;

  const authHeaders = (deviceId?: string): Record<string, string> => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.config.gowaBasicUser || options.config.gowaBasicPass) {
      const encoded = Buffer.from(`${options.config.gowaBasicUser}:${options.config.gowaBasicPass}`).toString("base64");
      headers["Authorization"] = `Basic ${encoded}`;
    }
    const resolvedDeviceId = deviceId || options.config.gowaDeviceId;
    if (resolvedDeviceId) {
      headers["X-Device-Id"] = resolvedDeviceId;
    }
    return headers;
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      t.unref();
    });

  return {
    async sendMessage(toJid, text, meta) {
      const endpoint = `${options.config.gowaBaseUrl}/send/message`;
      const bodyPayload: Record<string, string> = { phone: toJid, message: text };
      if (meta?.replyMessageId) {
        bodyPayload["reply_message_id"] = meta.replyMessageId;
      }
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          const res = await fetchFn(endpoint, {
            method: "POST",
            headers: authHeaders(meta?.deviceId),
            body: JSON.stringify(bodyPayload),
            signal: AbortSignal.timeout(5000)
          });

          if (res.ok) {
            return { ok: true, status: res.status };
          }
          // Never retry 4xx client errors (invalid recipient, bad auth, malformed body).
          if (res.status >= 400 && res.status < 500) {
            options.logger.warn("gowa_send_client_error", { status: res.status });
            return { ok: false, status: res.status, errorCode: `GOWA_HTTP_${res.status}` };
          }
          if (attempt < maxRetries) {
            const jitter = Math.floor(Math.random() * 80);
            await sleep(baseBackoffMs * Math.pow(2, attempt) + jitter);
            continue;
          }
          options.logger.warn("gowa_send_server_error", { status: res.status });
          return { ok: false, status: res.status, errorCode: `GOWA_HTTP_${res.status}` };
        } catch {
          if (attempt < maxRetries) {
            const jitter = Math.floor(Math.random() * 80);
            await sleep(baseBackoffMs * Math.pow(2, attempt) + jitter);
            continue;
          }
          options.logger.warn("gowa_send_unreachable", { errorCode: "GOWA_UNREACHABLE" });
          return { ok: false, errorCode: "GOWA_UNREACHABLE" };
        }
      }
      return { ok: false, errorCode: "GOWA_UNKNOWN" };
    },

    async downloadMedia(downloadUrl, maxBytes, deviceId) {
      let target: URL;
      try {
        target =
          (!downloadUrl.includes("..") && /^\/?statics\/media\/[a-zA-Z0-9_.-]+$/.test(downloadUrl)) ||
          /^\/message\/[a-zA-Z0-9_-]+\/download$/.test(downloadUrl)
            ? new URL(downloadUrl, allowedOrigin)
            : new URL(downloadUrl);
      } catch {
        throw new SsrfBlockedError("Invalid media download URL");
      }
      // Restrict media fetches strictly to the configured GOWA origin.
      if (target.origin !== allowedOrigin || (target.protocol !== "http:" && target.protocol !== "https:")) {
        throw new SsrfBlockedError("Media download origin does not match GOWA_BASE_URL");
      }

      const headers = authHeaders(deviceId);
      delete headers["Content-Type"];

      const res = await fetchFn(target.toString(), {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(downloadTimeoutMs)
      });
      if (!res.ok || !res.body) {
        throw new Error(`GOWA_MEDIA_HTTP_${res.status}`);
      }

      const declaredLen = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        throw new PayloadTooLargeError("Inbound media exceeds MAX_FILE_BYTES");
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new PayloadTooLargeError("Inbound media stream exceeds MAX_FILE_BYTES");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }

      return Buffer.concat(chunks.map((c) => Buffer.from(c)));
    }
  };
}
