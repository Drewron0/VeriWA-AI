import { inspectAttachment } from "./fileInspector.js";
import type { PreProcessDeps, PreProcessInput, PreProcessOutput } from "./preprocess.types.js";
import { analyzeRegexAndMaskPii } from "./regexAndPii.js";
import { scoreRules } from "./ruleScoring.js";
import { normalizeText } from "./textNormalizer.js";
import { inspectUrls } from "./urlInspector.js";

export { hashAndInspectStream } from "./fileInspector.js";
export { decideRoute } from "./router.js";
export type {
  PreProcessDeps,
  PreProcessInput,
  PreProcessOutput,
  RouteDecision,
  StreamedAttachment,
  TechnicalFlag
} from "./preprocess.types.js";

export async function runPreProcess(
  input: PreProcessInput,
  deps?: PreProcessDeps
): Promise<PreProcessOutput> {
  const normalized = normalizeText(input.text);
  const regexResult = analyzeRegexAndMaskPii(normalized.normalizedText, normalized.skeletonText);

  const [fileResult, urlResult] = await Promise.all([
    inspectAttachment(input.attachment, input.attachmentFilename, deps),
    inspectUrls(input.text, normalized.normalizedText, deps)
  ]);

  const allFlags = [
    ...normalized.flags,
    ...fileResult.flags,
    ...urlResult.flags,
    ...regexResult.flags
  ];
  const scored = scoreRules(allFlags);
  const evidence = Array.from(
    new Set([
      ...normalized.evidence,
      ...fileResult.evidence,
      ...urlResult.evidence,
      ...regexResult.evidence
    ])
  );

  return {
    sanitizedText: regexResult.sanitizedText,
    hasAttachment: input.hasAttachment,
    resolvedUrls: urlResult.resolvedUrls,
    technicalFlags: scored.technicalFlags,
    evidence,
    ruleFloor: scored.ruleFloor,
    hardBlock: scored.hardBlock
  };
}
