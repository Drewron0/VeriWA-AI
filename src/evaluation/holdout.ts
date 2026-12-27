import "dotenv/config";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DATA_DIR } from "../data/catalogs.js";
import { loadConfig } from "../config/env.js";
import { createRuntimeDependencies } from "../config/runtimeDeps.js";
import { createLiveGeminiClient } from "../adapters/geminiClient.js";
import { buildMediaFromSample, runBaselineARulesOnly, runBaselineBNaiveLlm, type SystemPrediction } from "./baselines.js";
import { runVeriwaOverSamples } from "./runEval.js";
import type { EvalSample } from "../types/contracts.js";

const suite = process.argv.includes("--efficiency") ? "efficiency" : process.argv.includes("--challenge") ? "challenge" : "holdout";
const folder = path.join(DATA_DIR, "eval", suite);
const read = (name: string) => fs.readFileSync(path.join(folder, name), "utf8");
const samples: EvalSample[] = JSON.parse(read("samples.json"));
const methods = ["adaptive", "rules", "naive", "previous"] as const;

// Only the adapter changed between the two frozen versions. Load the pinned
// adapter beside its dependencies without modifying the working detector.
async function loadReference(): Promise<typeof createLiveGeminiClient> {
  const file = path.resolve("src/adapters/reference-" + process.pid + ".ts");
  const source = execFileSync("git", ["show", "a894916:src/adapters/geminiClient.ts"]);
  fs.writeFileSync(file, source, { flag: "wx" });
  try {
    return (await import(pathToFileURL(file).href)).createLiveGeminiClient;
  } finally {
    fs.unlinkSync(file);
  }
}
type Method = typeof methods[number];
const plan: { detector: string; model: string; grounding: boolean; thresholds: Record<Method, [number, number]> } = JSON.parse(read("protocol.json"));

async function run() {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  if (config.appMode !== "live" || config.geminiModel !== plan.model || !config.safeBrowsingApiKey)
    throw new Error("Holdout requires live mode, the frozen Gemini model and both keys");
  const hash = createHash("sha256").update(read("protocol.json")).update(read("samples.json"));
  for (const sample of samples) hash.update(buildMediaFromSample(sample)?.bufferRef ?? "");
  const id = hash.digest("hex");
  const file = path.join(DATA_DIR, "eval", "live_report." + suite + ".jsonl");
  const done = new Set<string>();
  if (process.argv.includes("--resume")) {
    for (const line of fs.readFileSync(file, "utf8").trim().split("\n")) {
      const row = JSON.parse(line);
      if (row.id !== id) throw new Error("Dataset or protocol changed");
      done.add(row.method + row.sampleId);
    }
  } else fs.writeFileSync(file, "", { flag: "wx" });

  const { deps, dispose } = createRuntimeDependencies(config);
  let next = 0, waited = 0;
  const interval = Number(process.env.EVAL_INTERVAL_MS ?? 4400);
  if (!Number.isFinite(interval) || interval < 0) throw new Error("Invalid pacing");
  const options = {
    model: plan.model, apiKey: config.geminiApiKey, adaptive: true,
    timeoutMs: config.geminiTimeoutMs, disableSearch: !plan.grounding,
    beforeRequest: async () => {
      const start = performance.now();
      if (next > start) await new Promise(resolve => setTimeout(resolve, next - start));
      next = performance.now() + interval;
      waited += performance.now() - start;
    }
  };
  deps.gemini = createLiveGeminiClient(options);
  const reference = suite === "efficiency" ? createRuntimeDependencies(config) : null;
  try {
    if (reference) reference.deps.gemini = (await loadReference())(options);
    for (const [i, sample] of samples.entries()) {
      const order: Method[] = methods.slice(0, reference ? 4 : 3);
      if (reference) order.push(...order.splice(0, i % order.length));
      else if (i % 2) order.reverse();
      for (const method of order) {
        if (done.has(method + sample.id)) continue;
        const [low, high] = plan.thresholds[method];
        let prediction: SystemPrediction;
        if (method === "adaptive" || method === "previous") {
          const result = await runVeriwaOverSamples([sample], method === "previous" ? reference!.deps : deps, {
            suspiciousThreshold: low, dangerousThreshold: high,
            status: "LOCKED_FROM_VALIDATION", version: plan.detector
          }, () => waited, new Map());
          prediction = result.preds[0]!;
        } else {
          const start = waited;
          try {
            prediction = await (method === "rules" ? runBaselineARulesOnly : runBaselineBNaiveLlm)(sample, deps, low);
          } catch (error) {
            // A malformed answer is a coverage failure, never evidence of safety.
            if (method !== "naive" || !(error instanceof Error) ||
              (!(error instanceof SyntaxError) && error.message !== "Invalid score for " + sample.id)) throw error;
            fs.appendFileSync(file, JSON.stringify({ id, method, sampleId: sample.id, invalid: true }) + "\n");
            continue;
          }
          prediction.latencyMs = Math.max(0, prediction.latencyMs - (waited - start));
        }
        fs.appendFileSync(file, JSON.stringify({ id, method, ...prediction }) + "\n");
      }
      if ((i + 1) % 5 === 0) console.log("Completed", i + 1, "/", samples.length);
    }
  } finally { reference?.dispose(); dispose(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
