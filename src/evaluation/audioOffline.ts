// Measure coverage before any cloud request. Never count an API-dependent
// sample as an offline prediction, even if the degraded pipeline gives a label.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../data/catalogs.js";
import { loadConfig } from "../config/env.js";
import { createRuntimeDependencies } from "../config/runtimeDeps.js";
import { createLiveGeminiClient } from "../adapters/geminiClient.js";
import { runBaselineARulesOnly } from "./baselines.js";
import { runVeriwaOverSamples } from "./runEval.js";
import type { EvalSample } from "../types/contracts.js";

const dir = path.join(DATA_DIR, "eval", "audio");
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8"));
const samples: EvalSample[] = read("samples");
const plan = read("protocol");
const { deps, dispose } = createRuntimeDependencies(loadConfig({ NODE_ENV: "test", APP_MODE: "demo_offline" }));
const local = [], pending = [], ruleErrors = [];
try {
  let requested = false;
  deps.gemini = createLiveGeminiClient({
    adaptive: true, fastRouting: true, localRouting: true, optimized: true, disableSearch: true,
    apiKey: "unused", model: plan.model, timeoutMs: 1000,
    fetchFn: async () => { requested = true; return new Response(null, { status: 400 }); }
  });
  for (const s of samples) {
    const rules = await runBaselineARulesOnly(s, deps, plan.thresholds.rules[0]);
    if (rules.predictedBinary !== s.groundTruthBinary) ruleErrors.push(s.id);
    requested = false;
    const [low, high] = plan.thresholds.adaptive;
    try {
      const { preds: [r] } = await runVeriwaOverSamples([s], deps, {
        suspiciousThreshold: low, dangerousThreshold: high, status: "LOCKED_FROM_VALIDATION", version: plan.detector
      }, () => 0, new Map());
      if (!requested && r && !r.degraded) {
        local.push({ id: s.id, path: r.path, correct: r.predictedBinary === s.groundTruthBinary });
        continue;
      }
    } catch (e) {
      if (!requested || !(e instanceof Error) || !e.message.startsWith("Gemini failed for ")) throw e;
    }
    pending.push(s.id);
  }
  console.log(JSON.stringify({ total: samples.length, ruleErrors, local, requiresCloud: pending.length }, null, 2));
} finally { dispose(); }
