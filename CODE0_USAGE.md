# Code0 usage — ZyloCover

Status: **planning document only.** No Code0 session has been executed or recorded for these activities. Every entry below is `PENDING — not run`. The evidence in `docs/evidence/` was produced by the project's normal test and browser tooling, not by Code0.

Code0 is a separate VS Code extension that only the project owner can run. Open the repository root in VS Code, attach this file's prompts as instructed below, and record real responses in your own copy of the record table. Do not paste `.env`, MongoDB connection strings, demo passwords or provider API keys into a prompt or a screenshot. Do not run Code0 prompts against a database you do not own.

The activities target areas where cross-file reasoning is genuinely useful: the worker-to-payout pipeline, the transactional money path, the weekly preview UI, the provider ingestion adapters, and the diagnostic paths behind "eligible but not paid". Each activity is independent; run them in the order given or pick one.

---

## Activity 1 — Map the end-to-end worker-to-payout flow

**Status:** PENDING — not run.

**Objective.** Build an accurate call-graph and sequence map for the mandatory ZyloCover journey so a new contributor can navigate the system without reading every file first. The flow starts with account registration, continues through profile, plan draft and activation, then an operator simulation, evaluation, simulated settlement and the worker dashboard. It must also explain how the *live* provider path reuses the same pipeline.

**Relevant files.**
- `backend/src/routes/accounts.js`, `coverage.js`, `events.js`, `ledger.js`
- `backend/src/controllers/accounts.js`, `coverage.js`, `events.js`, `ledger.js`
- `backend/src/services/accounts.js`, `plans.js`, `policies.js`, `events.js`, `eventPipeline.js`, `eligibility.js`, `settlement.js`, `settlementAuthorization.js`, `settlementPosting.js`, `settlementRecords.js`, `ledger.js`
- `backend/src/domain/eligibility.js`, `backend/src/domain/payout.js`
- `backend/src/models/Event.js`, `Evaluation.js`, `Policy.js`, `Payout.js`, `Transaction.js`, `Notification.js`, `Audit.js`
- `frontend/src/portal/routes.ts`, `frontend/src/payments/Payouts.tsx`, `frontend/src/eligibility/Evaluations.tsx`, `frontend/src/weather/Simulator.tsx`
- `tools/browser/e2e.mjs`

**Suggested Code0 prompt.**

> Act as a senior engineer onboarding to this repository. Without proposing edits, produce a call-graph and sequence trace for this exact flow:
>
> 1. Worker registration and profile update (`POST /api/v1/auth/register`, `PATCH /api/v1/me/profile`).
> 2. Plan listing, quote, draft and activation (`GET /api/v1/plans`, `POST /api/v1/policies`, `POST /api/v1/policies/:id/activate`).
> 3. Operator simulation (`POST /api/v1/admin/events/simulate`) and internal provider ingestion via `createProviderIngest`.
> 4. Event transitions through `recordReceipt` and `advanceEvent` in `backend/src/services/eventPipeline.js`, then `afterVerified`, eligibility persistence, `settleEvent`, authorization, posting, notification and audit.
> 5. The worker reading the result in `frontend/src/payments/Payouts.tsx` and `frontend/src/eligibility/Evaluations.tsx`.
>
> For every step, name the HTTP route, controller function, service function, MongoDB model/collection and the index or transaction that protects it. Distinguish committed state from in-memory state. Call out the join points that make the simulator and the live provider share one pipeline, and identify cross-file couplings that a contributor could break without a TypeScript or schema error.
>
> Finish with: (a) a dependency diagram in text, (b) five files with the highest fan-in, and (c) three questions the code does not answer that I should check manually.

**Expected engineering insights.** A validated route-to-domain map; clarification that `events.js` owns ingestion identity while `eventPipeline.js` owns lifecycle transitions and post-commit work; confirmation that `afterVerified` is the shared join point for both `simulateEvent` and provider ingestion; the exact boundary where transactions open and close; and a list of implicit links such as unique indexes, trace checkpoints and the recovery job.

**What to verify independently.** Open each cited file and confirm the function name and export actually exist. Confirm that `createProviderIngest` sets `source: 'live'` and never accepts a client-supplied source. Check that the sequence matches `tools/browser/e2e.mjs`. Confirm no claim is made that Code0 ran the app.

**Tests and verification methods.**

```powershell
npm --prefix backend test
npm --prefix frontend test
$env:AI_OFFLINE = '1'
node tools/browser/e2e.mjs
Remove-Item Env:AI_OFFLINE
```

The browser run starts disposable databases and does not use your `.env`. Record only executed output in `TESTING.md` or a new evidence log.

---

## Activity 2 — Review the transactional money path and its invariants

**Status:** PENDING — not run.

**Objective.** Stress-review the deterministic payout path for concurrency and failure handling. The goal is to confirm, or falsify, the project's central claims: one payout per `(policy, event)`, no annual-cap overspend under competing events, safe replay, and a recovery path that never silently marks an event paid. This is a **review and reasoning** activity; any proposed change must be approved before it touches the protected files.

**Relevant files.**
- `backend/src/domain/payout.js` — `payoutKey`, `calculatePayout`
- `backend/src/domain/eligibility.js` — seven ordered rules
- `backend/src/services/settlement.js`, `settlementAuthorization.js`, `settlementPosting.js`, `settlementRecords.js`
- `backend/src/models/Payout.js`, `Policy.js`, `Transaction.js`, `Evaluation.js`
- `backend/src/utils/transaction.js`
- `backend/src/jobs/settlementRecovery.js`
- `backend/test/settlement.test.js`, `test/eligibility-store.test.js`, `test/ledger.test.js`

**Suggested Code0 prompt.**

> Review the simulated settlement path as a reliability engineer. Use only the files listed in this activity. Answer these questions with file and line references:
>
> 1. Where is the unique index that prevents two payouts for the same policy and event? What exactly is the idempotency key, and what inputs produce it?
> 2. Where is eligibility re-read inside the reservation transaction, and how are `paidPaise` and `reservedPaise` updated? Identify every place a balance can be reserved, released, retained on failure, or decremented.
> 3. Under two simultaneous different events competing for one annual limit, which write serializes them? Under a replay of the same event, which read or unique constraint returns the existing payout?
> 4. Trace `FAILED` and `UNDER_REVIEW`: who retries, what is reserved, what does manual admin retry change, and which states are terminal?
> 5. Identify any invariant that is enforced only by application ordering and not by a unique index or transactional read. Rank findings by severity and distinguish confirmed behavior from assumptions you could not confirm from code alone.
>
> Do not edit application code. Propose test cases that would falsify each assumption.

**Expected engineering insights.** A precise account of reservation versus posting; confirmation of where the idempotency key is enforced at the database level; a failure matrix for `PENDING`, `PROCESSING`, `PAID`, `FAILED` and `UNDER_REVIEW`; and a short list of residual risks such as process-local recovery scanning, single-node replica-set assumptions, or review holds that reserve no funds.

**What to verify independently.** Check `Payout` indexes in `backend/src/models/Payout.js`; confirm the transaction helper starts a driver session and rebuilds documents on retry; run the concurrency tests rather than trusting the review. Confirm that no proposal weakens the rule that AI advice may only add a review flag. Any change to the protected files requires explicit approval and a new ADR.

**Tests and verification methods.**

```powershell
npm --prefix backend test -- --test-name-pattern="settlement"
npm --prefix backend test -- --test-name-pattern="eligibility"
npm --prefix backend test -- --test-name-pattern="ledger"
```

If your test runner does not accept `--test-name-pattern` after the npm script, run the full suite and cite the relevant subtest output. Include the real pass/fail counts.

---

## Activity 3 — React review of the weekly benefit calculator and operator pricing UI

**Status:** PENDING — not run.

**Objective.** Review the new weekly preview screens for correctness, state management and accessibility. The most valuable findings will concern the stale-quote guard, form parsing to integer paise, mutation reuse for the backtest, optional earnings fields, and the separation between preview and active coverage.

**Relevant files.**
- `frontend/src/weekly/WorkerBenefitCalculator.tsx`
- `frontend/src/weekly/PreviewQuote.tsx`
- `frontend/src/weekly/AdminWeeklyPricing.tsx`
- `frontend/src/weekly/WeeklyPlanEditor.tsx`
- `frontend/src/weekly/WeeklySheet.tsx`
- `frontend/src/weekly/contracts.ts`
- `frontend/src/api.ts`, `frontend/src/ui.tsx`, `frontend/src/account/session.ts`
- `frontend/src/weekly/weekly.test.tsx`
- `tools/browser/weekly.mjs`

**Suggested Code0 prompt.**

> Review the weekly pricing UI as a senior React reviewer. Focus on `WorkerBenefitCalculator.tsx` and `PreviewQuote.tsx`; use `AdminWeeklyPricing.tsx` only for the shared preview and version editor. Without editing code:
>
> 1. Explain how a quote is requested, how the selected plan and version are tracked, and what happens when the catalogue changes after a quote returns. Is the `stale` check sufficient, and are there states where an old receipt can still be acted on?
> 2. Audit the form-to-payload conversion. Confirm that rupees become integer paise without floating-point drift, that optional daily and weekly earnings are omitted rather than sent as zero, and that optional claim-free weeks cannot bypass validation.
> 3. Inspect the use of `quote.variables` for `replay.mutate`. Identify any case where a backtest could run with inputs that no longer match the visible receipt.
> 4. Review accessibility and failure handling: labels, error announcements, disabled states while a mutation is pending, empty and unavailable states, and keyboard navigation between the comparison, receipt and history sections.
> 5. Produce a ranked findings list. For each finding give a minimal test that would demonstrate the issue without changing production behavior. Do not propose changing the protected settlement or eligibility code.

**Expected engineering insights.** Whether the stale guard covers plan edits and archive actions; whether mutation variables and the rendered receipt can diverge; whether the affordability warning and suggestion are coherent for all inputs; accessibility gaps in the receipt, schedule table and history chart; and which findings are testable in Vitest versus requiring the real browser.

**What to verify independently.** Read the code paths before accepting any finding. Run the frontend suite and production build. Use the real browser script against an isolated database and confirm no policy or payout changes after previewing. Check that the required disclaimer — "Illustrative pricing for a technology prototype. Not insurance, not a licensed product. No real money is charged or paid." — is present.

**Tests and verification methods.**

```powershell
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build
node tools/browser/weekly.mjs
```

`weekly.mjs` needs the Playwright browser installed and starts its own disposable stack. Do not treat a passing unit test with mocked API responses as proof of browser-to-database behavior.

---

## Activity 4 — Analyze observation ingestion, deduplication and provider resilience

**Status:** PENDING — not run.

**Objective.** Review the Express ingestion contract, the MongoDB natural-key strategy, and the weather adapter pipeline for failure modes. This is the area where a change can silently create duplicate events, drop valid observations, or mislabel model data as station data.

**Relevant files.**
- `backend/src/services/events.js` — `ingest`, `createProviderIngest`, `simulateEvent`
- `backend/src/validation/events.js` — `observationInput`, `inspectObservation`
- `backend/src/models/Event.js` — canonical and rejection indexes
- `backend/src/services/eventPipeline.js`
- `backend/src/weather/windows.js`, `http.js`, `openMeteoClient.js`, `openaqClient.js`, `cpcbAqi.js`
- `backend/src/jobs/weatherIngestion.js`, `backend/src/config/weather.js`
- `backend/test/events.test.js`, `test/weather-ingestion.test.js`, `test/weather-windows-http.test.js`, `test/weather-open-meteo.test.js`, `test/weather-air-quality.test.js`

**Suggested Code0 prompt.**

> Analyze the observation ingestion path as a backend reviewer. Use the listed files and reason from the real code:
>
> 1. Describe the natural key for a canonical event and the exact database index that enforces it. What happens on an identical replay, a changed value for the same window, a plausible but rejected observation, and a corrected retry after rejection? Cite the branch that handles a duplicate-key error.
> 2. Explain how `timestamp` becomes `windowStart`, and why the IST window helpers choose 24 unmodified UTC hourly labels for rain. Identify where missing values are skipped rather than interpolated.
> 3. Trace the weather runner: batching, `Promise.allSettled`, provider fallback from OpenAQ to CAMS, the in-process overlap lock, and the handling of 429/timeout/5xx. Which failures are retried, which are deferred, and which skip a city or window?
> 4. Identify any path where a valid observation could be silently dropped, or a duplicate could be counted as created. Distinguish confirmed defects from documented limitations.
> 5. Propose focused tests for the gaps you find. Do not modify the Event model, event validation, eligibility or settlement code.

**Expected engineering insights.** A definitive explanation of canonical versus rejected records and the partial unique indexes; the 30-minute accumulation-edge trade-off; how provider failures are isolated; the boundaries of the overlap lock (per process, not distributed); and where provenance (`providerId`, `source`) is stored and exposed.

**What to verify independently.** Inspect the indexes in `Event.js` and the duplicate-key handler in `events.js`. Run the ingestion tests. On a disposable database, run `ingest:once` twice and compare `created` with `duplicate`. Never point a test run at the hosted demo database while a scheduler is active, and never publish your connection string.

**Tests and verification methods.**

```powershell
npm --prefix backend test -- --test-name-pattern="event"
npm --prefix backend test -- --test-name-pattern="weather"
```

For a controlled real-provider check, use a disposable local replica set and set the weather flags only in that terminal. Record the two summary lines and confirm the second run reports duplicates, not new events. If you use the hosted database, stop the scheduled writer first and follow `docs/live-weather.md`.

---

## Activity 5 — Diagnose "eligible but not paid" and audit negative-path tests

**Status:** PENDING — not run.

**Objective.** Build an operator-grade diagnostic decision tree for cases where a worker is eligible or believes they should be paid, but no simulated credit appears. Then identify which branches are already covered by tests and which are not. This combines debugging with a test-coverage audit and does not require changing behavior.

**Relevant files.**
- `backend/src/domain/eligibility.js`
- `backend/src/services/eligibility.js`
- `backend/src/services/settlement.js`, `settlementAuthorization.js`, `settlementPosting.js`, `settlementRecords.js`
- `backend/src/models/Evaluation.js`, `Payout.js`, `Policy.js`, `Notification.js`
- `backend/src/jobs/settlementRecovery.js`
- `backend/test/eligibility-rules.test.js`, `eligibility-store.test.js`, `settlement.test.js`, `ledger.test.js`
- `docs/weekly-pricing.md` — approved boundary for weekly terms

**Suggested Code0 prompt.**

> Act as a debugging lead for this repository. Without editing code, produce a decision tree that explains why a worker can see "eligible" but no simulated payout. Cover at least:
>
> 1. Evaluation outcome `INELIGIBLE` versus `NEEDS_REVIEW`; which one reserves money and which does not.
> 2. An eligible evaluation that cannot be authorized because the per-event or annual remaining balance changed after the evaluation was stored.
> 3. A payout that is `PENDING`, `PROCESSING`, `FAILED` or `UNDER_REVIEW`; how each state is reached, what the admin retry endpoint changes, and what the worker sees.
> 4. A settlement that never completed; how the recovery job finds it and what "stuck at VERIFIED" means.
> 5. The boundary where the weekly preview is intentionally separate from the active ledger.
>
> For each branch, name the file and function that decides it, the persisted field or record that proves it, and the worker/operator screen that surfaces it. Then map each branch to an existing test. List the untested branches and propose the smallest tests that would exercise them. Do not weaken any protected rule and do not present a hypothesis as confirmed behavior.

**Expected engineering insights.** A clear separation between ineligibility, manual review, cap exhaustion, authorization failure and posting failure; confirmation of what a worker can see versus what an operator can see; and a prioritized list of missing negative-path tests, especially around review holds, exhausted retries and recovery after interruption.

**What to verify independently.** Reproduce at least one branch with the real test fixture or a disposable database before accepting the explanation. Confirm that `NEEDS_REVIEW` is not described as fraud, that no branch is described as an automatic denial, and that retry semantics match `settlementPosting.js` and `retryPayout`. Check that no proposed test changes protected behavior.

**Tests and verification methods.**

```powershell
npm --prefix backend test
npm --prefix backend test -- --test-name-pattern="settlement"
node tools/browser/e2e.mjs
```

Record actual pass/fail counts and the exact command output. If you add tests, keep them in a separate branch and confirm they fail for the intended reason before they pass.

---

## Recording real Code0 usage

Create a private record only after you actually run an activity. The public repository should not contain invented responses, dates or screenshots. For each executed activity, capture:

| Field | Entry |
|---|---|
| Date and Code0 version | PENDING — to be completed after a real run |
| Activity number | PENDING |
| Prompt actually used | PENDING |
| Response summary | PENDING |
| Accepted / rejected suggestions | PENDING |
| Files changed | PENDING |
| Independent verification performed | PENDING |
| Test commands and real results | PENDING |
| Evidence reference | PENDING |

Guidelines for a truthful record: quote the prompt verbatim if it changed; distinguish Code0's suggestion from what you accepted; paste real command output for the commands you ran; state which claims you verified by reading code versus by running tests; and never include credentials, connection strings or private worker data. If an activity produces no change, record that outcome too — a rejected or unhelpful response is legitimate usage evidence.

## Scope boundaries

These prompts deliberately exclude the FastAPI service beyond its health and internal-key guard, because the current service has no trained models and no prediction endpoints. They also exclude Docker startup, hosted-database connectivity and deployment, because those depend on your environment and must be verified on your machine. Any recommendation that touches `backend/src/models/Event.js`, `backend/src/validation/events.js`, `backend/src/domain/eligibility.js`, `backend/src/domain/payout.js`, or the settlement services must be treated as a proposal requiring approval and an ADR first.
