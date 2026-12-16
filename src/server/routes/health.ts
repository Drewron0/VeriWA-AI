import { Router } from "express";
import type { PipelineDependencies } from "../../types/contracts.js";

export function createHealthRouter(deps: PipelineDependencies): Router {
  const router = Router();

  router.get("/healthz", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  router.get("/readyz", (_req, res) => {
    res.status(200).json({
      status: "ready",
      appMode: deps.config.appMode,
      geminiMockMode: deps.gemini.isMockMode,
      safeBrowsingConfigured: deps.config.safeBrowsingApiKey.length > 0,
      safeBrowsingCircuit: deps.safeBrowsing.getCircuitState(),
      dedupEntries: deps.dedupStore.size(),
      rateLimitEntries: deps.rateLimitStore.size(),
      thresholdsVersion: deps.thresholds?.version ?? "default"
    });
  });

  return router;
}
