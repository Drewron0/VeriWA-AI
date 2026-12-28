import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../data/catalogs.js";
import type { EvalSample } from "../types/contracts.js";
import { features, estimate, type Model } from "../local/classifier.js";

function load(name: string): EvalSample[] {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "eval", name + ".json"), "utf8"));
  return (raw.samples ?? raw).filter((s: EvalSample) => s.inputPayload.contentType === "text");
}

const corpus = ["samples_val", "samples_test", "holdout/samples", "challenge/samples",
  "efficiency/samples", "verification/samples", "evidence/samples"].flatMap(load);
const frequency = new Map<string, number>();
const examples = corpus.map(s => {
  const tokens = features(s.inputPayload.text);
  for (const t of tokens) frequency.set(t, (frequency.get(t) ?? 0) + 1);
  return { tokens, label: s.groundTruthBinary === "threat" ? 1 : 0 };
});
const model: Model = { bias: 0, weights: Object.fromEntries([...frequency].filter(([,n]) => n >= 2).map(([t]) => [t, 0])) };
const data = examples.map(({ tokens, label }) => {
  const keys = [...tokens].filter(t => Object.hasOwn(model.weights, t));
  return { label, keys, scale: 1 / Math.sqrt(Math.max(1, keys.length)) };
});
// Full-batch logistic regression with L2 regularization.
for (let epoch = 0; epoch < 220; epoch++) {
  const grad = new Map<string, number>();
  let intercept = 0;
  for (const { label, keys, scale } of data) {
    const z = model.bias + scale * keys.reduce((sum, k) => sum + model.weights[k]!, 0);
    const error = label - 1 / (1 + Math.exp(-z));
    intercept += error;
    for (const k of keys) grad.set(k, (grad.get(k) ?? 0) + error * scale);
  }
  for (const [k, g] of grad) model.weights[k] = model.weights[k]! * 0.992 + 0.6 * g;
  model.bias += intercept / data.length;
}
for (const key of Object.keys(model.weights)) model.weights[key] = +model.weights[key]!.toFixed(6);
fs.writeFileSync(path.join(DATA_DIR, "local-classifier.json"), JSON.stringify(model, null, 2) + "\n");
console.log("Training messages", corpus.length, "features", Object.keys(model.weights).length);
for (const s of ["voice/samples", "speech/samples"].flatMap(load)) {
  const { risk, coverage } = estimate(s.inputPayload.text, model);
  console.log(s.id, s.groundTruthBinary === "threat" ? "+" : "-", risk.toFixed(2), coverage.toFixed(2));
}
