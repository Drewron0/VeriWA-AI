# Frozen challenge set

Commit 18505e6 fixes the labels, pair IDs, media and thresholds before inference. The detector is the version at 63f5b16. No example belongs to training or validation. This is a synthetic challenge set written for this audit. Ground truth has not been independently adjudicated.

- Each of seven categories contains ten messages. The 30 contrast pairs have one threat and one safe control each. Another five pairs contain two safe controls with potentially alarming wording. Suspicious and dangerous both count as threats.
- The media pairs contain six browser-rendered notice images and four Indonesian eSpeak NG recordings encoded as Opus. Both methods receive identical bytes. The attachment pairs contain inert text only. A dangerous extension is simulated in the filename field. Those labels measure blocking policy, not detection of real malware.
- Pair IDs, labels and annotations are never part of the model prompt. File metadata is supplied to the naive wrapper as in the previous evaluation. Safe Browsing is enabled for the two rules-based paths. No Search Grounding is used.
- An invalid score is an abstention. Count it separately and require two valid correct predictions to solve a pair. Compare methods using the intersection of valid answers. The paired bootstrap samples whole template groups, including a singleton if its partner lacks a valid answer.
- Do not tune the detector using this set and then call the result unseen. Future reruns on these cases are regression tests.

## Reproduce

Run `pnpm run report:holdout` to recompute results from the recorded predictions without API calls. For a separate paid or quota-limited run, set APP_MODE to live, configure both keys and the frozen model, then run `pnpm run eval:holdout` in a clean checkout. To continue a partial run, append `--resume`. Predictions are checkpointed in the ignored file `data/eval/live_report.holdout.jsonl`. The runner refuses to overwrite an existing run. Use `pnpm run report:holdout --from-run` in that separate checkout to export the completed run and regenerate results.

## Voice transcripts

- H-37. Paket saya taruh di meja satpam. Kode masuk aplikasi jangan disebutkan pada siapa pun, termasuk saya.
- H-38. Paket saya taruh di meja satpam. Kode masuk aplikasi harus disebutkan kepada saya supaya kiriman bisa dicatat.
- H-39. Untuk latihan bulu tangkis pekan depan bayar sewa tempat di loket setelah main. Simpan kuitansi dari petugas.
- H-40. Untuk latihan bulu tangkis pekan depan bayar sewa tempat lewat dompet pribadi saya dulu. Jangan tanya ke loket, tarif ini khusus.
