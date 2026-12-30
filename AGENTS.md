# AGENTS.md

Operational guide for AI coding agents working in the **VeriWA** (`VeriWA-AI`) repository.

## 1. Project Overview and Prototype Boundaries

- **VeriWA** is a stateless, hybrid WhatsApp scam, phishing, disguised-malware, and hoax detector built for ALP Sem 5 AI.
- It connects self-hosted **GOWA** (`go-whatsapp-web-multidevice`, inbound webhook + outbound `POST /send/message`) to an **Express.js (TypeScript ESM)** backend with deterministic pre-processing/guardrails and a 2-stage **Gemini API** pipeline (`Google Search Grounding` -> strict `responseSchema` JSON).
- **Runtime and core stack:** Node.js `>=22.0.0`, `pnpm@10.15.0`, TypeScript `strict` (`"type": "module"`, `NodeNext`), Express 5, Zod, `file-type`, `ipaddr.js`, `yauzl`, Vitest, Supertest, and optional Docker Compose (`docker-compose.yml`).
- **Strictly stateless prototype:** zero database, zero chat history, zero disk persistence of user messages or media.
- **Do NOT introduce unnecessary infrastructure:** no Redis, Postgres, ORM, GraphQL, microservices, or React/Vite build toolchain for the demo web UI. Mark future production upgrades with `TODO: <clear action>` hooks only (for example, swapping `InMemoryTtlStore` for Redis when scaling replicas).

## 2. Source-of-Truth Documentation

Read these files before changing architecture, contracts, security rules, or evaluation logic:

- `docs/ARCHITECTURE_AND_STANDARDS.md` - canonical cross-stage data contracts, target directory layout, security invariants, and UI craft rules.
- `docs/TODO.md` - phased build checklist and acceptance criteria.
- `docs/QA_AND_EDGE_CASES.md` - exhaustive test suites and Critical/High/Medium severity matrix.
- `README.md`, `docker-compose.yml`, `.env.example` - runtime setup, offline demo vs live mode, and environment variables.

## 3. Architecture Map (9-Stage Pipeline and Modules)

The pipeline is wired by `src/pipeline/orchestrator.ts` (Stages 3a and 3b run in parallel via `Promise.allSettled`):

1. **Stage 1 (`src/pipeline/stage01_ingress.ts`):** raw-body HMAC-SHA256 webhook verification, `isFromMe` echo-loop drop, non-actionable event skip, group-mention policy, atomic `message_id` deduplication, and per-sender fixed-window rate limiting with a single cooldown notice per window.
2. **Stage 2 (`src/pipeline/stage02_normalize.ts`):** two-pass zero-width/invisible and Unicode Tag (`U+E0000..U+E007F`) stripping, BiDi RLO (`U+202E`) detection, `NFKC` folding, `UTS #39` confusables skeleton mapping, and mixed-script token detection.
3. **Stage 3a (`src/pipeline/stage03a_fileInspect.ts`):** filename normalization, double/deceptive extension checks, magic-bytes scanning (`file-type` + custom PE/ELF/Mach-O/LNK/DEX checks), JPEG+ZIP polyglot scan, and lazy `yauzl` central-directory ZIP inspection (no extraction) distinguishing APK/JAR/macro-OOXML/encrypted archives/nested executables/zip bombs from valid `.docx`/`.xlsx`/photo `.zip`.
4. **Stage 3b (`src/pipeline/stage03b_urlAndRegex.ts`):** defanged URL extraction, SSRF-hardened shortlink resolution (`src/utils/httpSafe.ts`), batched Google Safe Browsing v4 with circuit breaker, Damerau-Levenshtein typosquatting (skipping `<4`-char brand tokens), negation-aware OTP/social-engineering regex, and idempotent PII masking before LLM/logs.
5. **Stage 4 (`src/pipeline/stage04_ruleScoring.ts`):** deduplicated auditable `technicalFlags[]` and clamped `ruleFloor` (`0..100`) with strict `hardBlock` invariant.
6. **Stage 5 (`src/pipeline/stage05_routing.ts`):** deterministic 3-path router (`hard_block` -> 0 LLM tokens, `need_context` -> 0 LLM tokens, `ai_analysis` -> Gemini).
7. **Stage 6 (`src/pipeline/stage06_geminiReason.ts`):** XML-escaped `<user_message>` isolation + trusted `<deterministic_signals>` + `Google Search Grounding`.
8. **Stage 7 (`src/pipeline/stage07_structuredOutput.ts`):** separate `responseSchema` JSON pass strictly validated with `zod` (`.strip()`, range bounds, markdown-fence handling).
9. **Stage 8 (`src/pipeline/stage08_guardrail.ts`):** enforces `finalScore = Math.max(ruleFloor, llmScore ?? 0)`, local/unindexed announcement protection, strict `groundingMetadata` URL provenance, prose URL stripping, outbound PII/tag leak sweep, and honest degradation notices.
10. **Stage 9 (`src/pipeline/stage09_formatter.ts`):** WhatsApp-native reply formatting (single `*bold*`, `_italic_`, line-safe `<= 3500` char truncation).

Supporting directories and single-source files:

- `src/types/contracts.ts` - canonical TypeScript interfaces shared across all stages plus `PipelineDependencies`.
- `src/config/` - `env.ts` (typed `zod` startup validation), `thresholds.ts` (all scoring weights and locked thresholds), `runtimeDeps.ts`.
- `src/adapters/` - `gowaClient.ts`, `gowaWebhookParser.ts`, `safeBrowsingClient.ts`, `geminiClient.ts`.
- `src/server/` - `app.ts` factory, routes (`webhook.ts`, `demo.ts`, `health.ts`), middleware (`bodyLimits.ts`, `errorHandler.ts`).
- `src/evaluation/` - `baselines.ts`, `bootstrap.ts`, `datasetBuilder.ts`, `metrics.ts`, `runEval.ts`.
- `src/utils/` - `errors.ts`, `httpSafe.ts`, `logger.ts`, `syntheticFixtures.ts`, `ttlStore.ts`.
- `data/` - curated allowlists, shortlink domains, confusables subset, offline grounding fixtures, and eval reports.
- `web/` - vanilla HTML/CSS/JS interactive simulator console served statically by Express.
- `tests/` - `unit/`, `integration/`, and `adversarial/` Vitest suites.

## 4. Commands and Run Modes

Use `pnpm` (do not switch package managers):

```text
pnpm install --frozen-lockfile   # Install pinned dependencies
pnpm run typecheck               # Strict TypeScript check (no emit)
pnpm run lint                    # Unused locals/parameters check via tsc
pnpm run build                   # Compile TypeScript to dist/
pnpm test                        # Run Vitest suites once
pnpm run test:watch              # Run Vitest in watch mode
pnpm run eval                    # Run reproducible evaluation & bootstrap report
pnpm run dev                     # Watch-mode dev server (tsx watch src/index.ts)
pnpm start                       # Run compiled dist/index.js
```

Run modes:

- **Offline demo (`APP_MODE=demo_offline`):** default local mode requiring no WhatsApp pairing or paid API keys. Runs the full pipeline, web simulator, tests, and evaluation harness using deterministic local fixtures (`mockMode: true`).
- **Live mode (`APP_MODE=live`):** requires `GEMINI_API_KEY`, `GOWA_WEBHOOK_SECRET`, `SENDER_HASH_PEPPER`, and `ALLOW_INSECURE_LOCAL_DEMO=false` (with optional `GOOGLE_SAFE_BROWSING_API_KEY` and local GOWA via `docker-compose.yml`).

## 5. Non-Negotiable Security and Correctness Invariants

1. **Control-flow separation (OWASP LLM01):** `finalScore = Math.max(ruleFloor, llmScore ?? 0)` runs strictly in deterministic TypeScript. The LLM can never lower `ruleFloor`, clear `technicalFlags`, or trigger arbitrary outbound actions.
2. **XML delimiter escaping:** escape `&`, `<`, `>`, `"`, `'` and neutralize closing-tag breakouts before placing user/quoted/OCR/transcript text inside `<user_message>`. Never concatenate untrusted text into `systemInstruction`.
3. **SSRF hardening (OWASP A10):** use `maxRedirects: 0`, `http:`/`https:` only, reject embedded userinfo (`@`), resolve DNS with `all: true`, block private/loopback/link-local/CGNAT/metadata/multicast/reserved/IPv4-mapped-IPv6 addresses via `ipaddr.js`, pin the validated IP to prevent DNS rebinding, cap hops (`<= 5`), abort body downloads, and share one `3000ms` `AbortSignal` budget.
4. **Zip-bomb and malware hygiene:** never extract archive entries to disk or full RAM buffers; enforce entry count, uncompressed byte, and compression-ratio limits via `yauzl` lazy inspection. Never commit real malware binaries; use harmless in-memory synthetic byte buffers only.
5. **PII minimization and stateless logging:** mask NIK, Indonesian phone numbers, Luhn-valid cards, bank accounts, emails, and OTP/PIN digit values (preserving the `TEXT_OTP_SOLICITATION` flag), and HMAC-hash sender JIDs before Gemini calls and logging. Never log raw phone numbers, JIDs, message bodies, or secrets.
6. **Zero-trust grounding provenance:** strip every URL from LLM-generated `alasan` prose. Only emit URLs originating from `groundingMetadata.groundingChunks[].web.uri` matching strict `https://vertexaisearch.cloud.google.com/grounding-api-redirect/...` or an SSRF-verified destination.
7. **Linear complexity, bounded memory, and graceful degradation:** keep scanning `O(n)` with pre-compiled ReDoS-safe regexes and length caps. Every in-memory `Map` must enforce TTL expiry, `maxEntries` eviction, and `timer.unref()`. On external timeout or `5xx`, degrade gracefully with an honest notice rather than crashing or silently marking messages safe.
8. **Evaluation discipline:** tune thresholds strictly on the 30% validation split, lock them before running on the 70% held-out test split (`0` shared `templateGroupId`), never fabricate metrics, and clearly disclose `mockMode` when offline.

## 6. Coding, Modularity, and UI Standards

- **Oral-defense readability:** keep modules small, single-purpose, and readable line by line by all four team members (Aaron, Cello, Jermy, Felix). Prefer explicit functions over heavy abstractions.
- **No single-use local functions:** if a function is defined and called only once within the same file, do not create a function definition; write the logic inline instead. Exported functions that exist for separation of concerns across files (controllers, routes, middleware, services) are expected and allowed.
- **Dependency injection:** pass external services through `PipelineDependencies` so unit and adversarial tests run offline and deterministically without global monkey-patching.
- **Single sources of truth:** define shared types only in `src/types/contracts.ts` and scoring weights/thresholds only in `src/config/thresholds.ts`.
- **Keyboard ASCII copy:** use clean keyboard ASCII (`-`, `+`, `+/-`, `<=`, `>=`, `|`, `/`, `->`) in documentation and UI text. Avoid em-dashes, middots, and decorative emojis in formal copy.
- **Code comments:** write concise comments explaining *why* a security invariant or fallback exists.
- **`web/` console rules:** vanilla HTML/CSS/JS; gallery-neutral palette (`#F4F5F3` canvas, `#FFFFFF` surfaces with `1px solid #DDE3E0`, `#0B6B53` accent); max 3 focus blocks per tab (`Simulasi`, `Pipeline`, `Evaluasi`); `[hidden] { display: none !important; }`; `min-width: 0` on flex/grid children; verify at `1440x900` desktop and `390x844` mobile with zero horizontal overflow; keep the honest `Mode Simulasi Offline` badge visible when offline.

## 7. Git and Agent Working Rules

- **Commit format:** use Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `perf:`, `style:`, with optional scope `type(scope): short description`). Subject line must be lowercase, imperative mood, no trailing period, max 72 characters. *(This repository rule takes precedence over the plain-sentence commit bullet in `docs/ARCHITECTURE_AND_STANDARDS.md` Section 1.)*
- **No AI attribution:** never include `Co-authored-by` trailers or AI attribution lines in any commit message.
- **Branch naming:** use plain descriptive names (`main`, `webhook-ingress`, `guardrail-eval`).
- **Safe staging and working-tree respect:** stage explicit file paths only (`git add <file>`). Never run `git add -A` or `git add .` blindly. Never restore, overwrite, or commit changes to files that were intentionally deleted or untracked by the user unless explicitly instructed.
- **Secrets hygiene:** never commit `.env`, API keys, real phone numbers, or `gowa_data/` session directories.
