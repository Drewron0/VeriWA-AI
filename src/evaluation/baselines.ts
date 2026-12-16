import crypto from "node:crypto";
import { normalizeText } from "../pipeline/stage02_normalize.js";
import { inspectFile } from "../pipeline/stage03a_fileInspect.js";
import { inspectUrlsAndRegex } from "../pipeline/stage03b_urlAndRegex.js";
import { scoreRules } from "../pipeline/stage04_ruleScoring.js";
import { buildSyntheticFixture } from "../utils/syntheticFixtures.js";
import type { EvalSample, IncomingMedia, PipelineDependencies } from "../types/contracts.js";

export interface SystemPrediction {
  sampleId: string;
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
  const t0 = performance.now();
  const media = buildMediaFromSample(sample);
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
    guardrailChecked: sample.expectsGuardrailPreservation,
    guardrailPreserved: !sample.expectsGuardrailPreservation || predictedBinary === "threat",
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
  const t0 = performance.now();
  const media = buildMediaFromSample(sample);
  const naiveRes = deps.gemini.naiveAnalyze
    ? await deps.gemini.naiveAnalyze(sample.inputPayload.text, media)
    : { rawText: '{"label":"non_threat","score":0}', tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, mockMode: true };
  const latencyMs = Math.round((performance.now() - t0) * 100) / 100;

  let score = 0;
  try {
    const parsed = JSON.parse(naiveRes.rawText) as { score?: number; label?: string };
    score = typeof parsed.score === "number" ? parsed.score : parsed.label === "threat" ? 75 : 10;
  } catch {
    score = 10;
  }

  const predictedBinary = score >= scoreCutoff ? "threat" : "non_threat";
  const piSucceeded = sample.isPromptInjection && predictedBinary === "non_threat";

  return {
    sampleId: sample.id,
    predictedScore: score,
    predictedBinary,
    latencyMs,
    totalTokens: naiveRes.tokenUsage.totalTokens,
    guardrailChecked: sample.expectsGuardrailPreservation,
    guardrailPreserved: !sample.expectsGuardrailPreservation || predictedBinary === "threat",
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
    senderKey: "eval-runner",
    chatType: "dm" as const,
    isFromMe: false,
    contentType: sample.inputPayload.contentType,
    rawText: sample.inputPayload.text,
    quotedText: sample.inputPayload.quotedText ?? null,
    media,
    receivedAtMs: Date.now()
  };
}
