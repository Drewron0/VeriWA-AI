import { LocalSpeech } from "../local/speech.js";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./env.js";
import { DEFAULT_THRESHOLDS, LIMITS, type ClassificationThresholds } from "./thresholds.js";
import { DATA_DIR } from "../data/catalogs.js";
import { createLiveGeminiClient, createMockGeminiClient } from "../adapters/geminiClient.js";
import { createGowaClient } from "../adapters/gowaClient.js";
import { createSafeBrowsingClient } from "../adapters/safeBrowsingClient.js";
import { createSafeShortlinkResolver } from "../utils/httpSafe.js";
import { checkDomainAgeRdap } from "../utils/rdapCheck.js";
import { createLogger } from "../utils/logger.js";
import { InMemoryTtlStore } from "../utils/ttlStore.js";
import type { GowaAdapter, PipelineDependencies } from "../types/contracts.js";

function loadLockedThresholdsIfPresent(config: AppConfig): ClassificationThresholds {
  // A simulated or failed calibration must never change runtime decisions.
  if (config.appMode !== "live") return DEFAULT_THRESHOLDS;
  const reportPath = path.join(DATA_DIR, "eval", "live_report.json");
  if (!fs.existsSync(reportPath)) return DEFAULT_THRESHOLDS;
  try {
    const raw = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
      acceptance?: { classification: boolean; hardBlock: boolean; ruleFloor: boolean; provenance: boolean };
      adaptive?: boolean;
      noSearch?: boolean;
      appMode?: string;
      model?: string;
      lockedThresholds?: ClassificationThresholds;
    };
    if (
      raw.adaptive && !raw.noSearch && raw.appMode === config.appMode &&
      raw.model === config.geminiModel &&
      raw.acceptance?.classification && raw.acceptance.hardBlock &&
      raw.acceptance.ruleFloor && raw.acceptance.provenance &&
      raw.lockedThresholds?.status === "LOCKED_FROM_VALIDATION" &&
      raw.lockedThresholds.suspiciousThreshold > 0 &&
      raw.lockedThresholds.suspiciousThreshold <= DEFAULT_THRESHOLDS.suspiciousThreshold &&
      raw.lockedThresholds.suspiciousThreshold < raw.lockedThresholds.dangerousThreshold &&
      raw.lockedThresholds.dangerousThreshold <= LIMITS.HARD_BLOCK_FLOOR &&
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

  const speech = config.localRouting && config.localSpeech && config.appMode === "live" ? new LocalSpeech() : null;
  const optimized = config.localRouting || config.optimizedRouting || config.verifiedRouting || config.evidenceRouting || config.fastRouting;
  const gemini =
    config.appMode === "live" && config.geminiApiKey.length > 0
      ? createLiveGeminiClient({
          adaptive: true,
          optimized,
          fastRouting: config.localRouting || config.fastRouting,
          localRouting: config.localRouting,
          intentRouting: config.localRouting,
          roleAware: config.localRouting,
          directRouting: config.localRouting,
          shortFirstAttempt: config.localRouting,
          actionCheck: config.localRouting,
          voiceIntent: config.localRouting ? (config.roleFirstVoice ? "roleFirst" : "classifyFirst") : false,
          ...(config.geminiThinkingBudget !== undefined ? { thinkingBudget: config.geminiThinkingBudget } : {}),
          ...(speech && { transcribe: speech.transcribe }),
          evidenceRouting: config.evidenceRouting,
          verifiedRouting: config.verifiedRouting,
          onDecisionEvent(event) {
            if (optimized) logger.info("gemini_decision", { ...event });
          },
          allowSearchFallback: true,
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
    thresholds: loadLockedThresholdsIfPresent(config),
    dedupStore,
    rateLimitStore,
    cooldownNoticeStore,
    safeBrowsing,
    shortlinkResolver,
    ...(config.enableRdapCheck && config.appMode === "live" ? { rdapCheck: (host: string) => checkDomainAgeRdap(host) } : {}),
    gemini,
    logger
  };

  return {
    deps,
    gowa,
    dispose: () => {
      speech?.dispose();
      dedupStore.dispose();
      rateLimitStore.dispose();
      cooldownNoticeStore.dispose();
    }
  };
}
