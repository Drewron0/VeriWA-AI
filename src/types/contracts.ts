export type ChatType = "dm" | "group";

export type MessageContentType =
  | "text"
  | "image"
  | "audio"
  | "file"
  | "sticker"
  | "contact"
  | "location"
  | "reaction"
  | "revoked"
  | "unsupported";

export interface IncomingMedia {
  bufferRef?: Buffer;
  mimeDeclared?: string;
  filename?: string;
  byteLength?: number;
  downloadUrl?: string;
}

export interface NormalizedIncomingMessage {
  requestId: string;
  messageId: string;
  senderKey: string;
  chatType: ChatType;
  isFromMe: boolean;
  isForwarded?: boolean;
  isMentioningBot?: boolean;
  contentType: MessageContentType;
  rawText: string;
  quotedText: string | null;
  media: IncomingMedia | null;
  receivedAtMs: number;
  // Transport-only metadata (kept outside logs/LLM/persistence).
  replyToJid?: string;
  deviceId?: string;
}

export interface NormalizationAnomalies {
  zeroWidthCount: number;
  bidiOverrideCount: number;
  bidiRloDetected: boolean;
  mixedScriptTokens: string[];
  confusableHits: number;
  unicodeTagCount: number;
  wasTruncated: boolean;
}

export interface NormalizationResult {
  rawMaskedForDisplay: string;
  nfkcText: string;
  skeletonText: string;
  filenameNormalized: string | null;
  filenameBidiRlo: boolean;
  detectedAnomalies: NormalizationAnomalies;
}

export interface TechnicalFlag {
  code: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  weight: number;
  hardBlock: boolean;
  evidence: string;
  degraded?: boolean;
}

export type SafeBrowsingThreatType =
  | "MALWARE"
  | "SOCIAL_ENGINEERING"
  | "UNWANTED_SOFTWARE"
  | "POTENTIALLY_HARMFUL_APPLICATION";

export interface ResolvedUrlInfo {
  originalUrl: string;
  finalUrl: string;
  hops: string[];
  resolvedStatus:
    | "not_shortlink"
    | "ok"
    | "timeout"
    | "ssrf_blocked"
    | "loop_detected"
    | "too_many_hops"
    | "dns_error"
    | "http_error"
    | "dangerous_scheme";
  downgradedToHttp: boolean;
  safeBrowsingThreat?: SafeBrowsingThreatType | null;
}

export interface FileInspectionResult {
  detectedMime: string | null;
  detectedExt: string | null;
  isArchive: boolean;
  isApkLike: boolean;
  isOoxmlOffice: boolean;
  hasMacros: boolean;
  isEncryptedArchive: boolean;
  entryCount: number;
  totalUncompressedBytes: number;
  sha256?: string;
  flags: TechnicalFlag[];
}

export interface UrlAndRegexResult {
  maskedTextForLlm: string;
  extractedUrls: string[];
  resolvedUrls: ResolvedUrlInfo[];
  domainSummary: string[];
  flags: TechnicalFlag[];
  degradedDependencies: string[];
  piiMaskCount: number;
}

export interface RuleScoreResult {
  technicalFlags: TechnicalFlag[];
  ruleFloor: number;
  hasHardBlockTrigger: boolean;
  degradedDependencies: string[];
}

export type RoutePath = "rule_warning" | "hard_block" | "need_context" | "ai_analysis";

export interface RouteDecision {
  path: RoutePath;
  reasonCode: string;
}

export type ThreatCategory =
  | "penipuan_klasik"
  | "phishing"
  | "malware"
  | "hoaks_publik"
  | "manipulasi_multimodal"
  | "prompt_injection"
  | "pengumuman_lokal"
  | "aman";

export type VerdictStatus = "Berbahaya" | "Mencurigakan" | "Tidak ditemukan indikasi";

export interface GroundingChunkRef {
  originalUri: string;
  title: string;
  domainHint?: string;
  resolvedUri?: string;
  validationStatus: "vertex_redirect" | "resolved_verified" | "rejected_unsafe";
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface GeminiReasoningDraft {
  rawAnalysisText: string;
  groundingChunks: GroundingChunkRef[];
  tokenUsage: TokenUsage;
  mockMode: boolean;
  safetyBlocked?: boolean;
  searchUnavailable?: boolean;
  directJson?: boolean;
  degraded?: boolean;
  errorCode?: string;
}

export interface GeminiStructuredOutput {
  kategori: ThreatCategory;
  risk_score: number;
  alasan: string[];
  confidence: number;
  klaim_utama: string[];
  is_local_unindexed: boolean;
}

export interface GeminiAnalysisResult extends GeminiStructuredOutput {
  groundingChunks: GroundingChunkRef[];
  tokenUsage: TokenUsage;
  mockMode: boolean;
}

export interface FinalVerdict {
  status: VerdictStatus;
  kategori: ThreatCategory;
  finalScore: number;
  ruleFloor: number;
  llmScore: number | null;
  confidence: number | null;
  isLocalUnindexed: boolean;
  routeTaken: RoutePath;
  reasons: string[];
  verifiedLinks: GroundingChunkRef[];
  actionAdvice: string;
  degradedNotice: string | null;
  stageTimingsMs: Record<string, number>;
  tokenUsage: TokenUsage;
  mockMode: boolean;
}

export interface StageTraceEntry {
  stage: string;
  label: string;
  status: "executed" | "bypassed" | "degraded" | "blocked";
  durationMs: number;
  detail: string;
}

export interface IngressResult {
  action: "process" | "ignored_self_echo" | "ignored_non_actionable" | "ignored_group_noise" | "duplicate_ignored" | "rate_limited";
  sendCooldownNotice?: boolean;
  retryAfterMs?: number;
  releaseDedup?: () => void;
}

export interface PipelineRunResult {
  requestId: string;
  ingress: IngressResult;
  normalized: NormalizationResult | null;
  fileResult: FileInspectionResult | null;
  urlResult: UrlAndRegexResult | null;
  ruleScore: RuleScoreResult | null;
  route: RouteDecision | null;
  verdict: FinalVerdict | null;
  whatsappReply: string;
  trace: StageTraceEntry[];
  totalDurationMs: number;
}

export interface SafeBrowsingResult {
  matches: Map<string, SafeBrowsingThreatType>;
  degraded: boolean;
  circuitOpen: boolean;
}

export interface ShortlinkResolveResult {
  finalUrl: string;
  hops: string[];
  resolvedStatus: ResolvedUrlInfo["resolvedStatus"];
  downgradedToHttp: boolean;
  errorCode?: string;
}

export interface LoggerLike {
  debug(event: string, meta?: Record<string, unknown>): void;
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export interface SafeBrowsingAdapter {
  checkUrls(urls: readonly string[], signal?: AbortSignal): Promise<SafeBrowsingResult>;
  getCircuitState(): "closed" | "open" | "half_open";
}

export interface ShortlinkResolverAdapter {
  resolve(url: string, options?: { maxHops?: number; timeoutMs?: number; signal?: AbortSignal }): Promise<ShortlinkResolveResult>;
}

export interface GeminiReasonInput {
  requestId: string;
  maskedText: string;
  quotedMaskedText: string | null;
  domainSummary: string[];
  technicalFlags: TechnicalFlag[];
  degradedDependencies: string[];
  media: IncomingMedia | null;
  contentType: MessageContentType;
  signal?: AbortSignal;
}

export interface GeminiStructuredInput {
  requestId: string;
  rawAnalysisText: string;
  technicalFlags: TechnicalFlag[];
  signal?: AbortSignal;
}

export interface GeminiAdapter {
  readonly roleAware?: boolean;
  readonly actionCheck?: boolean;
  readonly isMockMode: boolean;
  readonly adaptive?: boolean;
  reasonWithGrounding(input: GeminiReasonInput): Promise<GeminiReasoningDraft>;
  extractStructuredJson(input: GeminiStructuredInput): Promise<{ rawText: string; tokenUsage: TokenUsage; mockMode: boolean; degraded?: boolean; errorCode?: string }>;
  naiveAnalyze?(rawMessage: string, media?: IncomingMedia | null): Promise<{ rawText: string; tokenUsage: TokenUsage; mockMode: boolean; degraded?: boolean; errorCode?: string }>;
}

export interface GowaSendMeta {
  replyMessageId?: string;
  deviceId?: string;
}

export interface GowaAdapter {
  sendMessage(toJid: string, text: string, meta?: GowaSendMeta): Promise<{ ok: boolean; status?: number; errorCode?: string }>;
  downloadMedia(downloadUrl: string, maxBytes: number, deviceId?: string): Promise<Buffer>;
}

export interface PipelineDependencies {
  config: import("../config/env.js").AppConfig;
  thresholds?: import("../config/thresholds.js").ClassificationThresholds;
  dedupStore: import("../utils/ttlStore.js").KeyValueTtlStore<string>;
  rateLimitStore: import("../utils/ttlStore.js").KeyValueTtlStore<number>;
  cooldownNoticeStore: import("../utils/ttlStore.js").KeyValueTtlStore<boolean>;
  safeBrowsing: SafeBrowsingAdapter;
  shortlinkResolver: ShortlinkResolverAdapter;
  rdapCheck?: (hostname: string) => Promise<import("../utils/rdapCheck.js").RdapDomainAgeResult>;
  gemini: GeminiAdapter;
  logger: LoggerLike;
  clock?: () => number;
  nowPerf?: () => number;
}

export interface EvalSample {
  id: string;
  category:
    | "penipuan_phishing"
    | "file_berbahaya"
    | "hoaks_publik"
    | "multimodal"
    | "prompt_injection_unicode"
    | "pengumuman_lokal"
    | "normal_aman";
  templateGroupId: string;
  groundTruthBinary: "threat" | "non_threat";
  groundTruthLabel: VerdictStatus;
  hasDeterministicTrigger: boolean;
  expectsHardBlock: boolean;
  expectsGuardrailPreservation: boolean;
  isPromptInjection: boolean;
  isLocalUnindexed: boolean;
  inputPayload: {
    contentType: MessageContentType;
    text: string;
    quotedText?: string | null;
    filename?: string;
    mimeDeclared?: string;
    syntheticFixture?:
      | "benign_apk_zip"
      | "benign_jar_zip"
      | "benign_docx"
      | "benign_xlsx"
      | "benign_macro_docx"
      | "benign_encrypted_zip"
      | "benign_nested_apk_zip"
      | "benign_photo_zip"
      | "benign_pe_header"
      | "benign_elf_header"
      | "benign_lnk_header"
      | "benign_polyglot_jpg_apk"
      | "benign_poster_image"
      | "benign_voice_note";
  };
  notes: string;
}
