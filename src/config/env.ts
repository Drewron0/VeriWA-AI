import { z } from "zod";

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === "boolean") return val;
    return ["true", "1", "yes", "on"].includes(val.trim().toLowerCase());
  });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_MODE: z.enum(["live", "demo_offline"]).default("demo_offline"),

  GOWA_BASE_URL: z.string().url().default("http://127.0.0.1:3001"),
  GOWA_WEBHOOK_SECRET: z.string().default(""),
  GOWA_BASIC_USER: z.string().default(""),
  GOWA_BASIC_PASS: z.string().default(""),
  GOWA_DEVICE_ID: z.string().default(""),
  IGNORE_GROUP_UNLESS_MENTIONED: booleanString.default(true),
  BOT_MENTION_KEYWORDS: z.string().default("@veriwa,veriwa"),

  LOCAL_SPEECH: booleanString.default(false),
  LOCAL_ROUTING: booleanString.default(false),
  FAST_ROUTING: booleanString.default(false),
  EVIDENCE_ROUTING: booleanString.default(false),
  VERIFIED_ROUTING: booleanString.default(false),
  OPTIMIZED_ROUTING: booleanString.default(false),
  ROLE_FIRST_VOICE: booleanString.default(false),
  ENABLE_RDAP_CHECK: booleanString.default(false),
  GEMINI_THINKING_BUDGET: z.preprocess(
    (v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : v),
    z.coerce.number().int().min(0).max(24576).optional()
  ),
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(200).max(30000).default(8000),

  GOOGLE_SAFE_BROWSING_API_KEY: z.string().default(""),
  SAFE_BROWSING_TIMEOUT_MS: z.coerce.number().int().min(200).max(15000).default(2500),

  SHORTLINK_TIMEOUT_MS: z.coerce.number().int().min(200).max(10000).default(3000),
  SHORTLINK_MAX_HOPS: z.coerce.number().int().min(1).max(10).default(5),

  MAX_FILE_BYTES: z.coerce.number().int().min(1024).max(25 * 1024 * 1024).default(15 * 1024 * 1024),
  MAX_JSON_BODY_BYTES: z.coerce.number().int().min(1024).max(5 * 1024 * 1024).default(1024 * 1024),
  MAX_TEXT_CHARS: z.coerce.number().int().min(100).max(50000).default(12000),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).max(500).default(10),
  DEDUP_TTL_MS: z.coerce.number().int().min(1000).max(3600000).default(300000),
  DEDUP_MAX_ENTRIES: z.coerce.number().int().min(10).max(100000).default(5000),

  SENDER_HASH_PEPPER: z.string().default("veriwa-local-dev-pepper-change-in-production"),
  ALLOW_INSECURE_LOCAL_DEMO: booleanString.default(false)
});

export interface AppConfig {
  readonly port: number;
  readonly nodeEnv: "development" | "test" | "production";
  readonly appMode: "live" | "demo_offline";
  readonly gowaBaseUrl: string;
  readonly gowaWebhookSecret: string;
  readonly gowaBasicUser: string;
  readonly gowaBasicPass: string;
  readonly gowaDeviceId: string;
  readonly ignoreGroupUnlessMentioned: boolean;
  readonly botMentionKeywords: readonly string[];
  readonly localSpeech: boolean;
  readonly localRouting: boolean;
  readonly fastRouting: boolean;
  readonly evidenceRouting: boolean;
  readonly verifiedRouting: boolean;
  readonly optimizedRouting: boolean;
  readonly roleFirstVoice: boolean;
  readonly enableRdapCheck: boolean;
  readonly geminiThinkingBudget?: number;
  readonly geminiApiKey: string;
  readonly geminiModel: string;
  readonly geminiTimeoutMs: number;
  readonly safeBrowsingApiKey: string;
  readonly safeBrowsingTimeoutMs: number;
  readonly shortlinkTimeoutMs: number;
  readonly shortlinkMaxHops: number;
  readonly maxFileBytes: number;
  readonly maxJsonBodyBytes: number;
  readonly maxTextChars: number;
  readonly rateLimitWindowMs: number;
  readonly rateLimitMaxRequests: number;
  readonly dedupTtlMs: number;
  readonly dedupMaxEntries: number;
  readonly senderHashPepper: string;
  readonly allowInsecureLocalDemo: boolean;
}

export function loadConfig(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const data = parsed.data;

  if (data.NODE_ENV === "production" && data.GOWA_WEBHOOK_SECRET.trim().length < 16) {
    throw new Error("Invalid environment configuration: GOWA_WEBHOOK_SECRET must be >= 16 chars in production");
  }
  if (data.APP_MODE === "live" && data.GEMINI_API_KEY.trim().length === 0) {
    throw new Error("Invalid environment configuration: GEMINI_API_KEY is required when APP_MODE=live");
  }
  if (data.NODE_ENV === "production" && data.ALLOW_INSECURE_LOCAL_DEMO) {
    throw new Error("Invalid environment configuration: ALLOW_INSECURE_LOCAL_DEMO cannot be true in production");
  }
  if (
    data.NODE_ENV === "production" &&
    (data.SENDER_HASH_PEPPER.trim().length < 16 ||
      data.SENDER_HASH_PEPPER === "veriwa-local-dev-pepper-change-in-production")
  ) {
    throw new Error("Invalid environment configuration: SENDER_HASH_PEPPER must be a custom secret >= 16 chars in production");
  }

  const keywords = data.BOT_MENTION_KEYWORDS.split(",")
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length > 0);

  return Object.freeze({
    port: data.PORT,
    nodeEnv: data.NODE_ENV,
    appMode: data.APP_MODE,
    gowaBaseUrl: data.GOWA_BASE_URL.replace(/\/+$/, ""),
    gowaWebhookSecret: data.GOWA_WEBHOOK_SECRET,
    gowaBasicUser: data.GOWA_BASIC_USER,
    gowaBasicPass: data.GOWA_BASIC_PASS,
    gowaDeviceId: data.GOWA_DEVICE_ID,
    ignoreGroupUnlessMentioned: data.IGNORE_GROUP_UNLESS_MENTIONED,
    botMentionKeywords: Object.freeze(keywords.length > 0 ? keywords : ["@veriwa", "veriwa"]),
    localSpeech: data.LOCAL_SPEECH,
    localRouting: data.LOCAL_ROUTING,
    fastRouting: data.FAST_ROUTING,
    evidenceRouting: data.EVIDENCE_ROUTING,
    verifiedRouting: data.VERIFIED_ROUTING,
    optimizedRouting: data.OPTIMIZED_ROUTING,
    roleFirstVoice: data.ROLE_FIRST_VOICE,
    enableRdapCheck: data.ENABLE_RDAP_CHECK,
    ...(data.GEMINI_THINKING_BUDGET !== undefined ? { geminiThinkingBudget: data.GEMINI_THINKING_BUDGET } : {}),
    geminiApiKey: data.GEMINI_API_KEY.trim(),
    geminiModel: data.GEMINI_MODEL.trim(),
    geminiTimeoutMs: data.GEMINI_TIMEOUT_MS,
    safeBrowsingApiKey: data.GOOGLE_SAFE_BROWSING_API_KEY.trim(),
    safeBrowsingTimeoutMs: data.SAFE_BROWSING_TIMEOUT_MS,
    shortlinkTimeoutMs: data.SHORTLINK_TIMEOUT_MS,
    shortlinkMaxHops: data.SHORTLINK_MAX_HOPS,
    maxFileBytes: data.MAX_FILE_BYTES,
    maxJsonBodyBytes: data.MAX_JSON_BODY_BYTES,
    maxTextChars: data.MAX_TEXT_CHARS,
    rateLimitWindowMs: data.RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: data.RATE_LIMIT_MAX_REQUESTS,
    dedupTtlMs: data.DEDUP_TTL_MS,
    dedupMaxEntries: data.DEDUP_MAX_ENTRIES,
    senderHashPepper: data.SENDER_HASH_PEPPER,
    allowInsecureLocalDemo: data.NODE_ENV === "production" ? false : data.ALLOW_INSECURE_LOCAL_DEMO
  });
}
