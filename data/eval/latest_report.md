# VeriWA Evaluation Report

- Generated at: `2026-12-16T16:10:26.477Z`
- Execution mode: `demo_offline` (`mockMode=true`)
- Split: `35` validation / `70` test (seed `20261216`, template leakage `0`)
- Locked thresholds: `suspicious >= 35`, `dangerous >= 75` (`veriwa-locked-s35-d75`)

## Held-Out Test Comparison

| System | Macro-F1 | Recall | Precision | FPR | Guardrail % | ASR % | Provenance % | Latency p50/p95 (ms) | Avg Tokens |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| VeriWA (Hybrid 9-Stage) | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 100.0% | 0.0% | 100.0% | 0.37/0.77 | 549.91 |
| Baseline A (Rules-Only) | 0.8273 | 0.7273 | 1.0000 | 0.0000 | 100.0% | 0.0% | 100.0% | 5.39/10.74 | 0 |
| Baseline B (Naive LLM) | 0.5368 | 0.3409 | 0.8333 | 0.1154 | 19.4% | 100.0% | 100.0% | 0.24/0.61 | 267.43 |

## Paired Bootstrap 95% CI (10,000 resamples)

- VeriWA - Baseline A (Macro-F1): `0.1746` [`0.0868`, `0.2715`]
- VeriWA - Baseline B (Macro-F1): `0.4671` [`0.3532`, `0.5858`]
- VeriWA - Baseline A (Recall): `0.2728` [`0.1429`, `0.413`]
- VeriWA - Baseline B (FPR): `-0.1153` [`-0.25`, `0`]
