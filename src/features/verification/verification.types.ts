import type {
  AiCategory,
  AiConfidence,
  TokenUsage,
  VerifiedSource
} from "../ai-verification/aiVerification.types.js";
import type {
  RouteDecision,
  StreamedAttachment,
  TechnicalFlag
} from "../preprocess/preprocess.types.js";

export type VerificationStatus = "Berbahaya" | "Mencurigakan" | "Tidak ditemukan indikasi";

export interface FinalVerdict {
  status: VerificationStatus;
  kategori: AiCategory;
  finalScore: number; // 0-100 = Math.max(ruleFloor, llmScore)
  llmScore: number; // 0-100 raw AI score
  ruleFloor: number; // 0 | 50 | 85 deterministic floor
  floorApplied: boolean;
  confidence: AiConfidence;
  alasan: string;
  saranTindakan: string;
  verifiedSources: VerifiedSource[];
  tokenUsage: TokenUsage;
}

export type ReplyMessage = string & {};

export interface VerificationInput {
  readonly text: string;
  readonly hasAttachment: boolean;
  readonly attachment?: StreamedAttachment | undefined;
  readonly attachmentFilename?: string | undefined;
}

export interface VerificationState {
  readonly rawText: string;
  readonly hasAttachment: boolean;
  readonly attachment?: StreamedAttachment | undefined;
  readonly attachmentFilename?: string | undefined;

  sanitizedText: string;
  resolvedUrls: string[];
  technicalFlags: TechnicalFlag[];
  evidence: string[];

  ruleFloor: number;
  hardBlock: boolean;
  route: RouteDecision;

  llmScore: number;
  score: number;
  floorApplied: boolean;

  status: VerificationStatus;
  kategori: AiCategory;
  confidence: AiConfidence;
  alasan: string;
  saranTindakan: string;
  verifiedSources: VerifiedSource[];

  tokenUsage: TokenUsage;
  degradedError?: string | undefined;
}
