# Weekly pricing, activation and settlement

All policies, debits and credits are simulated. No external money moves. The weekly catalogue is separate from Shift policies. Existing Shift contracts retain their original waiting period, observation-end rule and severity table.

## Using the calculator

Workers open **Benefit calculator** and operators open **Weekly pricing**. Quotes and historical replays are read-only. For activation select one week, zero claim-free weeks, the profile city and matching occupation. Delivery corresponds to two-wheeler delivery, courier to cycle courier and other to a declared four-wheeler cab. These mappings are demo assumptions. Enter daily earnings and confirm the simulated debit. Weekly earnings are optional and used only for affordability. Multiweek prepayment and claim-free discounts are hypothetical scenarios.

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

Per peril, expected weekly loss is the observed or assumed trigger-day frequency divided by 52, multiplied by the season factor, mean paid-tier multiplier and effective daily benefit. Effective daily benefit is the lower of the plan’s amount and 70% of declared daily earnings (if supplied), with the cap floored to paise. All perils share the protected daily amount. The sum of expected losses is a gross estimate before overlap, waiting periods and aggregate limits. Month shares are smoothed toward uniform with a six-trigger-day prior, scaled by 12, and bounded to 0.3–2.5. The quote divides the sum by the target loss ratio, adjusts for occupation, clamps to the plan’s range, multiplies the claim-free and prepay discounts, then rounds once to a whole rupee. The annual-average figure averages the 12 modeled monthly weekly prices after rounding. The affordability check compares against the worker’s declared weekly earnings and suggests a lower-priced preview when one exists. The watch is a reference scenario (two-wheeler delivery, no discounts or declared cap); it highlights technical price above the upper band without changing prices.

Calibration collects weather reanalysis and CAMS PM model data with the [same IST window aggregation](live-weather.md) as ingestion. At least five calendar years are requested with a seven-day archive buffer; at least 95% of that interval must have usable days for a source-derived rate. Missing windows remain missing. A heat day needs all eight blocks to establish a day at risk; frequency and severity use the first qualifying block for that plan so multiple blocks do not count several times. Frequencies use the valid exposure days as the denominator, not invented weather, and model-derived rates can differ from station records. Open-Meteo's free API is for non-commercial use; [history/reanalysis attribution](https://open-meteo.com/en/docs/historical-weather-api) and [CAMS attribution](https://open-meteo.com/en/docs/air-quality-api) apply. Short or insufficient data retain the supplied fallback assumptions, including uniform season and explicitly assumed mean tier weights. The fallback rates are not an estimate of how much Plus’s T0 increases trigger frequency. Reference quote: the fixed Mumbai Standard assumption fixture yields ₹3,000 expected annual loss, ₹57.69/week expected loss, ₹88.76 technical price and **₹89/week** final. A calibrated current quote can differ.

The archive stores one document per city with source, dates, `calibratedAt`, requested years and valid days by peril, plus bounded daily aggregates. Quotes apply the current plan’s bands to those stored windows. The 12-month replay requires credible coverage for every included peril, reports gaps and never imputes missing values. It applies a hypothetical continuous-coverage calculation: enforce first wait, one payout per peril per IST day, effective daily amount times tier, shared daily balance, remaining 7-day budget and rolling-year limit. A window closing at midnight belongs to the IST day just ended. Weeks are anchored to the hypothetical start; the final partial week is prorated. Prices are locked at each simulated week’s start. This is a retrospective model using today’s terms and exposure estimates, not a forward prediction or a recreation of prices a worker actually paid. A chart is shown only when actual historical aggregates are stored.

Session-authenticated routes are `GET /api/v1/pricing/plans`, `POST /api/v1/pricing/quote`, and `POST /api/v1/pricing/backtest`. Only administrators can write `/api/v1/admin/pricing/plans` or read its revision log and `/api/v1/admin/pricing/watch`. Preview quotes and backtests never write policies, observations, payouts or transactions. The calibration command writes its separate archive collection only, not terms or ledger records.

## Purchase and renewal

POST `/api/v1/pricing/activate` with the quote inputs, `version`, `acceptedPaise` and optional `renewWeekly`. The server recalculates the price, validates the profile and rejects stale terms or a final price below expected loss divided by the target loss ratio. A 12-month replay meeting the coverage threshold also blocks purchases when payouts exceed premiums. Missing replay data are disclosed. The checks apply to renewals too. They do not prove solvency.

The policy freezes the plan revision, tier table, self-declared income, income cap, benefit and premium. Each purchase stores a simulated debit in `premiumdebits` keyed by policy and week start. Credits stay in the payout ledger. Only one policy can be active per worker.

Renewal is opt-in. The scheduler checks every 30 seconds during the final five minutes, for up to 52 consecutive weeks. A changed price, version, protected benefit or profile city/occupation stops renewal. A missed renewal expires without backdating. Stop before the final five minutes in **My policies** using `POST /api/v1/pricing/stop-renewal`. Cancellation ends cover immediately without a simulated refund.

## Payout calculation

Require the complete window after the initial wait and a closing instant before cancellation or expiry. Seeded waits are 72, 48 and 24 hours for Lite, Standard and Plus respectively. Continuous renewal preserves the initial start. Rain requires a 24-hour total, heat a three-hour sustained reading and AQI a 24-hour average. Forecasts cannot qualify.

1. Floor the income cap to paise. The protected daily amount is the smaller of this cap and the plan benefit.
2. Select the highest qualifying saved peril tier, including Plus T0. Multiply by basis points and round half up once.
3. Pay the smallest of this amount and remaining daily, per-event, seven-day and rolling 12-calendar-month balances. The per-event ceiling is the lesser of the protected daily amount and weekly limit. Attribute windows to the millisecond before close. Weeks start at activation. Days follow IST.
4. The first authorized qualifying observation consumes the peril/day slot. Include pending and failed reservations in balance checks. A late observation must also fit later rolling windows. Owner writes serialize reservations across policy changes. Replays retain the existing authorization.

For example, Standard with INR 500 daily earnings protects INR 350. Rain T2 pays INR 280. Same-day heat T2 can then pay at most INR 70. Reverse processing can change the split, with the combined total still bounded by INR 350.

## Advisory and exposure

The optional worker advisory sends only dates and daily trigger labels to the private FastAPI endpoint. It fits monthly Bernoulli probabilities with a 30-day annual-rate prior using at least 730 complete days. The latest 365 complete observations form the holdout. Compare Brier scores with the constant baseline. A higher score means worse predictions. Zero observed events do not imply zero future risk. Advisory output cannot modify authorizations.

The admin city report sums the smaller of each active policy's per-event and available annual limits. This simultaneous-event upper bound ignores waits and weekly exhaustion. It is neither a capital model nor a guarantee of funds. Before public use, validate income, coverage geography, archive quality, actual claims, expenses, reserves and catastrophe capacity with qualified reviewers.
