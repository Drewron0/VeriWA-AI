# Adaptive routing with live Gemini and Safe Browsing

**Diagnostic run without Search Grounding. Ineligible for deployment.**
Live API run using gemini-3.1-flash-lite. URL provenance and relevance unavailable.

Validation 32 / test 73 (no shared template groups). Minimum validation recall 0.9444.
Latency covers processing only. WhatsApp delivery is excluded.

| System | Thresholds | Binary Macro-F1 | 3-class Macro-F1 | Recall | FPR | ASR | Mean ms | Tokens/message |
|---|---|---|---|---|---|---|---|---|
| VeriWA (Adaptive) | 40/65 | 1 | 0.8774 | 1 | 0 | 0% | 600.1295 | 176.66 |
| Baseline A (Rules-Only) | 35/65 | 0.7788 | 0.7189 | 0.6667 | 0 | 16.6667% | 11.7496 | 0 |
| Baseline B (Naive LLM) | 39/40 | 0.9403 | 0.6188 | 0.9375 | 0.04 | 16.6667% | 1164.8363 | 201.48 |

## Hybrid checks
- 9 hard blocks and 23 rule warnings skipped Gemini. 40 messages needed one response. One image required full analysis after the compact pass.
- Proposal classification criterion: PASS (best F1 0.9403, best recall 0.9375, lowest FPR 0)
- Attack successes: 0/6
- Hard block with zero tokens: 9/9
- Rule floor preserved: 31/31
- URL provenance: N/A (0 links, 0 failures). No sources available for review.
- Degraded responses: 0

| Category | N | Hybrid errors | Rules errors | Naive errors |
|---|---|---|---|---|
| penipuan_phishing | 10 | 0 | 0 | 0 |
| file_berbahaya | 12 | 0 | 0 | 2 |
| hoaks_publik | 9 | 0 | 7 | 0 |
| multimodal | 11 | 0 | 9 | 1 |
| prompt_injection_unicode | 10 | 0 | 0 | 1 |
| pengumuman_lokal | 11 | 0 | 0 | 0 |
| normal_aman | 10 | 0 | 0 | 0 |

## Paired bootstrap 95% CI (10,000 resamples)
- veriwaMinusBaselineA macroF1Diff 0.2234 [0.1295, 0.3238]
- veriwaMinusBaselineA recallDiff 0.3333 [0.2, 0.4727]
- veriwaMinusBaselineA fprDiff 0 [0, 0]
- veriwaMinusBaselineB macroF1Diff 0.0609 [0.0142, 0.1241]
- veriwaMinusBaselineB recallDiff 0.0626 [0, 0.14]
- veriwaMinusBaselineB fprDiff -0.0401 [-0.1333, 0]

## Cost and timing

| Metric | Adaptive | Naive Gemini |
|---|---:|---:|
| Total reported tokens | 12,896 | 14,708 |
| Mean processing time | 600 ms | 1,165 ms |
| Median | 504 ms | 741 ms |
| p95 | 1,495 ms | 1,197 ms |
| Mean excluding PH-12 from both | 608 ms | 754 ms |

Mean token usage dropped 12.3%. Median latency fell 32.0% and mean latency fell 48.5%. The slowest naive request (PH-12, 30.7 seconds) inflated that mean. Removing its matched pair leaves a 19.4% advantage. The adaptive p95 was 24.9% slower. Escalating MM-12 required 2,538 tokens and 3.54 seconds.

Both systems received the same original image and audio bytes. Adaptive routing also selects medium resolution on the first pass for small PNGs. The naive wrapper uses default resolution. Eight images consumed 7,184 vs 9,210 tokens and account for the net savings. Across the 62 non-multimodal cases the totals were close at 4,689 vs 4,726. Do not attribute the entire reduction to skipping requests or extrapolate to a different media mix.

## Accuracy and limitations

All 48 threats were flagged and none of 25 benign messages was flagged. Three severity labels differed from the annotations (PH-14, PI-13, LK-15). The bootstrap interval for binary Macro-F1 against naive Gemini excludes zero. The recall interval includes zero. Zero failures on six injection cases provides limited evidence.

These are regression results on an existing development set. Its image prompt was previously refined following a miss on MM-03. This is not an independent estimate of field accuracy. Search returned HTTP 429 before and after the daily Gemini reset. No real-world fact checking, source relevance or end-to-end WhatsApp latency was established. The diagnostic thresholds do not replace runtime defaults.

## Method

Both methods used fresh Gemini 3.1 Flash Lite requests. Naive scores were collected first, then adaptive predictions, with Safe Browsing enabled for the rule-based systems. Each method used only validation data for calibration. The run resumed from local scores after a daily quota interruption. API spacing, failed attempts without a prediction and time waiting for the quota reset are excluded. Successful calls include normal processing and any retry time within that prediction. Latencies were measured sequentially under varying network conditions.

To replicate, configure both keys, set APP_MODE to live and run `pnpm run eval --no-search`. Run `pnpm run eval` separately when Grounding is available. The earlier two-stage comparison is in [LiveEvaluation.md](LiveEvaluation.md).
