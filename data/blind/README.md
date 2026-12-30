# Next VeriWA blind test

Status: reserved, with no cases collected or scored.

Everything currently under `../eval/`, including `samples_test.json` and `holdout/`, belongs to the historical evaluation archive. Keep those paths for reproducibility and regression checks. Earlier reports describe the detector version tested at the time. Some of those sets have since supplied training text or informed rules and prompts.

An independent collector should keep new inputs and labels outside the development checkout until the detector version, routing configuration, thresholds, baselines and scoring protocol are frozen. Keep each forwarded-message family, paraphrase group and related recording together. Check proposed cases against the historical archive for exact and near duplicates before accepting them.

At evaluation time, stage only the inputs here. Keep the answer key separate from inference and join it by opaque case ID after predictions are saved. Record the dataset version and the frozen detector revision with the results. Once developers inspect the cases or use the results to change the system, retire the batch to regression use.
