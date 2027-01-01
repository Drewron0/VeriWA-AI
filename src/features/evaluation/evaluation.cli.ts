import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { GeminiAiClient } from "../ai-verification/gemini.client.js";
import { TavilySearchClient } from "../ai-verification/tavily.client.js";
import { loadEvalDataset, renderMarkdownReport, runEvaluation } from "./evaluation.service.js";

function readArg(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const valPath = path.resolve(readArg(args, "--val") ?? "data/eval/samples_val.json");
  const testPath = path.resolve(readArg(args, "--test") ?? "data/eval/samples_test.json");
  const outDir = path.resolve(readArg(args, "--out-dir") ?? "data/eval");
  const checkpointPath = path.resolve(
    readArg(args, "--checkpoint") ?? path.join(outDir, "eval_checkpoint.jsonl")
  );
  const resume = args.includes("--resume");
  const delayRaw = readArg(args, "--delay-ms");
  const limitRaw = readArg(args, "--limit");
  const delayMs = delayRaw ? Number(delayRaw) : undefined;
  const limit = limitRaw ? Number(limitRaw) : undefined;

  if ((process.env.GEMINI_API_KEY ?? "").trim().length === 0) {
    console.error("Missing GEMINI_API_KEY. Real evaluation requires a live Gemini API key.");
    process.exitCode = 1;
    return;
  }

  if ((process.env.TAVILY_API_KEY ?? "").trim().length === 0) {
    console.error("Missing TAVILY_API_KEY. Real evaluation requires a live Tavily API key.");
    process.exitCode = 1;
    return;
  }

  const valDataset = loadEvalDataset(valPath);
  const testDataset = loadEvalDataset(testPath);
  if (valDataset.samples.length === 0 || testDataset.samples.length === 0) {
    console.error(
      [
        "Evaluation datasets are empty.",
        `Add real labeled WhatsApp samples matching data/eval/dataset_schema.json into:`,
        `- ${valPath} (currently ${valDataset.samples.length} samples)`,
        `- ${testPath} (currently ${testDataset.samples.length} samples)`
      ].join("\n")
    );
    process.exitCode = 1;
    return;
  }

  const report = await runEvaluation({
    valDatasetPath: valPath,
    testDatasetPath: testPath,
    aiClient: new GeminiAiClient(),
    searchClient: new TavilySearchClient(),
    delayMs: Number.isFinite(delayMs) ? delayMs : undefined,
    limit: Number.isFinite(limit) ? limit : undefined,
    checkpointPath,
    resume
  });

  fs.mkdirSync(outDir, { recursive: true });
  const jsonOut = path.join(outDir, "eval_report.json");
  const mdOut = path.join(outDir, "eval_report.md");
  const markdown = renderMarkdownReport(report);

  fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(mdOut, markdown, "utf8");

  console.log(markdown);
  console.log(`Saved JSON report to ${jsonOut}`);
  console.log(`Saved Markdown report to ${mdOut}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
