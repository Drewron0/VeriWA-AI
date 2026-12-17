# VeriWA Architecture, Modularity, Security, and UI Standards

This document is the engineering contract for **VeriWA** (`c:\Users\ASUS\Documents\College\Sem_5\AI\Veriwa`), matching the ALP Project Proposal tab `Proposal AI (Scam Detector)` (`t.94iw4mm5trp`) and its child flowchart `Pipeline Detector` (`t.n6y99yvkyex9`).

No application code is included in this documentation-first phase. Every module, interface, invariant, and design rule below must be followed when implementation begins.

---

## 1. Repository and Workflow Conventions

- **Target GitHub remote:** `https://github.com/Drewron0/VeriWA-AI`
- **Author identity:** `Drewron0` (`aaronhans0606@gmail.com`). No `Co-authored-by` trailers or AI attribution lines in any commit.
- **Branch naming:** Plain descriptive names (`main`, `webhook-ingress`, `guardrail-eval`). Do NOT use `feat/xx`, `fix/xx`, `chore/xx`, or `feat: xx`.
- **Commit messages:** Plain natural imperative sentences (example: `Add Unicode NFKC and UTS 39 confusables normalizer`). Do NOT use conventional-commit prefixes like `feat:` or `fix:`.
- **Code comments:** Concise comments explaining *why* a security invariant or fallback exists. Deferred production hooks may use `TODO: <clear action>`.
- **Documentation and UI text:** Use clean keyboard ASCII punctuation (`-`, `+`, `+/-`, `<=`, `>=`, `|`, `/`, `->`). Avoid em-dashes, middots, and decorative emojis in UI labels and formal copy.
- **Oral-defense readability:** Every module must stay small, single-purpose, and readable line by line by all four team members (Aaron, Cello, Jermy, Felix). Prefer explicit functions over clever metaprogramming or heavy frameworks.

---

## 2. Prototype Scope vs Future Production Evolution

Build clean **interfaces** so the prototype behaves like a well-engineered system without adding unnecessary infrastructure today.

| Concern | Prototype (Build Now) | Future Production (`TODO:` Hook Only) |
| :--- | :--- | :--- |
| WhatsApp gateway | Adapter interface supporting **GOWA** webhook/reply plus **local web demo simulator** (runs offline without pairing a phone) | High-availability multi-instance GOWA cluster or official WhatsApp Business Cloud API |
| Rate limit & dedup store | Ephemeral in-memory `Map` with TTL sweep and bounded max-entry eviction (`Store` interface) | Redis / Valkey shared store across backend replicas |
| Logging & observability | Structured JSON logger to stdout (redacting all PII, secrets, and message bodies) with request correlation ID | OpenTelemetry tracing, Prometheus metrics, centralized log sink |
| Configuration & secrets | Single typed `env.ts` validator (`zod`) loading `.env` (never committed); fail fast on missing critical vars | Secret manager (GCP Secret Manager / Vault) with key rotation |
| Persistence | **Strictly stateless**: zero database, zero chat history, zero disk storage of user message bodies or media | Optional opt-in anonymized aggregate counters only (never raw message bodies) |
| Background work | Direct `async` Express handler with strict per-step timeouts and bounded concurrency | Job queue (BullMQ / Cloud Tasks) only if sustained burst volume exceeds single-node capacity |
| Deployment | Local `pnpm run dev` / `pnpm start`, optional `docker-compose.yml` for GOWA + backend | Hardened container deployment behind TLS reverse proxy / WAF |

---

## 3. Target Modular Directory Layout

Target runtime verified on workspace: **Node.js v24.22.1**, **pnpm 10.15.0**, **Go 1.27.3** (for self-hosted GOWA if run locally), **Docker 29.9.2** (optional compose), **TypeScript** + **Express.js**.

```text
Veriwa/
  docs/
    ARCHITECTURE_AND_STANDARDS.md   # This document
    TODO.md                         # Detailed step-by-step build checklist
    QA_AND_EDGE_CASES.md            # Exhaustive QA and adversarial test checklist
  data/
    eval/
      dataset_schema.json           # Canonical schema for 70-105 annotated samples
      samples_val.json              # 30% stratified validation split (threshold tuning)
      samples_test.json             # 70% stratified locked test split (final metrics)
      brand_allowlist.json          # Legitimate Indonesian bank/gov/commerce domains
      shortlink_domains.json        # Known shortener hosts for resolver tracking
      confusables_subset.json       # UTS #39 confusable mappings (offline, reproducible)
      mock_grounding_fixtures.json  # Deterministic fixtures for offline demo/test mode
  src/
    config/
      env.ts                        # Typed environment parsing & startup validation
      thresholds.ts                 # Versioned scoring weights & val-locked thresholds
    types/
      contracts.ts                  # Canonical TypeScript interfaces across all 9 stages
    utils/
      logger.ts                     # PII-safe structured JSON logger (no raw bodies)
      errors.ts                     # Typed domain errors & error-code enum
      ttlStore.ts                   # Bounded in-memory TTL store interface + impl
      httpSafe.ts                   # SSRF-hardened HTTP helper + shared AbortSignal budget
    adapters/
      gowaClient.ts                 # Outbound GOWA reply sender + retry/backoff
      gowaWebhookParser.ts          # Strict inbound GOWA payload normalization
      safeBrowsingClient.ts         # Google Safe Browsing API client + circuit breaker
      geminiClient.ts               # 2-stage Gemini API client + mock/offline adapter
    pipeline/
      stage01_ingress.ts            # Secret check, echo-loop drop, rate limit, dedup
      stage02_normalize.ts          # NFKC, zero-width/BiDi strip, UTS #39 skeleton
      stage03a_fileInspect.ts       # Magic bytes, ZIP/OOXML vs APK, zip-bomb cap
      stage03b_urlAndRegex.ts       # URL extraction, SSRF shortlink resolve, GSB, typosquat, OTP/PIN, PII mask
      stage04_ruleScoring.ts        # Auditable technical_flags[] + rule_floor (0..100)
      stage05_routing.ts            # 3-path router: hard_block | need_context | ai_analysis
      stage06_geminiReason.ts       # XML-sandboxed prompt + Google Search Grounding
      stage07_structuredOutput.ts   # responseSchema JSON parsing + zod runtime validation
      stage08_guardrail.ts          # final = max(rule_floor, llm_score), URL provenance, PII leak check
      stage09_formatter.ts          # Concise WhatsApp reply formatting & length guard
      orchestrator.ts               # Wires stages 1-9 with per-stage timing & graceful degradation
    evaluation/
      baselines.ts                  # Baseline A (rules-only) & Baseline B (naive LLM wrapper)
      metrics.ts                    # Accuracy, Precision, Recall, Macro-F1, FPR, ASR, provenance
      bootstrap.ts                  # Seeded paired bootstrap (95% CI, 10,000 resamples)
      runEval.ts                    # CLI runner producing reproducible JSON/Markdown report
    server/
      app.ts                        # Express app factory (testable without opening a port)
      routes/
        webhook.ts                  # POST /webhook/gowa
        demo.ts                     # POST /api/analyze, GET /api/presets, GET /api/eval-report
        health.ts                   # GET /healthz, GET /readyz
      middleware/
        errorHandler.ts             # Central safe error responses (no stack traces to client)
        bodyLimits.ts               # Raw-body capture (HMAC) + strict JSON/file size caps
    index.ts                        # Process bootstrap + graceful SIGINT/SIGTERM shutdown
  web/
    index.html                      # Minimalist Taste-Skill/Awwwards simulator console
    styles.css                      # Gallery-neutral tokens, hairline dividers, 90/9/1 color
    app.js                          # Vanilla ES6 client wired to /api/* (zero build step)
    assets/                         # Cohesive editorial imagery & custom inline SVG icons
  tests/
    unit/                           # Pure deterministic tests per stage (fast, offline)
    integration/                    # Express webhook/API & mocked external client tests
    adversarial/                    # Prompt injection, RLO, zip-bomb, SSRF, bypass tests
  .env.example                      # Documented keys only (never real secrets)
  .gitignore
  package.json
  tsconfig.json
  README.md
```

---

## 4. Canonical Cross-Stage Data Contracts

Keep one single source of truth in `src/types/contracts.ts` so every stage has strict inputs, outputs, and zero hidden global state.

1. **`NormalizedIncomingMessage` (output of Stage 1 parser):**
   - `requestId: string` (UUID per request for trace logging)
   - `messageId: string` (from GOWA; used for dedup)
   - `senderKey: string` (HMAC-hashed sender ID so raw phone numbers never sit in logs or rate-limit keys)
   - `chatType: "dm" | "group"`
   - `isFromMe: boolean`
   - `contentType: "text" | "image" | "audio" | "file" | "sticker" | "contact" | "location" | "reaction" | "revoked" | "unsupported"`
   - `rawText: string` (may include caption or quoted text when present)
   - `quotedText: string | null`
   - `media: { bufferRef?: Buffer; mimeDeclared?: string; filename?: string; byteLength?: number; downloadUrl?: string } | null`
   - `receivedAtMs: number`

2. **`NormalizationResult` (output of Stage 2):**
   - `rawMaskedForDisplay: string` (safe excerpt after masking)
   - `nfkcText: string` (NFKC normalized, zero-width & BiDi controls removed)
   - `skeletonText: string` (UTS #39 confusables skeleton for matching)
   - `detectedAnomalies: { zeroWidthCount: number; bidiOverrideCount: number; mixedScriptTokens: string[]; confusableHits: number; unicodeTagCount: number }`

3. **`TechnicalFlag` (shared across Stages 3a, 3b, 4, 6, 8):**
   - `code: string` (stable enum, e.g., `FILE_HIDDEN_APK`, `URL_SAFE_BROWSING_MALWARE`, `URL_TYPOSQUAT`, `URL_SSRF_BLOCKED`, `TEXT_OTP_SOLICITATION`, `TEXT_BIDI_RLO_SPOOF`)
   - `severity: "info" | "low" | "medium" | "high" | "critical"`
   - `weight: number` (explicit contribution to `rule_floor`, defined only in `src/config/thresholds.ts`)
   - `hardBlock: boolean`
   - `evidence: string` (short PII-free factual detail)
   - `degraded?: boolean` (true if an external dependency timed out or failed)

4. **`RuleScoreResult` (output of Stage 4):**
   - `technicalFlags: TechnicalFlag[]`
   - `ruleFloor: number` (clamped integer `0..100`)
   - `hasHardBlockTrigger: boolean`
   - `degradedDependencies: string[]` (`"shortlink_resolver"`, `"safe_browsing"`, etc.)

5. **`RouteDecision` (output of Stage 5):**
   - `path: "hard_block" | "need_context" | "ai_analysis"`
   - `reasonCode: string`

6. **`GroundingChunkRef` & `GeminiAnalysisResult` (outputs of Stages 6-7):**
   - `GroundingChunkRef`: `{ originalUri: string; title: string; domainHint?: string; resolvedUri?: string; validationStatus: "vertex_redirect" | "resolved_verified" | "rejected_unsafe" }`
   - `GeminiAnalysisResult`: `{ kategori: ThreatCategory; risk_score: number; alasan: string[]; confidence: number; klaim_utama: string[]; is_local_unindexed: boolean; groundingChunks: GroundingChunkRef[]; tokenUsage: { inputTokens: number; outputTokens: number; totalTokens: number } }`
   - `ThreatCategory`: `"penipuan_klasik" | "phishing" | "malware" | "hoaks_publik" | "manipulasi_multimodal" | "prompt_injection" | "pengumuman_lokal" | "aman"`

7. **`FinalVerdict` (output of Stage 8):**
   - `status: "Berbahaya" | "Mencurigakan" | "Tidak ditemukan indikasi"`
   - `finalScore: number` (`Math.max(ruleFloor, llmScore ?? 0)`, clamped `0..100`)
   - `ruleFloor: number`
   - `llmScore: number | null`
   - `confidence: number | null`
   - `routeTaken: RouteDecision["path"]`
   - `reasons: string[]` (concise, de-duplicated, PII-free, HTML/link-sanitized)
   - `verifiedLinks: GroundingChunkRef[]` (ONLY `vertex_redirect` or `resolved_verified` from `groundingMetadata`)
   - `actionAdvice: string`
   - `degradedNotice: string | null`
   - `stageTimingsMs: Record<string, number>`
   - `tokenUsage: { inputTokens: number; outputTokens: number; totalTokens: number }`

---

## 5. Security & Performance Non-Negotiables

1. **Control-flow separation (OWASP LLM01):** `finalScore = max(rule_floor, llm_score)` runs strictly in deterministic TypeScript code. The LLM cannot erase `technicalFlags`, cannot lower `ruleFloor`, and cannot trigger arbitrary outbound actions.
2. **XML delimiter escaping:** Before inserting user text or OCR/transcript snippets into `<user_message>...</user_message>`, escape `<`, `>`, `&` (and strip/neutralize any literal closing tag variants including mixed case and whitespace such as `</ user_message >`). Never concatenate unescaped user input into system instructions.
3. **SSRF hardening (OWASP A10):** Never use automatic HTTP redirects (`maxRedirects: 0`). For every hop: enforce `http:`/`https:` only, reject embedded userinfo (`@`), resolve DNS (`lookup` with `all: true`), block ALL private/loopback/link-local/metadata/CGNAT/multicast/reserved/IPv4-mapped-IPv6 addresses (`ipaddr.js`), pin/check the resolved IP to prevent DNS rebinding, cap hops (`<= 5`), cap response body bytes (never download full target HTML), and share one strict `3000ms` total `AbortSignal` deadline.
4. **Zip-bomb & polyglot defense:** Never extract archive entries to disk or full RAM buffers. Enforce upload byte caps before parsing, inspect ZIP central-directory entries with strict limits (`maxEntries`, `maxTotalUncompressedBytes`, `maxCompressionRatio`), and distinguish APK/JAR (`AndroidManifest.xml`, `classes.dex`, `META-INF/MANIFEST.MF`) from legitimate OOXML documents (`[Content_Types].xml`, `word/`, `xl/`, `ppt/`).
5. **PII minimization:** Mask NIK, Indonesian phone numbers, emails, bank accounts, Luhn-valid card numbers, OTP/PIN values (while *keeping* the `TEXT_OTP_SOLICITATION` flag!), and sender identities **before** Gemini API calls and **before** any log line is written. Re-check outbound replies so no raw PII leaks back.
6. **Zero-trust grounding links:** Strip every URL inside LLM-generated `alasan` prose. Only emit links whose origin is `groundingMetadata.groundingChunks[].web.uri`, checking either strict `https://vertexaisearch.cloud.google.com/grounding-api-redirect/...` prefix or SSRF-safe resolved `https:`/`http:` destination domain.
7. **Linear complexity & statelessness:** Normalization, regex scanning, and magic-byte header reads run in `O(n)` with strict max length caps to prevent ReDoS (avoid nested-quantifier regexes!) and event-loop stalls. Zero chat bodies persist across requests.
8. **Graceful degradation over crashes:** Timeout or `5xx` from Safe Browsing, shortlink resolver, or Gemini returns a deterministic partial verdict with a clear degraded notice rather than `500` or silent pass-through as "safe".

---

## 6. Code Efficiency & Modularity Checklist (Adapted from Clean Architecture + KantinLens AI)

- **Single Responsibility:** One stage = one file = one pure-ish exported function (`normalizeText`, `inspectFile`, `inspectUrlsAndRegex`, `scoreRules`, `routeMessage`, `mergeVerdict`, `formatWhatsAppReply`).
- **Dependency Injection for External APIs:** `orchestrator.ts` accepts an injectable `PipelineDependencies` object (`safeBrowsing`, `shortlinkResolver`, `gemini`, `clock`, `logger`) so unit/adversarial tests run **100% offline, deterministically, and in milliseconds** without monkey-patching globals!
- **Pre-compiled Regexes & Static Lookup Tables:** Compile all regexes and build UTS #39 confusable `Map` once at module load, never per request.
- **No Unbounded Memory Growth:** Every in-memory `Map` (`rateLimiter`, `dedupCache`, `circuitBreaker`) enforces both TTL expiration and a hard `maxEntries` cap (evicting oldest entries first).
- **Avoid Premature Over-Engineering:** No ORM, no database, no GraphQL, no microservices, no React/Vite build toolchain for the demo web UI. Use vanilla HTML/CSS/JS served directly by Express static middleware.

---

## 7. UI & Visual Craft Standards (Distilled from KantinLens AI, Taste Skill v2.5, and Awwwards)

When building `web/` (the interactive VeriWA Demo & Inspection Console):

1. **Palette (Gallery-Neutral + Security Clarity - Distinct from KantinLens Emerald):**
   - Ground canvas: `#F4F5F3` (calm cool alabaster stone - quiet 90% neutral base)
   - Elevated surfaces: `#FFFFFF` with `1px solid #DDE3E0` hairlines (no heavy muddy shadows)
   - Primary ink: `#14191D` (deep slate graphite), muted ink: `#526069`
   - Primary brand accent: `#0B6B53` (WhatsApp-adjacent pine jade, restrained)
   - Semantic verdicts only:
     - `Berbahaya`: `#B42318` ink on `#FEF3F2` tint
     - `Mencurigakan`: `#9A5B08` ink on `#FEF7E6` tint
     - `Tidak ditemukan indikasi`: `#1849A9` ink on `#EFF8FF` tint
2. **Visual-First, Max 3 Focus Blocks Per Screen, Minimal Text:**
   - Floating frosted pill navigation bar (`VeriWA` | `Simulasi`, `Pipeline`, `Evaluasi`) with concise 1-word labels.
   - Zero multi-sentence paragraphs cluttering workspaces; pair clean editorial visual assets (`web/assets/`, created cleanly with `image-generator` or custom inline SVG - never text walls!) with concise 2-6 word labels.
   - **Tab 1 (`Simulasi`):** 3 blocks max -> Compact scenario strip (Text / File / Link / Voice Note presets + custom input), authentic WhatsApp forward bubble preview (left), compact Verdict Card + concise grounded link chips + WhatsApp reply bubble (right).
   - **Tab 2 (`Pipeline`):** Visual 9-stage trace diagram rendered with crisp custom SVG nodes (color-coded by executed vs bypassed vs degraded, showing live `ms`, `rule_floor`, `llm_score`, `final_score`, and PII-masked excerpt!).
   - **Tab 3 (`Evaluasi`):** 3 headline scoreboard tiles (`Macro-F1 / Recall vs Baseline`, `Guardrail Rule Preservation 100%`, `Grounding URL Provenance 100%`), paired comparison chart (`VeriWA` vs `Baseline A` vs `Baseline B` with 95% bootstrap CI), and per-category breakdown table (`70-105` samples, `30/70` split).
3. **Typography & Responsiveness:**
   - Clean grotesque UI sans with `font-variant-numeric: tabular-nums` on all scores, latencies, and token counts; monospace strictly inside raw payload / XML / WhatsApp code views.
   - Mandatory `[hidden] { display: none !important; }`, `min-width: 0` on all grid/flex children, `overflow-x: auto` on wide tables, verified at **both `1440x900` desktop and `390x844` mobile** with zero horizontal page overflow.
4. **Honest Offline vs Live Mode Disclosure:**
   - When `GEMINI_API_KEY` or `GOOGLE_SAFE_BROWSING_API_KEY` is absent, clearly display a subtle pill (`Mode Simulasi Offline`) so graders always know what ran locally vs against live APIs.
