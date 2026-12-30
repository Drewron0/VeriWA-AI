import type { LookupAddress } from "node:dns";

export type TechnicalFlag =
  | "text_obfuscated"
  | "malwarebazaar_match"
  | "double_extension_exec"
  | "magic_bytes_mismatch"
  | "plain_executable"
  | "safe_browsing_match"
  | "typosquat_domain"
  | "suspicious_tld"
  | "shortlink_resolved"
  | "otp_pin_mention";

export interface PreProcessOutput {
  sanitizedText: string;           // NFKC-normalized, invisible chars stripped, PII masked
  hasAttachment: boolean;          // So empty/short text with a file or media isn't misread
  resolvedUrls: string[];          // Final destination URLs after shortlink expansion
  technicalFlags: TechnicalFlag[]; // Deduplicated, type-safe flags
  evidence: string[];              // Short factual notes for triggered flags
  ruleFloor: number;               // 0 | 50 | 85
  hardBlock: boolean;
}

export type RouteDecision = "HARD_BLOCK" | "TOO_BRIEF" | "AI_ANALYSIS";

export interface StreamedAttachment {
  readonly filename?: string | undefined;
  readonly mimeDeclared?: string | undefined;
  readonly byteLength: number;
  readonly sha256: string;
  readonly headerBytes: Buffer;
  readonly zipBuffer?: Buffer | undefined;
}

export interface PreProcessInput {
  readonly text: string;
  readonly hasAttachment: boolean;
  readonly attachment?: StreamedAttachment | undefined;
  readonly attachmentFilename?: string | undefined;
}

export interface PreProcessDeps {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: ((hostname: string) => Promise<LookupAddress[]>) | undefined;
  readonly safeBrowsingApiKey?: string | undefined;
  readonly malwareBazaarAuthKey?: string | undefined;
}
