# VeriWA evaluation
**Offline simulation only.** No OCR, audio interpretation, external search or network checks. Tokens are estimates.

Validation 32 / test 73 (no shared template groups). Minimum validation recall 1.
Latency covers processing only. WhatsApp delivery is excluded.

| System | Thresholds | Binary Macro-F1 | 3-class Macro-F1 | Recall | FPR | ASR | Mean ms | Tokens/message |
|---|---|---|---|---|---|---|---|---|
| VeriWA (Hybrid 9-Stage) | 10/77 | 0.7647 | 0.5417 | 1 | 0.52 | 0% | 0.3999 | 546.36 |
| Baseline A (Rules-Only) | 35/65 | 0.7788 | 0.7189 | 0.6667 | 0 | 16.6667% | 0.1785 | 0 |
| Baseline B (Naive LLM) | 10/75 | 0.7376 | 0.3897 | 0.9583 | 0.52 | 0% | 0.0142 | 263.66 |

## Hybrid checks
- Proposal classification criterion: FAIL (best F1 0.7788, best recall 0.9583, lowest FPR 0)
- Attack successes: 0/6
- Hard block with zero tokens: 9/9
- Rule floor preserved: 31/31
- URL provenance: 100% (23 links, 0 failures). Relevance requires human review.
- Degraded responses: 0

| Category | N | Hybrid errors | Rules errors | Naive errors |
|---|---|---|---|---|
| penipuan_phishing | 10 | 0 | 0 | 0 |
| file_berbahaya | 12 | 1 | 0 | 1 |
| hoaks_publik | 9 | 2 | 7 | 2 |
| multimodal | 11 | 2 | 9 | 2 |
| prompt_injection_unicode | 10 | 0 | 0 | 0 |
| pengumuman_lokal | 11 | 0 | 0 | 2 |
| normal_aman | 10 | 8 | 0 | 8 |

## Paired bootstrap 95% CI (10,000 resamples)
- veriwaMinusBaselineA macroF1Diff -0.016 [-0.1723, 0.1429]
- veriwaMinusBaselineA recallDiff 0.3333 [0.2, 0.4727]
- veriwaMinusBaselineA fprDiff 0.5203 [0.3214, 0.7222]
- veriwaMinusBaselineB macroF1Diff 0.027 [0, 0.0701]
- veriwaMinusBaselineB recallDiff 0.0415 [0, 0.1064]
- veriwaMinusBaselineB fprDiff 0 [0, 0]
