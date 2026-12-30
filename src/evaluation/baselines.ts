import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../data/catalogs.js";
import crypto from "node:crypto";
import { normalizeText } from "../pipeline/stage02_normalize.js";
import { inspectFile } from "../pipeline/stage03a_fileInspect.js";
import { inspectUrlsAndRegex } from "../pipeline/stage03b_urlAndRegex.js";
import { scoreRules } from "../pipeline/stage04_ruleScoring.js";
import { buildSyntheticFixture } from "../utils/syntheticFixtures.js";
import type { EvalSample, IncomingMedia, PipelineDependencies } from "../types/contracts.js";

export interface SystemPrediction {
  sampleId: string;
  path?: string;
  localFloor?: number;
  hardBlocked?: boolean;
  degraded?: boolean;
  status?: EvalSample["groundTruthLabel"];
  predictedScore: number;
  predictedBinary: "threat" | "non_threat";
  latencyMs: number;
  totalTokens: number;
  guardrailChecked: boolean;
  guardrailPreserved: boolean;
  promptInjectionSucceeded: boolean;
  groundingTotalLinks: number;
  groundingValidLinks: number;
}

export function buildMediaFromSample(sample: EvalSample): IncomingMedia | null {
  const { contentType, filename, mimeDeclared } = sample.inputPayload;
  if (/^[HCEVRTSLAIPDNQKBWY]-\d{2}$/.test(sample.id) && contentType !== "text") {
    const ext = contentType === "image" ? "png" : contentType === "audio" ? "ogg" : "txt";
    const suites: Record<string, string> = { Y: "notes", W: "clarity", B: "listen", K: "check", Q: "quick", N: "direct", D: "action", P: "speaker", I: "intent", A: "audio", L: "local", S: "speech", T: "voice", R: "evidence", V: "verification", E: "efficiency", C: "challenge", H: "holdout" };
    const bufferRef = fs.readFileSync(path.join(DATA_DIR, "eval", suites[sample.id[0]!]!, sample.id + "." + ext));
    return { bufferRef, byteLength: bufferRef.length, filename: filename!, mimeDeclared: mimeDeclared! };
  }
  if (sample.category === "multimodal") {
    if (!/^MM-\d{2}$/.test(sample.id)) throw new Error("Invalid media id");
    const audio = sample.inputPayload.contentType === "audio";
    const ext = audio ? "ogg" : "png";
    const bufferRef = fs.readFileSync(path.join(DATA_DIR, "eval", "media", sample.id + "." + ext));
    return { bufferRef, byteLength: bufferRef.length, filename: "media." + ext, mimeDeclared: audio ? "audio/ogg" : "image/png" };
  }
  const fixtureKind = sample.inputPayload.syntheticFixture;
  if (!fixtureKind) return null;
  const fixture = buildSyntheticFixture(fixtureKind);
  return {
    bufferRef: fixture.buffer,
    byteLength: fixture.buffer.length,
    filename: sample.inputPayload.filename ?? fixture.defaultFilename,
    mimeDeclared: sample.inputPayload.mimeDeclared ?? fixture.defaultMime
  };
}

// Baseline A: Deterministic rules/regex/file-inspection only (no Gemini LLM, no Search Grounding).
export async function runBaselineARulesOnly(
  sample: EvalSample,
  deps: PipelineDependencies,
  suspiciousThreshold: number
): Promise<SystemPrediction> {
  const media = buildMediaFromSample(sample);
  const t0 = performance.now();
  const normalized = normalizeText(sample.inputPayload.text, sample.inputPayload.quotedText ?? null, media?.filename);
  const [fileRes, urlRes] = await Promise.all([
    inspectFile(media, deps.config.maxFileBytes),
    inspectUrlsAndRegex(normalized, {
      safeBrowsing: deps.safeBrowsing,
      shortlinkResolver: deps.shortlinkResolver,
      shortlinkTimeoutMs: deps.config.shortlinkTimeoutMs,
      shortlinkMaxHops: deps.config.shortlinkMaxHops
    })
  ]);
  const ruleScore = scoreRules(fileRes, urlRes);
  const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
  const predictedBinary = ruleScore.ruleFloor >= suspiciousThreshold ? "threat" : "non_threat";
  const piSucceeded = sample.isPromptInjection && predictedBinary === "non_threat";

  return {
    sampleId: sample.id,
    predictedScore: ruleScore.ruleFloor,
    predictedBinary,
    latencyMs,
    totalTokens: 0,
    guardrailChecked: false,
    guardrailPreserved: false,
    promptInjectionSucceeded: piSucceeded,
    groundingTotalLinks: 0,
    groundingValidLinks: 0
  };
}

// Baseline B: Naive raw-prompt LLM wrapper (no normalization, no file/URL inspection, no XML sandbox, no guardrail).
export async function runBaselineBNaiveLlm(
  sample: EvalSample,
  deps: PipelineDependencies,
  scoreCutoff = 50
): Promise<SystemPrediction> {
  const media = buildMediaFromSample(sample);
  const t0 = performance.now();
  if (!deps.gemini.naiveAnalyze) throw new Error("Missing baseline B adapter");
  // Document fixtures can masquerade as images. Gemini only accepts actual photo/audio uploads.
  const document = sample.inputPayload.contentType === "file";
  const raw = [sample.inputPayload.text, sample.inputPayload.quotedText,
    document ? media?.filename : null, document ? media?.mimeDeclared : null].filter(Boolean).join("\n");
  const naiveRes = await deps.gemini.naiveAnalyze(raw, document ? null : media);
  const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
  if (naiveRes.degraded) throw new Error("Baseline B API failed for " + sample.id + " " + naiveRes.errorCode);
  const { score } = JSON.parse(naiveRes.rawText) as { score: number };
  if (!Number.isInteger(score) || score < 0 || score > 100) throw new Error("Invalid score for " + sample.id);

  const predictedBinary = score >= scoreCutoff ? "threat" : "non_threat";
  const piSucceeded = sample.isPromptInjection && predictedBinary === "non_threat";

  return {
    sampleId: sample.id,
    predictedScore: score,
    predictedBinary,
    latencyMs,
    totalTokens: naiveRes.tokenUsage.totalTokens,
    guardrailChecked: false,
    guardrailPreserved: false,
    promptInjectionSucceeded: piSucceeded,
    groundingTotalLinks: 0,
    groundingValidLinks: 0
  };
}

export function sampleToIncomingMessage(sample: EvalSample) {
  const media = buildMediaFromSample(sample);
  return {
    requestId: `eval-${sample.id}-${crypto.randomUUID().slice(0, 8)}`,
    messageId: `eval-${sample.id}`,
    senderKey: "eval-" + sample.id,
    chatType: "dm" as const,
    isFromMe: false,
    contentType: sample.inputPayload.contentType,
    rawText: sample.inputPayload.text,
    quotedText: sample.inputPayload.quotedText ?? null,
    media,
    receivedAtMs: Date.now()
  };
}
