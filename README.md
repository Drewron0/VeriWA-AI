# VeriWA

VeriWA is a stateless, hybrid WhatsApp scam, phishing, disguised-malware, and hoax detector built for ALP Sem 5 AI. It pairs deterministic pre-AI security checks with adaptive Gemini routing (one compact response or grounded reasoning with structured extraction) and deterministic post-processing guardrails (`final_score = max(rule_floor, llm_score)`).

[Optional local routing and live comparison](docs/LocalEvaluation.md) covers the text classifier, Whisper setup, privacy and measured CPU costs.

[Audio review and benchmark status](docs/AudioReview.md) describes the updated voice route and the limits of the current live comparison.

[Intent routing evaluation](docs/IntentEvaluation.md) compares refusals, negation and selective verification against the prior version and both baselines.

[Speaker and reply evaluation](docs/SpeakerEvaluation.md) separates the development replay from the completed independent benchmark.

[Voice action evaluation](docs/ListenEvaluation.md) covers 60 new cases, the subsequent audio revision, a 24-clip validation, a 48-clip acoustic benchmark, V3/Role-First experiments, and an 18-clip CC0 human-voice FPR check (Mozilla Common Voice Indonesian).

[Direct voice scoring](docs/DirectEvaluation.md) covers three live benchmarks, the retained version and the remaining false alarm.

## Architecture (9 Stages)

1. **Stage 1 (`src/pipeline/stage01_ingress.ts`):** HMAC-SHA256 raw-body webhook validation, `isFromMe` echo-loop drop, non-actionable event skip, group-mention policy, atomic `message_id` deduplication, and per-sender fixed-window rate limiting with single cooldown notice.
2. **Stage 2 (`src/pipeline/stage02_normalize.ts`):** Two-pass invisible/zero-width stripping (preserving valid emoji ZWJ sequences), Unicode Tag (`U+E0000..U+E007F`) and BiDi RLO (`U+202E`) detection, `NFKC` folding, `UTS #39` confusables skeleton mapping, and mixed-script token detection.
3. **Stage 3a (`src/pipeline/stage03a_fileInspect.ts`):** Filename normalization, double/deceptive extension detection, magic-bytes scanning (`file-type` + custom PE/ELF/Mach-O/LNK/DEX checks), JPEG+ZIP polyglot scan, and lazy central-directory ZIP inspection (`yauzl`, no extraction) distinguishing APK/JAR/macro-OOXML/encrypted archives/nested executables and zip bombs from legitimate `.docx`/`.xlsx`/photo `.zip`.
4. **Stage 3b (`src/pipeline/stage03b_urlAndRegex.ts`):** Defanged URL extraction, shared-budget SSRF-hardened shortlink resolution (`src/utils/httpSafe.ts` with `ipaddr.js` blocking, obfuscated IP parsing, DNS pinning, `maxRedirects=0`), batched Google Safe Browsing v4 with circuit breaker, Damerau-Levenshtein typosquatting (skipping `<4`-char brand tokens), negation-aware OTP/social-engineering regex, and idempotent PII masking (`NIK`, phone, Luhn-checked card, bank account, email, OTP digits, query PII).
5. **Stage 4 (`src/pipeline/stage04_ruleScoring.ts`):** Deduplicated auditable `technicalFlags[]` and clamped `ruleFloor (0..100)` with strict `hardBlock` invariant.
6. **Stage 5** preserves hard blocks and context requests. In live mode, a risk floor of at least 40 with a concrete signal of weight 35 or more already mandates a warning. This route skips Gemini. A lack of flags never certifies a message as safe.
7. **Stage 6** sends XML-escaped, PII-masked text and eligible media for a compact decision. Images use medium resolution on the first pass. Audio prompts distinguish requested actions from spoken warnings. Quoted text is masked separately and passed once. Public claims trigger Search when enabled.
8. **Stage 7** validates JSON locally. Scores within five points of 40, confidence below 0.70 and contradictions between the action, category and score trigger a review. Uncertain audio, images and quoted messages get a second focused reading with the original media. This step also runs for uncertain text when Search is disabled. Unresolved uncertainty, malformed answers or public claims requiring Search use the full pipeline. Thresholds are routing heuristics, separate from validation cutoffs. Safety blocks do not trigger another prompt.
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
- `GEMINI_MODEL=gemini-3.1-flash-lite`
- `GOOGLE_SAFE_BROWSING_API_KEY=<required for live evaluation>`
- `GOWA_BASE_URL=http://127.0.0.1:3001`
- `GOWA_WEBHOOK_SECRET=<random >=16 char hex>`
- `SENDER_HASH_PEPPER=<random >=32 byte secret>`
- `ENABLE_RDAP_CHECK=false` *(optional read-only RDAP domain-age risk signal in live mode, 0 LLM tokens)*
- `ROLE_FIRST_VOICE=false` *(optional pragmatic Role-First audio schema; pair with `GEMINI_MODEL=gemini-3-flash-preview` and optional `GEMINI_THINKING_BUDGET`)*
- `ALLOW_INSECURE_LOCAL_DEMO=false`

Optional local GOWA container setup is documented in `docker-compose.yml`.

## Evaluation

[Speech and text trials](docs/SpeechEvaluation.md) compare the latest opt-in mode (`FAST_ROUTING=true`) with the previous evidence mode, rules and naive Gemini. On the final 40 messages it caught 17/17 threats and reduced token use versus evidence mode, but added one false alarm and remained more expensive than naive Gemini. Voice acceleration was withdrawn after a separate safety regression. Recompute offline with `pnpm run report:holdout --speech`.

[Two new live evaluations](docs/EvidenceEvaluation.md) compare constrained decisions, quote handling and audio checks with rules and naive Gemini. On the second set, Veriwa detected 30/30 threats with two false alarms and used 9.5% fewer tokens than naive Gemini. Mean latency remained higher (1028 vs 587 ms). The evidence mode is opt-in via `EVIDENCE_ROUTING=true`. Recompute offline with `pnpm run report:holdout --evidence`.

The [optimized trial](docs/OptimizedRouting.md) completed all 70 messages. It matched every default verdict and used 10% fewer tokens than the default, but missed one audio threat and used 6.4% more tokens than naive Gemini. It remains opt-in via `OPTIMIZED_ROUTING=true`.

Recompute the [original trial](docs/EfficiencyEvaluation.md) with `pnpm run report:holdout --efficiency` and the optimized results with `pnpm run report:holdout --optimized`. Both use stored predictions. The live command `pnpm run eval:optimized` consumes API quota for missing predictions.

See the [second unseen evaluation](docs/ChallengeEvaluation.md) for the earlier accuracy, token costs and latency. Recompute with `pnpm run report:holdout --challenge`.

See the [first 70-message unseen challenge](docs/UnseenEvaluation.md) for generalization, abstentions and failure analysis. Recompute with `pnpm run report:holdout` without using API quota.

See the [adaptive routing results](docs/AdaptiveEvaluation.md) for the earlier live diagnostic, cost and latency breakdown. The [previous two-stage run](docs/LiveEvaluation.md) documents the original image regression.

Run `pnpm run eval` with `APP_MODE=demo_offline` in `.env` for the [simulation](data/eval/latest_report.md).
It uses local keyword fixtures, no external lookups and no actual image or audio interpretation. The sample token counts are estimates.
The offline simulator keeps the original keyword pipeline for reproducibility. The simulation fails the proposal's classification target. The naive baseline reaches full validation recall by flagging even the common fallback score of 10. Matching that recall causes 13 false alarms among 25 safe test messages. Never deploy these cutoffs.

- Rebuild with `pnpm exec tsx src/evaluation/datasetBuilder.ts`. The 105 scenarios span seven categories. A seeded group split rounds 30% to 32 validation cases, leaving 73 for testing. These are development scenarios previously inspected by the team. Collect new unseen cases for external validation.
- The media set includes ten browser-rendered Indonesian poster screenshots and five Indonesian eSpeak NG recordings encoded as Opus. All are synthetic, captionless and use neutral filenames. Both Gemini paths receive identical media bytes. Supplement with consented human recordings before claiming field performance.
- Fit each system separately on validation. Search integer boundaries 1 through 100 with warning below danger. Hybrid warning cannot exceed the rule-only cutoff of 40 and danger cannot exceed the hard-block floor of 95. Maximize binary Macro-F1, breaking ties by recall, lower FPR, three-class Macro-F1 and distance to the original defaults. Hybrid recall must meet the highest validation baseline recall. Abort on infeasibility or Gemini failure. Evaluate locked cutoffs once per run and bootstrap paired test predictions 10,000 times.
- Classification requires matching or beating both baselines on F1 and recall, improving at least one while matching the lowest FPR or better. The app keeps its defaults unless a live report for the same model passes classification and deterministic checks.

### Live verification

Set both API keys above and `APP_MODE=live` in the ignored `.env`, then run `pnpm run eval`. This sends test samples to external APIs and may incur charges. Inspect `data/eval/live_report.md` and the JSON breakdown. Each run creates a separate local `review-*.csv`. For each link compare the source with the claim in `samples_test.json`, record yes/no/na and explain the evidence. Report counts separately from URL provenance. Demo redirects cannot support a factual review.

For accounts without Search quota, use `pnpm run eval --no-search` in live mode. Append `--resume` after an interruption only for the same dataset, model and prompts. This diagnostic reuses local scores, recalculates decisions, and reruns zero-token routes. Its ignored `data/eval/live_report.no-search.json` cannot activate runtime thresholds. The runner spaces Gemini requests by 4200 ms by default (adjust `EVAL_INTERVAL_MS` for your quota). Reported processing time excludes deliberate spacing and incomplete attempts.

The bot retries a quota-limited search without web access, discloses the limitation and omits citations. The full benchmark requires Search and stops on API errors.

For WhatsApp, follow the [bot setup guide](docs/WhatsApp.md) to pair GOWA and forward a controlled message from a test device. The `webhook_to_gowa` log measures receipt through gateway acknowledgement. Measure send-to-reply separately on that device to include network delivery. Report mean and p95 with counts and failures. Signed local integration tests use a simulated gateway.

## Project Documentation

- [docs/ARCHITECTURE_AND_STANDARDS.md](docs/ARCHITECTURE_AND_STANDARDS.md)
- [docs/TODO.md](docs/TODO.md)
- [docs/QA_AND_EDGE_CASES.md](docs/QA_AND_EDGE_CASES.md)
- [docs/NextValidationPlan.md](docs/NextValidationPlan.md)
- [docs/OralDefenseGuide.md](docs/OralDefenseGuide.md)

## Security & Hygiene Notes

- Zero real malware binaries are stored in this repository. All `.apk`, `.jar`, PE, ELF, LNK, polyglot, and zip-bomb fixtures are harmless synthetic byte buffers generated in memory by `src/utils/syntheticFixtures.ts`.
- Strictly stateless: no database, no chat history, and no raw phone numbers/JIDs written to logs.
- `TODO:` hooks mark future production upgrades (e.g., swapping `InMemoryTtlStore` for Redis when scaling across replicas).
