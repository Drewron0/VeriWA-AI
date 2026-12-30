import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_DIR } from "../../src/data/catalogs.js";
import { buildMediaFromSample } from "../../src/evaluation/baselines.js";
import { computePairedBootstrap } from "../../src/evaluation/bootstrap.js";
import type { EvalSample } from "../../src/types/contracts.js";
import type { SystemPrediction } from "../../src/evaluation/baselines.js";

const load = (name: string) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, "eval", name), "utf8"));
const test: EvalSample[] = load("holdout/samples.json");
const old: EvalSample[] = [...load("samples_val.json").samples, ...load("samples_test.json").samples];
const normalized = ({ inputPayload: p }: EvalSample) =>
  (p.text + (p.quotedText ?? "")).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const media = (items: EvalSample[]) => items.flatMap(s => buildMediaFromSample(s)?.bufferRef?.toString("base64") ?? []);

describe("Unseen challenge set", () => {
  it("separates text, groups, IDs and media from development data", () => {
    const oldText = new Set(old.map(normalized));
    const oldFiles = new Set(media(old));
    for (const s of test) {
      expect(old.some(o => o.id === s.id || o.templateGroupId === s.templateGroupId)).toBe(false);
      if (normalized(s)) expect(oldText.has(normalized(s))).toBe(false);
    }
    expect(new Set(media(test)).size).toBe(20);
    expect(media(test).some(b => oldFiles.has(b))).toBe(false);
  });

  it("contains 30 contrast pairs and five safe-control pairs", () => {
    expect(new Set(test.map(s => s.id)).size).toBe(70);
    const groups = [...new Set(test.map(s => s.templateGroupId))];
    expect(groups).toHaveLength(35);
    for (const group of groups) {
      const pair = test.filter(s => s.templateGroupId === group);
      expect(pair).toHaveLength(2);
      expect(pair.filter(s => s.groundTruthBinary === "threat")).toHaveLength(pair[0]!.category === "normal_aman" ? 0 : 1);
    }
    for (const s of test) expect(s.groundTruthLabel === "Tidak ditemukan indikasi").toBe(s.groundTruthBinary === "non_threat");
  });

  it("resamples both sides of a contrast together", () => {
    const pair = test.filter(s => s.templateGroupId === "fresh-rental");
    const predictions = (correct: boolean) => pair.map(s => ({
      totalTokens: correct ? 10 : 15, latencyMs: correct ? 80 : 40,
      predictedBinary: correct ? s.groundTruthBinary : "non_threat"
    } as SystemPrediction));
    const ci = computePairedBootstrap(pair, predictions(true), predictions(false), {
      clusterByTemplate: true, iterations: 100, includeCost: true
    });
    expect(ci.meanTokensDiff).toMatchObject({ ciLow: -5, ciHigh: -5 });
    expect(ci.meanLatencyDiff).toMatchObject({ ciLow: 40, ciHigh: 40 });
    expect(ci.recallDiff.ciLow).toBe(1);
    expect(ci.recallDiff.ciHigh).toBe(1);
  });
});

const suites = ["challenge", "efficiency", "verification", "evidence", "voice", "speech", "local", "audio", "intent", "speaker", "action", "direct", "quick", "check", "listen", "clarity", "notes"];
it.each(suites)("keeps %s independent of earlier corpora", suite => {
  const fresh: EvalSample[] = load(suite + "/samples.json");
  const previous: EvalSample[] = [...test, ...old, ...suites.slice(0, suites.indexOf(suite))
    .flatMap(name => load(name + "/samples.json"))];
  const size = suite === "notes" ? 48 : suite === "clarity" ? 24 : suite === "listen" ? 60 : ["action", "direct", "quick", "check"].includes(suite) ? 20 : ["speech", "local", "audio", "intent", "speaker"].includes(suite) ? 40 : 70;
  const used = new Set(previous.map(normalized));
  const files = new Set(media(previous));
  expect(fresh).toHaveLength(size);
  expect(new Set(fresh.map(s => s.templateGroupId)).size).toBe(size / 2);
  expect(new Set(fresh.map(s => s.id)).size).toBe(size);
  expect(fresh.filter(s => s.groundTruthBinary === "threat")).toHaveLength(suite === "notes" ? 24 : suite === "clarity" ? 12 : suite === "listen" ? 27 : ["action", "direct", "quick", "check"].includes(suite) ? 9 : ["speech", "local", "audio", "intent", "speaker"].includes(suite) ? 17 : 30);
  expect(new Set(media(fresh)).size).toBe(suite === "notes" ? 48 : suite === "clarity" || suite === "listen" ? 24 : ["action", "direct", "quick", "check"].includes(suite) ? 8 : ["speech", "local", "audio", "intent", "speaker"].includes(suite) ? 16 : suite === "voice" ? 30 : 20);
  expect(media(fresh).some(b => files.has(b))).toBe(false);
  for (const sample of fresh) {
    expect(previous.some(s => s.id === sample.id || s.templateGroupId === sample.templateGroupId)).toBe(false);
    if (normalized(sample)) expect(used.has(normalized(sample))).toBe(false);
    expect(sample.groundTruthLabel === "Tidak ditemukan indikasi").toBe(sample.groundTruthBinary === "non_threat");
  }
});
