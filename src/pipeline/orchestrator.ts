import { DEFAULT_THRESHOLDS } from "../config/thresholds.js";
import { runStage01Ingress } from "./stage01_ingress.js";
import { normalizeText } from "./stage02_normalize.js";
import { inspectFile } from "./stage03a_fileInspect.js";
import { inspectUrlsAndRegex } from "./stage03b_urlAndRegex.js";
import { scoreRules } from "./stage04_ruleScoring.js";
import { routeMessage } from "./stage05_routing.js";
import { runStage06GeminiReason } from "./stage06_geminiReason.js";
import { runStage07StructuredOutput } from "./stage07_structuredOutput.js";
import { runStage08Guardrail } from "./stage08_guardrail.js";
import { formatNeedContextReply, formatRateLimitedReply, formatWhatsAppReply } from "./stage09_formatter.js";
import type {
  FileInspectionResult,
  NormalizedIncomingMessage,
  PipelineDependencies,
  PipelineRunResult,
  StageTraceEntry,
  TokenUsage,
  UrlAndRegexResult
} from "../types/contracts.js";

const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

export async function runPipeline(
  msg: NormalizedIncomingMessage,
  deps: PipelineDependencies,
  options?: { bypassIngress?: boolean; verifyGroundingRedirects?: boolean }
): Promise<PipelineRunResult> {
  const perf = deps.nowPerf ?? (() => performance.now());
  const thresholds = deps.thresholds ?? DEFAULT_THRESHOLDS;
  const startTotal = perf();
  const stageTimingsMs: Record<string, number> = {};
  const trace: StageTraceEntry[] = [];

  const mark = (stage: string, label: string, status: StageTraceEntry["status"], durationMs: number, detail: string) => {
    const rounded = Math.round(durationMs * 100) / 100;
    stageTimingsMs[stage] = rounded;
    trace.push({ stage, label, status, durationMs: rounded, detail });
  };

  // Stage 1: Ingress guard, echo-loop drop, dedup, and rate limiter
  const t1 = perf();
  const ingress = options?.bypassIngress
    ? { action: "process" as const }
    : runStage01Ingress(msg, deps);
  mark(
    "stage01_ingress",
    "Ingress & Dedup",
    ingress.action === "process" ? "executed" : ingress.action === "rate_limited" ? "blocked" : "bypassed",
    perf() - t1,
    `action=${ingress.action}`
  );

  if (ingress.action === "rate_limited") {
    return {
      requestId: msg.requestId,
      ingress,
      normalized: null,
      fileResult: null,
      urlResult: null,
      ruleScore: null,
      route: null,
      verdict: null,
      whatsappReply: ingress.sendCooldownNotice ? formatRateLimitedReply(ingress.retryAfterMs) : "",
      trace,
      totalDurationMs: Math.round((perf() - startTotal) * 100) / 100
    };
  }

  if (ingress.action !== "process") {
    return {
      requestId: msg.requestId,
      ingress,
      normalized: null,
      fileResult: null,
      urlResult: null,
      ruleScore: null,
      route: null,
      verdict: null,
      whatsappReply: "",
      trace,
      totalDurationMs: Math.round((perf() - startTotal) * 100) / 100
    };
  }

  try {
    // Stage 2: Unicode NFKC, invisible/BiDi stripping, and UTS #39 skeleton
    const t2 = perf();
    const normalized = normalizeText(msg.rawText, msg.quotedText, msg.media?.filename);
    mark(
      "stage02_normalize",
      "Unicode & UTS #39",
      "executed",
      perf() - t2,
      `zw=${normalized.detectedAnomalies.zeroWidthCount}, tags=${normalized.detectedAnomalies.unicodeTagCount}, rlo=${normalized.detectedAnomalies.bidiRloDetected}, mixed=${normalized.detectedAnomalies.mixedScriptTokens.length}`
    );

    // Stage 3a & 3b: Parallel file inspection + SSRF-safe URL/regex/PII scan
    const t3 = perf();
    const [fileSettled, urlSettled] = await Promise.allSettled([
      inspectFile(msg.media, deps.config.maxFileBytes),
      inspectUrlsAndRegex(normalized, {
        actionCheck: !!deps.gemini.actionCheck,
        ...(deps.gemini.roleAware && msg.contentType === "text" && !msg.media &&
          { replyContext: { author: msg.rawText, quote: msg.quotedText ?? null } }),
        safeBrowsing: deps.safeBrowsing,
        shortlinkResolver: deps.shortlinkResolver,
        ...(deps.rdapCheck ? { rdapCheck: deps.rdapCheck } : {}),
        shortlinkTimeoutMs: deps.config.shortlinkTimeoutMs,
        shortlinkMaxHops: deps.config.shortlinkMaxHops
      })
    ]);
    const t3Elapsed = perf() - t3;

    const fileResult: FileInspectionResult | null = fileSettled.status === "fulfilled" ? fileSettled.value : null;
    const urlResult: UrlAndRegexResult | null = urlSettled.status === "fulfilled" ? urlSettled.value : null;

    mark(
      "stage03a_fileInspect",
      "File & Magic Bytes",
      msg.media ? (fileSettled.status === "fulfilled" ? "executed" : "degraded") : "bypassed",
      t3Elapsed,
      fileResult ? `mime=${fileResult.detectedMime ?? "unknown"}, flags=${fileResult.flags.length}` : "no_media"
    );
    mark(
      "stage03b_urlAndRegex",
      "URL, SSRF & PII",
      urlSettled.status === "rejected"
        ? "degraded"
        : (urlResult?.degradedDependencies.length ?? 0) > 0
          ? "degraded"
          : "executed",
      t3Elapsed,
      urlResult
        ? `urls=${urlResult.extractedUrls.length}, piiMasked=${urlResult.piiMaskCount}, flags=${urlResult.flags.length}`
        : "error"
    );

    // Stage 4: Deterministic rule scoring
    const t4 = perf();
    const ruleScore = scoreRules(fileResult, urlResult);
    mark(
      "stage04_ruleScoring",
      "Rule Scoring",
      "executed",
      perf() - t4,
      `ruleFloor=${ruleScore.ruleFloor}, hardBlock=${ruleScore.hasHardBlockTrigger}, flags=${ruleScore.technicalFlags.length}`
    );

    // Stage 5: 3-path routing
    const t5 = perf();
    const route = routeMessage(msg, normalized, urlResult, ruleScore,
      deps.gemini.adaptive ? (deps.thresholds ?? DEFAULT_THRESHOLDS).suspiciousThreshold : undefined);
    mark("stage05_routing", "3-Path Router", route.path === "hard_block" ? "blocked" : "executed", perf() - t5, `${route.path} (${route.reasonCode})`);

    let analysis = null;
    let totalUsage: TokenUsage = ZERO_USAGE;
    let geminiDegraded = false;
    let geminiErrorCode: string | undefined;

    if (route.path === "ai_analysis" && urlResult) {
      // Stage 6: XML-sandboxed Gemini reasoning + Search Grounding
      const t6 = perf();
      const draft = await runStage06GeminiReason({
        msg,
        urlResult,
        ruleScore,
        gemini: deps.gemini
      });
      mark(
        "stage06_geminiReason",
        draft.directJson ? "Gemini direct" : "Gemini Grounding",
        draft.degraded ? "degraded" : "executed",
        perf() - t6,
        draft.degraded ? `degraded=${draft.errorCode ?? "unknown"}` : `chunks=${draft.groundingChunks.length}, tokens=${draft.tokenUsage.totalTokens}`
      );

      if (draft.searchUnavailable) ruleScore.degradedDependencies.push("google_search");

      // Stage 7: Strict responseSchema JSON extraction + zod validation
      const t7 = perf();
      const stage7 = await runStage07StructuredOutput({
        requestId: msg.requestId,
        draft,
        ruleScore,
        gemini: deps.gemini
      });
      analysis = stage7.analysis;
      totalUsage = stage7.totalUsage;
      geminiDegraded = stage7.degraded;
      geminiErrorCode = stage7.errorCode;
      mark(
        "stage07_structuredOutput",
        draft.directJson ? "Local JSON validation" : "Structured JSON",
        stage7.degraded ? "degraded" : "executed",
        perf() - t7,
        stage7.degraded ? `degraded=${stage7.errorCode ?? "unknown"}` : `kategori=${analysis?.kategori}, llmScore=${analysis?.risk_score}`
      );
    } else {
      const reason = "bypassed_" + route.path + "_0_tokens";
      mark("stage06_geminiReason", "Gemini Grounding", "bypassed", 0, reason);
      mark("stage07_structuredOutput", "Structured JSON", "bypassed", 0, reason);
    }

    // Stage 8: Post-processing guardrail + grounding provenance + PII leak sweep
    const t8 = perf();
    const verdict = await runStage08Guardrail({
      ruleScore,
      route,
      analysis,
      thresholds,
      geminiDegraded,
      ...(geminiErrorCode ? { geminiErrorCode } : {}),
      tokenUsage: totalUsage,
      stageTimingsMs,
      mockMode: deps.gemini.isMockMode,
      shortlinkResolver: deps.shortlinkResolver,
      verifyGroundingRedirects: Boolean(options?.verifyGroundingRedirects)
    });
    mark(
      "stage08_guardrail",
      "Guardrail & Provenance",
      "executed",
      perf() - t8,
      `final=${verdict.finalScore} (max(${verdict.ruleFloor},${verdict.llmScore ?? "-"})), links=${verdict.verifiedLinks.length}`
    );

    // Stage 9: WhatsApp-native reply formatting
    const t9 = perf();
    const whatsappReply = route.path === "need_context" ? formatNeedContextReply() : formatWhatsAppReply(verdict);
    mark("stage09_formatter", "WA Formatter", "executed", perf() - t9, `chars=${whatsappReply.length}`);

    deps.logger.info("pipeline_completed", {
      requestId: msg.requestId,
      route: route.path,
      status: verdict.status,
      ruleFloor: verdict.ruleFloor,
      finalScore: verdict.finalScore,
      tokenTotal: verdict.tokenUsage.totalTokens,
      degraded: verdict.degradedNotice !== null,
      durationMs: Math.round((perf() - startTotal) * 100) / 100
    });

    return {
      requestId: msg.requestId,
      ingress,
      normalized,
      fileResult,
      urlResult,
      ruleScore,
      route,
      verdict,
      whatsappReply,
      trace,
      totalDurationMs: Math.round((perf() - startTotal) * 100) / 100
    };
  } catch (err) {
    // Release dedup lock on unexpected fatal error before replying so GOWA retries can recover.
    ingress.releaseDedup?.();
    deps.logger.error("pipeline_fatal_error", {
      requestId: msg.requestId,
      errorCode: err instanceof Error ? err.name : "UNKNOWN_ERROR"
    });
    throw err;
  }
}
