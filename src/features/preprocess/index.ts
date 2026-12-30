import { inspectAttachment } from "./fileInspector.js";
import type { PreProcessDeps, PreProcessInput, PreProcessOutput } from "./preprocess.types.js";
import { maskPii } from "./regexAndPii.js";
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
  const normalizedText = normalizeText(input.text);
  const sanitizedText = maskPii(normalizedText);

  const [fileResult, urlResult] = await Promise.all([
    inspectAttachment(input.attachment, input.attachmentFilename, deps),
    inspectUrls(input.text, normalizedText, deps)
  ]);

  const scored = scoreRules([...fileResult.flags, ...urlResult.flags]);
  const evidence = Array.from(new Set([...fileResult.evidence, ...urlResult.evidence]));

  return {
    sanitizedText,
    hasAttachment: input.hasAttachment,
    resolvedUrls: urlResult.resolvedUrls,
    technicalFlags: scored.technicalFlags,
    evidence,
    ruleFloor: scored.ruleFloor,
    hardBlock: scored.hardBlock
  };
}
