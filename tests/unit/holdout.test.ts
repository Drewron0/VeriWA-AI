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
      predictedBinary: correct ? s.groundTruthBinary : "non_threat"
    } as SystemPrediction));
    const ci = computePairedBootstrap(pair, predictions(true), predictions(false), {
      clusterByTemplate: true, iterations: 100
    });
    expect(ci.recallDiff.ciLow).toBe(1);
    expect(ci.recallDiff.ciHigh).toBe(1);
  });
});
