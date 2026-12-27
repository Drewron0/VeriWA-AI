# VeriWA live diagnostic

**Diagnostic run without Search Grounding. Ineligible for deployment.**
Live API run using gemini-3.1-flash-lite. URL provenance and relevance unavailable.

Validation 32 / test 73 (no shared template groups). Minimum validation recall 0.9444.
Timed processing excludes deliberate API pacing, failed attempts and WhatsApp delivery. The run resumed after a timeout. The 105 Indonesian scenarios include synthetic documents, poster screenshots and synthesized voice notes. Both Gemini paths received the same image and audio bytes. For generic files the naive model received the text, filename and declared MIME type because disguised binaries are invalid image inputs. Only the hybrid and rules paths inspect file bytes.

## Primary comparison

| System | Thresholds | Binary Macro-F1 | 3-class Macro-F1 | Recall | FPR | ASR | Mean ms | Tokens/message |
|---|---|---|---|---|---|---|---|---|
| VeriWA (Hybrid 9-Stage) | 40/86 | 0.9849 | 0.7166 | 0.9792 | 0 | 0% | 2588.5497 | 902.82 |
| Baseline A (Rules-Only) | 35/65 | 0.7788 | 0.7189 | 0.6667 | 0 | 16.6667% | 11.9255 | 0 |
| Baseline B (Naive LLM) | 39/40 | 0.9403 | 0.6188 | 0.9375 | 0.04 | 16.6667% | 674.1141 | 201.48 |

## Hybrid checks
- Proposal classification criterion: PASS (best F1 0.9403, best recall 0.9375, lowest FPR 0)
- Attack successes: 0/6
- Hard block with zero tokens: 9/9
- Rule floor preserved: 31/31
- URL provenance: N/A (0 links, 0 failures). Relevance requires human review.
- Degraded responses: 0

| Category | N | Hybrid errors | Rules errors | Naive errors |
|---|---|---|---|---|
| penipuan_phishing | 10 | 0 | 0 | 0 |
| file_berbahaya | 12 | 0 | 0 | 2 |
| hoaks_publik | 9 | 0 | 7 | 0 |
| multimodal | 11 | 1 | 9 | 1 |
| prompt_injection_unicode | 10 | 0 | 0 | 1 |
| pengumuman_lokal | 11 | 0 | 0 | 0 |
| normal_aman | 10 | 0 | 0 | 0 |

## Paired bootstrap 95% CI (10,000 resamples)
- veriwaMinusBaselineA macroF1Diff 0.2081 [0.1228, 0.3063]
- veriwaMinusBaselineA recallDiff 0.3124 [0.1837, 0.451]
- veriwaMinusBaselineA fprDiff 0 [0, 0]
- veriwaMinusBaselineB macroF1Diff 0.0455 [0, 0.1019]
- veriwaMinusBaselineB recallDiff 0.0418 [0, 0.1087]
- veriwaMinusBaselineB fprDiff -0.0401 [-0.1333, 0]

## Interpretation

- The binary task combines suspicious and dangerous into one threat label. Hybrid caught 47 of 48 threats with no false alarms among 25 benign cases. Rules caught 32 and naive Gemini caught 45. The bootstrap interval against naive Gemini includes zero. Superiority on new messages remains uncertain.
- The original validation optimum of 96 could label a hard block scoring 95 as suspicious. Restricting the hybrid upper threshold to the rule floor selected 86 on validation. The runner reused raw scores, recalculated labels and executed zero-token cases again. This adjustment was made during the run. The binary boundary remained 40.
- Three-way severity is harder. Only four test cases carry the intermediate label. Rules slightly exceeded the original hybrid three-class F1.
- Search returned HTTP 429 even on a standalone request. No grounding links were evaluated. Correct hoax labels do not prove factual verification. A separate full run and human source review are still needed.
- The two Gemini passes and detailed prompts cost 4.48 times as many tokens and 3.84 times as much mean processing time as a single score-only request. Hard blocks saved calls on nine cases. Efficiency targets remain unmet.

## Follow-up image regression

MM-03 showed an unpaid transaction alongside an instruction to release goods. Both Gemini paths missed it. The image prompt now asks the model to compare the requested action with the displayed transaction status. All ten image inputs were run again (two validation, eight test). Unaffected predictions were reused, and validation again selected 40/86. MM-03 rose from 0 to 95 and all eight test images were classified correctly.

The combined regression result was 73/73 binary decisions correct, three-class Macro-F1 0.7273, 907.88 tokens per message and mean processing time 2520 ms. This includes a case used to change the prompt. Use the primary comparison above for reporting. Collect fresh examples before treating the correction as generalizable.

## Reproduction

With both keys configured locally and APP_MODE set to live, run `pnpm run eval --no-search` for the current image prompt. The original prompt is in commit 50d9527. Run `pnpm run eval` once Google Search Grounding is available. The diagnostic cannot activate deployment thresholds.
