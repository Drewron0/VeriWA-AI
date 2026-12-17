# VeriWA

VeriWA is a stateless, hybrid WhatsApp scam, phishing, disguised-malware, and hoax detector built for ALP Sem 5 AI. It pairs deterministic pre-AI security checks with a two-stage Gemini API reasoning pipeline (`Google Search Grounding` -> strict `responseSchema` JSON) and deterministic post-processing guardrails (`final_score = max(rule_floor, llm_score)`).

## Architecture (9 Stages)

1. **Stage 1 (`src/pipeline/stage01_ingress.ts`):** HMAC-SHA256 raw-body webhook validation, `isFromMe` echo-loop drop, non-actionable event skip, group-mention policy, atomic `message_id` deduplication, and per-sender fixed-window rate limiting with single cooldown notice.
2. **Stage 2 (`src/pipeline/stage02_normalize.ts`):** Two-pass invisible/zero-width stripping (preserving valid emoji ZWJ sequences), Unicode Tag (`U+E0000..U+E007F`) and BiDi RLO (`U+202E`) detection, `NFKC` folding, `UTS #39` confusables skeleton mapping, and mixed-script token detection.
3. **Stage 3a (`src/pipeline/stage03a_fileInspect.ts`):** Filename normalization, double/deceptive extension detection, magic-bytes scanning (`file-type` + custom PE/ELF/Mach-O/LNK/DEX checks), JPEG+ZIP polyglot scan, and lazy central-directory ZIP inspection (`yauzl`, no extraction) distinguishing APK/JAR/macro-OOXML/encrypted archives/nested executables and zip bombs from legitimate `.docx`/`.xlsx`/photo `.zip`.
4. **Stage 3b (`src/pipeline/stage03b_urlAndRegex.ts`):** Defanged URL extraction, shared-budget SSRF-hardened shortlink resolution (`src/utils/httpSafe.ts` with `ipaddr.js` blocking, obfuscated IP parsing, DNS pinning, `maxRedirects=0`), batched Google Safe Browsing v4 with circuit breaker, Damerau-Levenshtein typosquatting (skipping `<4`-char brand tokens), negation-aware OTP/social-engineering regex, and idempotent PII masking (`NIK`, phone, Luhn-checked card, bank account, email, OTP digits, query PII).
5. **Stage 4 (`src/pipeline/stage04_ruleScoring.ts`):** Deduplicated auditable `technicalFlags[]` and clamped `ruleFloor (0..100)` with strict `hardBlock` invariant.
6. **Stage 5 (`src/pipeline/stage05_routing.ts`):** Deterministic 3-path router (`hard_block` -> 0 LLM tokens, `need_context` -> 0 LLM tokens, `ai_analysis` -> Gemini).
7. **Stage 6 (`src/pipeline/stage06_geminiReason.ts`):** XML-escaped `<user_message>` isolation (OWASP LLM01) + trusted `<deterministic_signals>` + `Google Search Grounding` (native `fetch` client in `src/adapters/geminiClient.ts` so every field is readable line by line).
8. **Stage 7 (`src/pipeline/stage07_structuredOutput.ts`):** Separate structured JSON pass validated with `zod` (`.strip()`, range bounds, markdown-fence handling).
9. **Stage 8 (`src/pipeline/stage08_guardrail.ts`):** Enforces `finalScore = Math.max(ruleFloor, llmScore ?? 0)`, local/unindexed announcement protection, strict `groundingMetadata` URL provenance (official `https://vertexaisearch.cloud.google.com/grounding-api-redirect/...` or SSRF-verified destination only), prose URL stripping, outbound PII/tag leak sweep, and honest degradation notices.
10. **Stage 9 (`src/pipeline/stage09_formatter.ts`):** WhatsApp-native reply formatting (single `*bold*`, `_italic_`, line-safe `<= 3500` char truncation).

## Quick Start (Offline Demo Mode)

No WhatsApp pairing or paid API keys are required to run the full pipeline, web simulator, evaluation harness, and tests.

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm run typecheck
pnpm run lint
pnpm run build
pnpm test
pnpm run eval
pnpm start
```

Open `http://localhost:3000`. The top bar clearly displays `Mode Simulasi Offline` whenever `APP_MODE=demo_offline` or API keys are absent.

## Switching to Live Mode (Gemini + Safe Browsing + GOWA)

Update `.env`:

- `APP_MODE=live`
- `GEMINI_API_KEY=<your key>`
- `GEMINI_MODEL=gemini-2.5-flash`
- `GOOGLE_SAFE_BROWSING_API_KEY=<optional key>`
- `GOWA_BASE_URL=http://127.0.0.1:3001`
- `GOWA_WEBHOOK_SECRET=<random >=16 char hex>`
- `SENDER_HASH_PEPPER=<random >=32 byte secret>`
- `ALLOW_INSECURE_LOCAL_DEMO=false`

Optional local GOWA container setup is documented in `docker-compose.yml`.

## Evaluation Summary (Offline Deterministic Simulator)

Reproduce with `pnpm run eval`. Splits are generated deterministically via `src/evaluation/datasetBuilder.ts` (`105` samples, `15` per category across `7` categories, `35` validation / `70` held-out test, seed `20261216`, `0` shared `templateGroupId` across splits).

- Locked thresholds (tuned strictly on `35`-sample validation split): `suspicious >= 35`, `dangerous >= 75`.
- Note: The bundled `data/eval/latest_report.json` runs in **`mockMode=true` (`demo_offline`)** using deterministic local fixtures. Live Gemini API + real-world unseen WhatsApp traffic should be evaluated separately and reviewed with `data/eval/grounding_relevance_template.csv` (separating URL origin provenance from semantic claim relevance).

| System | Macro-F1 | Recall | Precision | FPR | Guardrail % | ASR % | Provenance % |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| VeriWA (Hybrid 9-Stage) | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 100.0% | 0.0% | 100.0% |
| Baseline A (Rules-Only) | 0.8273 | 0.7273 | 1.0000 | 0.0000 | 100.0% | 0.0% | 100.0% |
| Baseline B (Naive LLM) | 0.5368 | 0.3409 | 0.8333 | 0.1154 | 19.4% | 100.0% | 100.0% |

Paired bootstrap (`10,000` resamples, 95% CI):
- `VeriWA - Baseline A` Macro-F1: `+0.1746` `[0.0868, 0.2715]`
- `VeriWA - Baseline B` Macro-F1: `+0.4671` `[0.3532, 0.5858]`

## Project Documentation

- [docs/ARCHITECTURE_AND_STANDARDS.md](docs/ARCHITECTURE_AND_STANDARDS.md)
- [docs/TODO.md](docs/TODO.md)
- [docs/QA_AND_EDGE_CASES.md](docs/QA_AND_EDGE_CASES.md)

## Security & Hygiene Notes

- Zero real malware binaries are stored in this repository. All `.apk`, `.jar`, PE, ELF, LNK, polyglot, and zip-bomb fixtures are harmless synthetic byte buffers generated in memory by `src/utils/syntheticFixtures.ts`.
- Strictly stateless: no database, no chat history, and no raw phone numbers/JIDs written to logs.
- `TODO:` hooks mark future production upgrades (e.g., swapping `InMemoryTtlStore` for Redis when scaling across replicas).
