import { LocalSpeech } from "../local/speech.js";
import type { DecisionEvent } from "../adapters/decision.js";
import "dotenv/config";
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

const optimized = process.argv.includes("--optimized");
const retest = process.argv.includes("--retest");
const notes = process.argv.includes("--notes");
const clarity = notes || process.argv.includes("--clarity");
const listen = clarity || process.argv.includes("--listen");
const check = listen || process.argv.includes("--check");
const quick = check || process.argv.includes("--quick");
const direct = quick || process.argv.includes("--direct");
const action = direct || process.argv.includes("--action");
if (action && retest) throw new Error("Select one mode");
const speaker = action || retest || process.argv.includes("--speaker");
const intent = speaker || process.argv.includes("--intent");
const audio = intent || process.argv.includes("--audio");
const local = audio || process.argv.includes("--local");
const speech = local || process.argv.includes("--speech");
const voice = speech || process.argv.includes("--voice");
const evidence = voice || process.argv.includes("--evidence");
const verified = evidence || process.argv.includes("--verified");
if (verified && optimized) throw new Error("Select one evaluation mode");
const suite = notes ? "notes" : clarity ? "clarity" : listen ? "listen" : check ? "check" : quick ? "quick" : direct ? "direct" : action ? "action" : speaker ? "speaker" : intent ? "intent" : audio ? "audio" : local ? "local" : speech ? "speech" : voice ? "voice" : evidence ? "evidence" : verified ? "verification" : optimized || process.argv.includes("--efficiency") ? "efficiency" : process.argv.includes("--challenge") ? "challenge" : "holdout";
const folder = path.join(DATA_DIR, "eval", suite);
const read = (name: string) => fs.readFileSync(path.join(folder, name), "utf8");
const samples: EvalSample[] = JSON.parse(read("samples.json"));
const methods = ["adaptive", "rules", "naive", "previous"] as const;

type Method = typeof methods[number];
const plan: { reference: string; detector: string; model: string; grounding: boolean; thresholds: Record<Method, [number, number]> } = JSON.parse(read("protocol.json"));

async function run() {
  if (suite === "voice") throw new Error("Use --speech for live runs. The retired voice trial is available at 68ba735.");
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  if (config.appMode !== "live" || config.geminiModel !== plan.model || !config.safeBrowsingApiKey)
    throw new Error("Holdout requires live mode, the frozen Gemini model and both keys");
  const hash = createHash("sha256").update(read("protocol.json")).update(read("samples.json"));
  for (const sample of samples) hash.update(buildMediaFromSample(sample)?.bufferRef ?? "");
  if (optimized) hash.update("optimized-13b5cac");
  const id = hash.digest("hex");
  if (suite === "speaker" && !retest) throw new Error("Use --retest or checkout 80ef1fd for the original run");
  const file = path.join(DATA_DIR, "eval", "live_report." + (retest ? "speaker-retest" : optimized ? "optimized" : suite) + ".jsonl");
  const done = new Set<string>();
  if (process.argv.includes("--resume")) {
    for (const line of fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean)) {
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
    shortFirstAttempt: quick, model: plan.model, apiKey: config.geminiApiKey, adaptive: true,
    timeoutMs: config.geminiTimeoutMs, disableSearch: !plan.grounding,
    beforeRequest: async () => {
      const start = performance.now();
      if (next > start) await new Promise(resolve => setTimeout(resolve, next - start));
      next = performance.now() + interval;
      waited += performance.now() - start;
    }
  };
  const worker = local && !intent ? new LocalSpeech() : null;
  const events: DecisionEvent[] = [];
  deps.gemini = createLiveGeminiClient({
    ...options, voiceIntent: clarity ? "classifyFirst" : listen, actionCheck: check, directRouting: direct, roleAware: speaker, intentRouting: intent, localRouting: audio, ...(worker && !audio && { transcribe: worker.transcribe }), fastRouting: voice, evidenceRouting: evidence, verifiedRouting: verified, optimized: verified || optimized, compactDecision: suite === "efficiency" && !optimized,
    onDecisionEvent(event) { if (optimized || verified) events.push(event); }
  });
  const reference = (voice || suite === "efficiency" && !optimized) ? createRuntimeDependencies(config) : null;
  try {
    if (worker) {
      const start = performance.now();
      if (!await worker.warmup()) throw new Error("Local Whisper unavailable");
      console.log("Whisper startup ms", Math.round(performance.now() - start));
    }
    if (reference) reference.deps.gemini = createLiveGeminiClient(voice ? { ...options, actionCheck: listen, directRouting: listen, roleAware: direct, intentRouting: speaker, localRouting: intent, ...(audio && worker && { transcribe: worker.transcribe }), fastRouting: local, optimized: true, evidenceRouting: true, onDecisionEvent: event => events.push(event) } : options);
    for (const [i, sample] of samples.entries()) {
      const order: Method[] = methods.slice(0, reference ? 4 : 3);
      if (reference) order.push(...order.splice(0, i % order.length));
      else if (i % 2) order.reverse();
      for (const method of order) {
        if (done.has(method + sample.id) || (retest && method !== "adaptive")) continue;
        events.length = 0;
        const [low, high] = plan.thresholds[method];
        let prediction: SystemPrediction;
        if (method === "adaptive" || method === "previous") {
          const result = await runVeriwaOverSamples([sample], method === "previous" ? reference!.deps : deps, {
            suspiciousThreshold: low, dangerousThreshold: high,
            status: "LOCKED_FROM_VALIDATION", version: retest ? "6648b95" : optimized ? "13b5cac" : method === "previous" ? plan.reference : plan.detector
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
            fs.appendFileSync(file, JSON.stringify({ id, method, sampleId: sample.id, invalid: true, ...(optimized || verified ? { events } : {}) }) + "\n");
            continue;
          }
          prediction.latencyMs = Math.max(0, prediction.latencyMs - (waited - start));
        }
        fs.appendFileSync(file, JSON.stringify({ id, method, ...prediction, ...(optimized || verified ? { events } : {}) }) + "\n");
      }
      if ((i + 1) % 5 === 0) console.log("Completed", i + 1, "/", samples.length);
    }
  } finally { worker?.dispose(); reference?.dispose(); dispose(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
