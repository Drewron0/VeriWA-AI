import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface BrandEntry {
  name: string;
  token: string;
  domains: string[];
  minFuzzyLen: number;
}

export interface BrandAllowlistFile {
  version: string;
  brands: BrandEntry[];
}

export interface ShortlinkDomainsFile {
  version: string;
  domains: string[];
}

export interface ConfusablesFile {
  version: string;
  provenance: string;
  mappings: Record<string, string>;
}

export interface MockGroundingFixture {
  id: string;
  keywords: string[];
  kategori:
    | "penipuan_klasik"
    | "phishing"
    | "malware"
    | "hoaks_publik"
    | "manipulasi_multimodal"
    | "prompt_injection"
    | "pengumuman_lokal"
    | "aman";
  risk_score: number;
  confidence: number;
  is_local_unindexed: boolean;
  klaim_utama: string[];
  alasan: string[];
  groundingChunks: Array<{ uri: string; title: string }>;
}

export interface MockGroundingFixturesFile {
  version: string;
  note: string;
  fixtures: MockGroundingFixture[];
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(currentDir, "..", "..");
export const DATA_DIR = path.join(REPO_ROOT, "data");

function readJsonFile<T>(filename: string): T {
  const fullPath = path.join(DATA_DIR, filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

export interface LoadedCatalogs {
  brands: BrandEntry[];
  legitDomains: Set<string>;
  shortlinkDomains: Set<string>;
  confusablesMap: Map<string, string>;
  mockFixtures: MockGroundingFixture[];
}

let cachedCatalogs: LoadedCatalogs | null = null;

export function getCatalogs(): LoadedCatalogs {
  if (cachedCatalogs) return cachedCatalogs;

  const brandFile = readJsonFile<BrandAllowlistFile>("brand_allowlist.json");
  const shortlinkFile = readJsonFile<ShortlinkDomainsFile>("shortlink_domains.json");
  const confusablesFile = readJsonFile<ConfusablesFile>("confusables_subset.json");
  const fixturesPath = path.join(DATA_DIR, "mock_grounding_fixtures.json");
  const fixturesFile = fs.existsSync(fixturesPath)
    ? (JSON.parse(fs.readFileSync(fixturesPath, "utf8")) as MockGroundingFixturesFile)
    : { version: "none", note: "Fixtures omitted in production runtime", fixtures: [] };

  const legitDomains = new Set<string>();
  for (const brand of brandFile.brands) {
    for (const domain of brand.domains) {
      legitDomains.add(domain.toLowerCase());
    }
  }

  const shortlinkDomains = new Set<string>(shortlinkFile.domains.map((d) => d.toLowerCase()));
  const confusablesMap = new Map<string, string>(Object.entries(confusablesFile.mappings));

  cachedCatalogs = {
    brands: brandFile.brands,
    legitDomains,
    shortlinkDomains,
    confusablesMap,
    mockFixtures: fixturesFile.fixtures
  };
  return cachedCatalogs;
}
