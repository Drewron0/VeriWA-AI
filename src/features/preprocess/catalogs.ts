import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface BrandAllowlistEntry {
  readonly name: string;
  readonly token: string;
  readonly domains: readonly string[];
  readonly minFuzzyLen: number;
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(THIS_DIR, "../../../data");

function loadJsonFile<T>(filename: string): T {
  const fullPath = path.join(DATA_DIR, filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

const rawBrands = loadJsonFile<{ brands: BrandAllowlistEntry[] }>("brand_allowlist.json");
const rawShortlinks = loadJsonFile<{ domains: string[] }>("shortlink_domains.json");
const rawConfusables = loadJsonFile<{ mappings: Record<string, string> }>("confusables_subset.json");

export const BRAND_ALLOWLIST: readonly BrandAllowlistEntry[] = Object.freeze(rawBrands.brands);
export const SHORTLINK_DOMAINS: ReadonlySet<string> = new Set(
  rawShortlinks.domains.map((d) => d.trim().toLowerCase())
);
export const CONFUSABLES_MAP: Readonly<Record<string, string>> = Object.freeze(
  rawConfusables.mappings
);
