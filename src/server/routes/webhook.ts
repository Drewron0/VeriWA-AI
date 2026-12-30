import { Router } from "express";
import { parseGowaWebhookPayload } from "../../adapters/gowaWebhookParser.js";
import { runPipeline } from "../../pipeline/orchestrator.js";
import { createJsonBodyParser, type RawBodyRequest, verifyWebhookSignature } from "../middleware/bodyLimits.js";
import { ValidationError } from "../../utils/errors.js";
import type { GowaAdapter, PipelineDependencies } from "../../types/contracts.js";

export function createWebhookRouter(deps: PipelineDependencies, gowa: GowaAdapter): Router {
  const router = Router();
  const jsonParser = createJsonBodyParser(deps.config.maxJsonBodyBytes);

  router.post("/webhook/gowa", (_req, res, next) => {
    res.locals.startedAt = performance.now();
    next();
  }, jsonParser, async (req, res, next) => {
    try {
      const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
      if (!contentType.includes("application/json")) {
        throw new ValidationError("Content-Type must be application/json");
      }

      const rawReq = req as RawBodyRequest;
      const sigHeader =
        typeof req.headers["x-hub-signature-256"] === "string"
          ? req.headers["x-hub-signature-256"]
          : typeof req.headers["x-webhook-signature"] === "string"
            ? req.headers["x-webhook-signature"]
            : undefined;

      verifyWebhookSignature(
        rawReq.rawBody,
        sigHeader,
        deps.config.gowaWebhookSecret,
        deps.config.allowInsecureLocalDemo
      );

      const normalizedMsg = parseGowaWebhookPayload(req.body, {
        senderHashPepper: deps.config.senderHashPepper,
        maxTextChars: deps.config.maxTextChars,
        botMentionKeywords: deps.config.botMentionKeywords,
        ...(deps.clock ? { nowMs: deps.clock() } : {})
      });

      // Download media strictly from configured GOWA origin when no inline buffer exists.
      if (normalizedMsg.media && !normalizedMsg.media.bufferRef) {
        const declaredSize = normalizedMsg.media.byteLength;
        const isOversized = declaredSize !== undefined && declaredSize > deps.config.maxFileBytes;
        const downloadTarget =
          normalizedMsg.media.downloadUrl ||
          (normalizedMsg.messageId ? `/message/${encodeURIComponent(normalizedMsg.messageId)}/download` : "");
        if (isOversized) {
          deps.logger.warn("webhook_media_skipped_oversized", { requestId: normalizedMsg.requestId });
        } else if (downloadTarget) {
          try {
            const downloaded = await gowa.downloadMedia(
              downloadTarget,
              deps.config.maxFileBytes,
              normalizedMsg.deviceId
            );
            normalizedMsg.media.bufferRef = downloaded;
            normalizedMsg.media.byteLength = downloaded.length;
          } catch {
            deps.logger.warn("webhook_media_download_failed", { requestId: normalizedMsg.requestId });
          }
        }
      }

      const result = await runPipeline(normalizedMsg, deps);

      if (result.whatsappReply.length > 0 && normalizedMsg.replyToJid) {
        const delivery = await gowa.sendMessage(normalizedMsg.replyToJid, result.whatsappReply, {
          replyMessageId: normalizedMsg.messageId,
          ...(normalizedMsg.deviceId ? { deviceId: normalizedMsg.deviceId } : {})
        });
        deps.logger.info("webhook_to_gowa", {
          ok: delivery.ok,
          route: result.route?.path ?? result.ingress.action,
          elapsedMs: Math.round((performance.now() - res.locals.startedAt) * 100) / 100
        });
      }

      res.status(200).json({
        requestId: result.requestId,
        action: result.ingress.action,
        status: result.verdict?.status ?? null,
        route: result.route?.path ?? null
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
