# Code0 usage guide for ZyloCover

These five review prompts are ready to use in the Code0 extension in VS Code. No Code0 runs have been recorded. [Test results](TESTING.md) and [weekly verification](docs/weekly-verification.md) come from separate project tooling.

## Before a review

Open the repository root and choose one activity. Attach the listed files, then ask Code0 to cite functions and tests for each finding. Keep secrets, connection strings, private worker data and unredacted screenshots out of prompts. Use synthetic accounts and disposable databases for reproductions.

Run commands below from the repository root after following the [setup instructions](README.md). Browser checks need Playwright and Chromium. The worker journey uses FastAPI unless you set `AI_OFFLINE=1`.

## 1. Trace a worker payout

Start with `backend/src/services/` and open `policies.js`, `pricingCatalogue.js`, `events.js`, `eventPipeline.js` and `settlement.js`. Compare the journey in `tools/browser/e2e.mjs`.

> Trace registration and profile selection through a Shift draft and activation. Show where weekly activation takes a different path. Follow an operator simulation and a live provider observation into eligibility, authorization, ledger posting and worker notification. Draw a sequence diagram and identify the durable records at each step.

Check that the server assigns observation provenance. Replaying the same event should preserve payout, transaction and notification IDs.

```powershell
node tools/browser/e2e.mjs
```

## 2. Check premiums, caps and concurrency

Attach `backend/src/domain/weekly.js`, `backend/src/domain/payout.js` and the services `pricingService.js`, `pricingCatalogue.js`, `settlementAuthorization.js` and `settlementPosting.js`.

> Follow a weekly quote through activation, renewal and two competing claims. Identify what is frozen, when a premium debit is committed and how a late observation affects existing reservations. Check the final price after discounts, the historical loss guard, the initial wait, IST midnight and all four payout limits. Give a counterexample for each missing safeguard.

Use Standard with INR 500 daily earnings. Rain T2 followed by heat T2 should pay at most INR 280 and INR 70 respectively, assuming sufficient remaining balances. Compare with [weekly terms](docs/weekly-pricing.md).

```powershell
node --test backend/test/pricing-math.test.js backend/test/pricing-history.test.js backend/test/weekly-settlement.test.js backend/test/settlement.test.js
```

## 3. Review the worker and operator interfaces

Open `frontend/src/account/CitySelect.tsx`, `frontend/src/weekly/PreviewQuote.tsx`, `frontend/src/weekly/AdminWeeklyPricing.tsx` and `frontend/src/cover/Policies.tsx`.

> Trace a work-area change from the profile through the forecast and quote. Check stale responses, missing calibration, renewal consent, operator revision conflicts and keyboard navigation. Identify where a worker might confuse a comparison with active coverage. Propose a mobile reproduction for each issue.

Confirm that a quote alone cannot purchase coverage and that saved terms remain visible after an operator edit.

```powershell
npm.cmd --prefix frontend test
node tools/browser/weekly.mjs
node tools/browser/areas.mjs
```

## 4. Review weather ingestion and advisory failures

Start with `backend/src/jobs/weatherIngestion.js`, `backend/src/jobs/workAreaCalibration.js`, `backend/src/services/workAreas.js`, `backend/src/services/advisory.js` and `ai/app/advisory.py`.

> Trace how a newly saved town enters monitoring. Check coordinate matching, missing provider hours, duplicate windows, rate limits, lease expiry and archive coverage. Explain which data can create an observation and how the app behaves when forecasts or the seasonal model are unavailable.

Compare with [work areas](docs/work-areas.md). Verify that forecasts and advisory probabilities cannot authorize payouts. Use fixtures before making live requests.

```powershell
node --test backend/test/work-areas.test.js backend/test/weather-ingestion.test.js backend/test/weather-open-meteo.test.js
```

## 5. Diagnose an eligible worker with no credit

Attach `backend/src/services/settlementAuthorization.js`, `backend/src/services/settlementPosting.js`, `backend/src/jobs/settlementRecovery.js` and `frontend/src/payments/Payouts.tsx`.

> Build a decision tree from a saved eligible evaluation to a missing credit. Distinguish a changed balance, an existing authorization, a review hold, a pending reservation, a retryable failure and exhausted retries. For each branch, identify the persisted evidence, operator action and covering test. Flag gaps without guessing the cause.

Reproduce one branch in a disposable fixture. Check that retries reuse the authorization and never create a second credit.

```powershell
node --test backend/test/settlement.test.js backend/test/ledger.test.js
```

## Record a completed review

Keep a private entry for each actual run. Record the date, Code0 version, activity, exact prompt, response summary, accepted and rejected suggestions, changed files, commands, observed results and sanitized evidence. Separate source inspection from executed checks.

Retain the project's approval and architecture decision record requirement for proposed changes to the Event model, event validation, eligibility, payout or settlement logic.
