# Weekly verification record

## Regression results

| Check | Result |
|---|---|
| Backend on disposable MongoDB, `node --test --test-concurrency=2` from backend | 138 passed |
| Frontend, `npm --prefix frontend test -- --maxWorkers=2 --minWorkers=1` | 61 passed |
| FastAPI, `python -m pytest -q` from ai with development dependencies | 7 passed, one dependency deprecation warning |
| ESLint in both npm packages and frontend production build | Passed, bundle size and annotation warnings |
| Chromium, `tools/browser/e2e.mjs` | Passed with FastAPI online and offline |
| Chromium, `tools/browser/weekly.mjs` and `tools/browser/check-responsive.mjs` | Passed |
| Local Compose build, startup and `node tools/compose-smoke.mjs` | Passed |

## Local environment

The isolated Compose project used MongoDB 7, separate local data and temporary demo seeding. The hosted database was untouched. The local smoke test verified frontend delivery, API readiness, authentication rejection, private AI connectivity, seeded accounts and saved policies. The first weather run created 24 observations without errors. The next run recognized all 24 duplicates. OpenAQ had no station key, so the run used modeled data.

Playwright exercised worker registration, Shift activation, operator event submission, a simulated INR 900 payment, replay with identical IDs and no second credit, and responsive layouts at 375, 768 and 1440 pixels. The weekly journey covered a read-only preview, missing archive handling, advisory fallback, weekly activation, renewal opt-out, persisted terms, the admin loss-ratio watch and opening the revision editor. Unit and API tests cover persisted revisions, conflicts and archive operations.

## Calibration and historical experiment

The isolated calibration collected 1,826 complete rain and heat days per city. AQI had 1,592 valid days, below the 95% coverage threshold for five-year calibration. Its quoted rate therefore remained assumed. For Mumbai Standard, observed rain was about 6 trigger days per year versus 9 assumed. Delhi heat was about 10.4 versus 12 assumed. Sources were Open-Meteo reanalysis and CAMS modeled air quality.

The following replay used Standard, two-wheeler delivery, INR 600 declared daily earnings and the stored archive through 2026-12-12. All money is simulated INR. The quote is a single week. Replay premiums and benefits cover the preceding 12 months. Holdout scores measure daily trigger prediction, with lower Brier scores preferred.

| City | Weekly quote | Replay premiums | Benefits | Replay ratio | Purchase check | Seasonal / baseline Brier |
|---|---:|---:|---:|---:|---|---|
| Mumbai | 39 | 2452.71 | 1600 | 65.2% | Passed | 0.014699 / 0.016170 |
| Delhi | 99 | 4860.00 | 12000 | 246.9% | Blocked by replay | 0.117759 / 0.135707 |
| Bengaluru | 39 | 1768.71 | 0 | 0% | Passed | 0 / 0 |
| Chennai | 40 | 1776.86 | 0 | 0% | Blocked by modeled price | 0.000202 / 0.000066 |

The time-based holdout used the latest 365 complete observations. Chennai performed worse than baseline and Bengaluru's zero score provides no evidence of skill on positive cases. The replay reuses historical data in calibration, assumes continuous protection and includes hypothetical discounts. It cannot validate actual income loss, future claim costs, capital adequacy or profitability. The test does not exercise real transfers or public deployment.
