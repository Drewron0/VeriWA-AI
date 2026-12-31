import type {
  AiCategory,
  AiConfidence,
  VerifiedSource
} from "../ai-verification/aiVerification.types.js";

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
}

export type ReplyMessage = string;