import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DATA_DIR } from "../data/catalogs.js";

// A failed run must never advance to the next comparison or overwrite a report.
function execute(script: string, args: string[]) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "src/evaluation/" + script + ".ts", ...args], {
    stdio: "inherit", env: { ...process.env, APP_MODE: "live", GEMINI_TIMEOUT_MS: "30000" }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const dir = path.join(DATA_DIR, "eval");
for (const name of ["efficiency", "optimized"]) {
  const checkpoint = path.join(dir, "live_report." + name + ".jsonl");
  if (name === "efficiency" && !fs.existsSync(checkpoint)) {
    fs.copyFileSync(path.join(dir, "efficiency", "predictions.partial.jsonl"), checkpoint, fs.constants.COPYFILE_EXCL);
  }
  const flag = "--" + name;
  execute("holdout", fs.existsSync(checkpoint) ? [flag, "--resume"] : [flag]);
  execute("holdoutReport", [flag, "--from-run"]);
}
