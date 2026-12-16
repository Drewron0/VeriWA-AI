import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./env.js";
import { DEFAULT_THRESHOLDS, type ClassificationThresholds } from "./thresholds.js";
import { DATA_DIR } from "../data/catalogs.js";
import { createLiveGeminiClient, createMockGeminiClient } from "../adapters/geminiClient.js";
import { createGowaClient } from "../adapters/gowaClient.js";
import { createSafeBrowsingClient } from "../adapters/safeBrowsingClient.js";
import { createSafeShortlinkResolver } from "../utils/httpSafe.js";
import { createLogger } from "../utils/logger.js";
import { InMemoryTtlStore } from "../utils/ttlStore.js";
import type { GowaAdapter, PipelineDependencies } from "../types/contracts.js";

function loadLockedThresholdsIfPresent(): ClassificationThresholds {
  const reportPath = path.join(DATA_DIR, "eval", "latest_report.json");
  if (!fs.existsSync(reportPath)) return DEFAULT_THRESHOLDS;
  try {
    const raw = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
      lockedThresholds?: ClassificationThresholds;
    };
    if (
      raw.lockedThresholds &&
      typeof raw.lockedThresholds.suspiciousThreshold === "number" &&
      typeof raw.lockedThresholds.dangerousThreshold === "number"
    ) {
      return raw.lockedThresholds;
    }
  } catch {
    // Fall back safely to default thresholds if report JSON is unreadable.
  }
  return DEFAULT_THRESHOLDS;
}

export function createRuntimeDependencies(config: AppConfig): {
  deps: PipelineDependencies;
  gowa: GowaAdapter;
  dispose: () => void;
} {
  const logger = createLogger({ minLevel: config.nodeEnv === "test" ? "error" : "info" });

  const dedupStore = new InMemoryTtlStore<string>({ maxEntries: config.dedupMaxEntries, sweepIntervalMs: 60_000 });
  const rateLimitStore = new InMemoryTtlStore<number>({ maxEntries: config.dedupMaxEntries, sweepIntervalMs: 60_000 });
  const cooldownNoticeStore = new InMemoryTtlStore<boolean>({ maxEntries: config.dedupMaxEntries, sweepIntervalMs: 60_000 });

  const safeBrowsing = createSafeBrowsingClient({
    apiKey: config.safeBrowsingApiKey,
    timeoutMs: config.safeBrowsingTimeoutMs
  });

  const shortlinkResolver = createSafeShortlinkResolver({
    defaultTimeoutMs: config.shortlinkTimeoutMs,
    defaultMaxHops: config.shortlinkMaxHops
  });

  const gemini =
    config.appMode === "live" && config.geminiApiKey.length > 0
      ? createLiveGeminiClient({
          apiKey: config.geminiApiKey,
          model: config.geminiModel,
          timeoutMs: config.geminiTimeoutMs
        })
      : createMockGeminiClient();

  if (gemini.isMockMode) {
    logger.warn("startup_demo_offline_mode", {
      appMode: config.appMode,
      geminiMockMode: true,
      safeBrowsingConfigured: config.safeBrowsingApiKey.length > 0
    });
  }

  const gowa = createGowaClient({ config, logger });

  const deps: PipelineDependencies = {
    config,
    thresholds: loadLockedThresholdsIfPresent(),
    dedupStore,
    rateLimitStore,
    cooldownNoticeStore,
    safeBrowsing,
    shortlinkResolver,
    gemini,
    logger
  };

  return {
    deps,
    gowa,
    dispose: () => {
      dedupStore.dispose();
      rateLimitStore.dispose();
      cooldownNoticeStore.dispose();
    }
  };
}
