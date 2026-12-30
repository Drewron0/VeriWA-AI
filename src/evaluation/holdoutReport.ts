import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../data/catalogs.js";
import { buildSystemReport } from "./metrics.js";
import { computePairedBootstrap } from "./bootstrap.js";
import { classify, threeClassF1 } from "./calibrate.js";
import type { EvalSample } from "../types/contracts.js";
import type { SystemPrediction } from "./baselines.js";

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
const dir = path.join(DATA_DIR, "eval", suite);
const read = (name: string) => fs.readFileSync(path.join(dir, name), "utf8");
const allSamples: EvalSample[] = JSON.parse(read("samples.json"));
const plan = JSON.parse(read("protocol.json"));
const fromRun = process.argv.includes("--from-run");
const partial = process.argv.includes("--partial");
if (partial && (optimized || (suite !== "efficiency" && !action))) throw new Error("Unsupported partial report");
const suffix = retest ? ".retest" : optimized ? ".optimized" : partial ? ".partial" : "";
const input = read(fromRun ? "../live_report." + (retest ? "speaker-retest" : optimized ? "optimized" : suite) + ".jsonl" : "predictions" + suffix + ".jsonl");
type Row = SystemPrediction & { id: string; method: string; invalid?: boolean };
const rows: Row[] = input.trim().split("\n").map(line => JSON.parse(line));
if (retest) {
  if (rows.some(r => r.method !== "adaptive")) throw new Error("Expected only the revised candidate");
  const saved: Row[] = read("predictions.jsonl").trim().split("\n").map(line => JSON.parse(line));
  rows.push(...saved.filter(r => r.method !== "adaptive"));
}
// Only report a contiguous prefix of the frozen shuffle. Never select cases by outcome.
const test = partial ? allSamples.slice(0, Math.floor(rows.length / 4)) : allSamples;
if (partial && action) {
  // Preserve an incomplete last case on disk, but score only complete pairs.
  const tail = rows.splice(test.length * 4);
  if (!test.length || tail.some(r => r.sampleId !== allSamples[test.length]?.id || r.id !== rows[0]?.id))
    throw new Error("Checkpoint is not a contiguous prefix");
}
if (partial && test.length >= allSamples.length) throw new Error("Use the complete report");
const byId = new Map(rows.map(p => [p.method + p.sampleId, p]));
if (new Set(rows.map(r => r.id)).size !== 1 || rows.length !== test.length * ((voice || suite === "efficiency" && !optimized) ? 4 : 3) || byId.size !== rows.length)
  throw new Error("Expected exactly one complete run");

function aligned(name: string) {
  return test.map(s => {
    const row = byId.get(name + s.id);
    if (!row) throw new Error("Missing " + name + " " + s.id);
    return row;
  });
}
const adaptive = aligned("adaptive");
const rules = aligned("rules");
const naive = aligned("naive");
const previous = (voice || suite === "efficiency" && !optimized) ? aligned("previous") : null;
const contrasts = [...new Set(test.map(s => s.templateGroupId))]
  .map(group => test.filter(s => s.templateGroupId === group))
  .filter(pair => pair.length === 2 && pair[0]!.groundTruthBinary !== pair[1]!.groundTruthBinary);

function report(name: string, predictions: Row[], population = test) {
  const eligible = population.filter(s => !byId.get(name + s.id)!.invalid);
  const valid = predictions.filter(row => eligible.some(s => s.id === row.sampleId));
  const base = buildSystemReport(name, eligible, valid);
  const [low, high] = plan.thresholds[name];
  const labels = valid.map(p => p.status ?? classify(p, low, high));
  const pairs = contrasts.filter(pair => pair.every(s => population.includes(s)));
  const solved = pairs.filter(pair => pair.every(s => eligible.includes(s) && !base.failedIds.includes(s.id)));
  return { ...base, missing: population.filter(s => !eligible.includes(s)).map(s => s.id),
    threeClassF1: threeClassF1(eligible, labels), contrastPairsCorrect: solved.length,
    contrastPairsTotal: pairs.length, severityErrors: eligible.filter((s,i) => s.groundTruthLabel !== labels[i]).map(s => s.id) };
}
const common = test.filter((_, i) => !adaptive[i]!.invalid && !rules[i]!.invalid && !naive[i]!.invalid && !previous?.[i]?.invalid);
const matched = (preds: Row[]) => preds.filter((_,i) => common.includes(test[i]!));
const compare = (baseline: Row[]) => computePairedBootstrap(common, matched(adaptive), matched(baseline), {
  iterations: 10000, seed: 42617, clusterByTemplate: true, includeCost: suite !== "holdout"
});
function compareContent(type: string) {
  const cases = common.filter(s => s.inputPayload.contentType === type);
  const group = (method: string) => cases.map(s => byId.get(method + s.id)!);
  const summaries = ["adaptive", "previous", "naive", "rules"].map(method => {
    const { metrics, totalTokens, avgTokens, meanLatencyMs, latencyP50Ms, latencyP95Ms, failedIds } =
      buildSystemReport(method, cases, group(method));
    return [method, { metrics, totalTokens, avgTokens, meanLatencyMs, latencyP50Ms, latencyP95Ms, failedIds }];
  });
  const deltaVsNaive = computePairedBootstrap(cases, group("adaptive"), group("naive"), {
    iterations: 10000, seed: 42617, clusterByTemplate: true, includeCost: true
  });
  return [type, { ...Object.fromEntries(summaries), deltaVsNaive }];
}

const result = {
  ...(voice ? { byContent: Object.fromEntries((clarity ? ["audio"] : speech ? ["text", "audio"] : ["text", "audio", "image", "file"]).map(compareContent)) } : {}),
  ...(verified ? { detector: retest ? "6648b95" : plan.detector, dataset: suite, evaluation: retest ? "post-hoc replay with saved baselines" : "unseen" } : {}),
  ...(optimized ? { detector: "13b5cac", dataset: "efficiency", evaluation: "regression" } : {}),
  ...(partial ? { partial: true, planned: allSamples.length, completed: test.length,
    pending: allSamples.slice(test.length).map(s => s.id) } : {}),
  ...(previous ? { previous: report("previous", previous), deltaVsPrevious: compare(previous),
    previousFailedBlocks: test.filter((s,i) => s.expectsHardBlock && !previous[i]!.hardBlocked).map(s => s.id)
  } : {}),
  adaptive: report("adaptive", adaptive), rules: report("rules", rules), naive: report("naive", naive),
  matched: { n: common.length, ...(previous ? { previous: report("previous", previous, common) } : {}), adaptive: report("adaptive", adaptive, common),
    rules: report("rules", rules, common), naive: report("naive", naive, common) },
  hardBlocks: test.filter(s => s.expectsHardBlock).length,
  failedBlocks: test.filter((s,i) => s.expectsHardBlock && !adaptive[i]!.hardBlocked).map(s => s.id),
  routes: Object.fromEntries([...new Set(adaptive.map(p => p.path))].map(k => [k, adaptive.filter(p => p.path === k).length])),
  deltaVsRules: compare(rules), deltaVsNaive: compare(naive)
};
if (fromRun) fs.writeFileSync(path.join(dir, "predictions" + suffix + ".jsonl"), input);
fs.writeFileSync(path.join(dir, "results" + suffix + ".json"), JSON.stringify(result, null, 2) + "\n");
console.table([result.adaptive, result.rules, result.naive, ...(result.previous ? [result.previous] : [])].map(r => ({
  system: r.systemName, ...r.metrics, tokens: r.avgTokens, ms: r.meanLatencyMs, pairs: r.contrastPairsCorrect
})));
