# Weekly pricing and benefit previews

Illustrative pricing for a technology prototype. Not insurance, not a licensed product. No real money is charged or paid. The seeded **Lite**, **Standard** (recommended), and **Plus** plans are a proposed catalogue. They do not appear in the enrollable legacy marketplace and cannot be activated. `WeeklyPlan` revisions record the exact terms used in a quote; editing or archiving a preview does not change any existing policy. The demo seed inserts missing previews and settings and does not reset revisions.

## Using the calculator

Workers open **Benefit calculator**. Operators open **Weekly pricing** for the versioned library, pricing preview, calibration status and loss-ratio watch. The calculator uses optional, self-reported daily earnings for the income cap and a separately declared weekly earnings figure for affordability. It does not assume the number of working days, store the earnings or charge a premium. The seeded ₹19–49, ₹39–99 and ₹69–179 ranges are weekly list-price bands before discounts. All quoted prices are simulated.

From the project root, install updated dependencies and seed only your dedicated demo. For the hosted path, this is an explicit, non-destructive seed; it does not replace existing fixture passwords, plan versions or coverage:

```powershell
npm ci --prefix backend
npm ci --prefix frontend
node tools/hosted.mjs check
node tools/hosted.mjs seed --confirm-db zylocover_demo
```

Set `PRICING_CALIBRATE_ENABLED=true` in the root `.env`, or set the PowerShell session variable for one command. The command writes archive summaries only to the configured database (hosted mode requires `zylocover_demo`). It can take several minutes depending on quota and returns a nonzero exit when it cannot update any city. Starting the server does not run it.

```powershell
$env:PRICING_CALIBRATE_ENABLED = 'true'
npm --prefix backend run pricing:calibrate
Remove-Item Env:PRICING_CALIBRATE_ENABLED
```

Use `node tools/hosted.mjs backend` and `node tools/hosted.mjs frontend` in separate windows, as in the [hosted runbook](../DEPLOYMENT.md#hosted-mongodb-separate-powershell-terminals). The AI process is not required. Keep provider and database credentials in the ignored root `.env`.

## Method and data

Per peril, expected weekly loss is the observed or assumed trigger-day frequency divided by 52, multiplied by the season factor, mean paid-tier multiplier and effective daily benefit. Effective daily benefit is the lower of the plan’s amount and 70% of declared daily earnings (if supplied), with the cap floored to paise. This is a per-benefit cap, not a guarantee that same-day benefits for different perils cannot add up to more. Month shares are smoothed toward uniform with a six-trigger-day prior, scaled by 12, and bounded to 0.3–2.5. The quote divides the sum by the target loss ratio, adjusts for occupation, clamps to the plan’s range, multiplies the claim-free and prepay discounts, then rounds once to a whole rupee. The annual-average figure averages the 12 modeled monthly weekly prices after rounding. The affordability check compares against the worker’s declared weekly earnings and suggests a lower-priced preview when one exists. The watch is a reference scenario (two-wheeler delivery, no discounts or declared cap); it highlights technical price above the upper band without changing prices.

Calibration collects weather reanalysis and CAMS PM model data with the [same IST window aggregation](live-weather.md) as ingestion. At least five calendar years are requested with a seven-day archive buffer; at least 95% of that interval must have usable days for a source-derived rate. Missing windows remain missing. A heat day needs all eight blocks to establish a day at risk; frequency and severity use the first qualifying block for that plan so multiple blocks do not count several times. Frequencies use the valid exposure days as the denominator, not invented weather, and model-derived rates can differ from station records. Open-Meteo's free API is for non-commercial use; [history/reanalysis attribution](https://open-meteo.com/en/docs/historical-weather-api) and [CAMS attribution](https://open-meteo.com/en/docs/air-quality-api) apply. Short or insufficient data retain the supplied fallback assumptions, including uniform season and explicitly assumed mean tier weights. The fallback rates are not an estimate of how much Plus’s T0 increases trigger frequency. Reference quote: the fixed Mumbai Standard assumption fixture yields ₹3,000 expected annual loss, ₹57.69/week expected loss, ₹88.76 technical price and **₹89/week** final. A calibrated current quote can differ.

The archive stores one document per city with source, dates, `calibratedAt`, requested years and valid days by peril, plus bounded daily aggregates. Quotes apply the current plan’s bands to those stored windows. The 12-month replay requires credible coverage for every included peril, reports gaps and never imputes missing values. It applies the exact **preview** payment formula: enforce first wait, one payout per peril per IST day, effective daily × tier, remaining 7-day budget and rolling-year limit. A window closing at midnight belongs to the IST day just ended. Weeks are anchored to the hypothetical start; the final partial week is prorated. Prices are locked at each simulated week’s start. This is a retrospective model using today’s terms and exposure estimates, not a forward prediction or a recreation of prices a worker actually paid. A chart is shown only when actual historical aggregates are stored.

Session-authenticated routes are `GET /api/v1/pricing/plans`, `POST /api/v1/pricing/quote`, and `POST /api/v1/pricing/backtest`. Only administrators can write `/api/v1/admin/pricing/plans` or read its revision log and `/api/v1/admin/pricing/watch`. Preview quotes and backtests never write policies, observations, payouts or transactions. The calibration command writes its separate archive collection only, not terms or ledger records.

## Approval needed before weekly terms can renew or settle

**Weekly and rolling-year balances.** The active system reserves against a per-event cap and annual balance on one legacy policy. Add a quote-locked term snapshot at first activation and a stable lineage across renewals. Within the existing reservation transaction check posted **and pending** amounts for the current policy week and the prior 12 calendar months, using event time and indexed ledger records. Apply the waiting period only at first activation. Approve time attribution and migration of open reservations before enabling renewal.

**One peril per IST day.** Keep `hash(policyId, eventId)` for exact replay. Add a separate unique, transactional reservation key for policy lineage, peril and IST date (midnight attributed to the closing window). Decide whether the earliest valid event wins when backfill arrives out of order. Review and retry must not acquire a second daily slot.

**Income cap and tier mapping.** The existing calculation reads a shared three-key multiplier table and does not know declared earnings. Freeze any supplied declared daily earnings with authorization and a retention policy; then apply the 70% cap inside the same settlement transaction. Read the plan’s own tier table (including Plus’s T0 and AQI’s separate two tiers), add tier identifiers to explanations and calculation fields, and use one covered day for these verified windows. None of this is implemented in the legacy payout path without approval.

**Premium debit.** `Transaction.type` permits only `SIMULATED_PAYOUT`, and `payoutId` is required and unique. Add a separate simulated `PREMIUM` debit type or a separate ledger collection; use a unique policy-week key, require policy and quote/version, and never fabricate a payout ID. No premium debit is seeded. Forecast-based waiting is optional and not implemented; forecasts remain advisory only.
