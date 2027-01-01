import type {
  AiCategory,
  AiConfidence,
  AiVerificationOutput,
  TokenUsage,
  VerifiedSource
} from "../ai-verification/aiVerification.types.js";
import type {
  PreProcessOutput,
  RouteDecision,
  StreamedAttachment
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

export interface VerificationContext {
  readonly input: VerificationInput;
  preProcess?: PreProcessOutput | undefined;
  route?: RouteDecision | undefined;
  aiVerdict?: AiVerificationOutput | undefined;
  finalVerdict?: FinalVerdict | undefined;
  tokenUsage: TokenUsage;
  replyMessage?: ReplyMessage | undefined;
  halted?: boolean | undefined;
  degradedError?: string | undefined;
}

export type VerificationStage = (
  ctx: VerificationContext
) => Promise<VerificationContext> | VerificationContext;
