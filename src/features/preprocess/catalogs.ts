import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHORTLINKS_PATH = path.resolve(THIS_DIR, "../../../data/shortlink_domains.json");

const rawShortlinks = JSON.parse(fs.readFileSync(SHORTLINKS_PATH, "utf8")) as {
  domains: string[];
};

export const SHORTLINK_DOMAINS: ReadonlySet<string> = new Set(
  rawShortlinks.domains.map((d) => d.trim().toLowerCase())
);
