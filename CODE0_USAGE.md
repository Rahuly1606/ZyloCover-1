# Code0 usage — ZyloCover

This file documents planned Code0 activities for the ZyloCover prototype. Each activity targets a specific area of the codebase where cross-file reasoning adds genuine value. No Code0 session has been executed yet; every entry is `PENDING — not run`. Evidence in `docs/evidence/` was produced by the project's normal test and browser tooling.

Code0 is a separate VS Code extension that only the project owner can run. Open the repository root in VS Code, attach the relevant files listed in each activity, and record real responses in your own copy of the record table. Never paste `.env` contents, MongoDB connection strings, demo passwords or provider API keys into a prompt or screenshot.

---

## Activity 1 — Map the end-to-end worker-to-payout flow

**Status:** PENDING — not run.

**Objective.** Produce an accurate call-graph and sequence map for the complete ZyloCover journey so a new contributor can navigate the system without reading every file. The flow starts at account registration, continues through profile, plan draft and activation, then an operator simulation, eligibility evaluation, simulated settlement and the worker dashboard. It must also explain how the `live` provider path reuses the same pipeline via `createProviderIngest`.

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
> 3. Operator simulation (`POST /api/v1/admin/events/simulate`) calling `simulateEvent` in `backend/src/services/events.js`, and the internal provider path via `createProviderIngest` — both converge on the same `ingest` function with different `origin` objects.
> 4. Event lifecycle transitions through `recordReceipt` and `advanceEvent` in `eventPipeline.js`, then `afterVerified` → `runEligibility` → `settleEvent` → `authorizeEvaluation` → `drivePayout`, including the `PAYOUT_CALCULATION`, `TRANSACTIONS`, `NOTIFICATIONS` and `AUDIT_LOG` checkpoints written by `finishEvent`.
> 5. The worker reading the result in `frontend/src/payments/Payouts.tsx` and `frontend/src/eligibility/Evaluations.tsx`.
>
> For every step, name the HTTP route, controller function, service function, MongoDB model/collection and the index or transaction that protects it. Distinguish committed state from in-memory state. Identify the exact join point — `afterVerified` in `eventPipeline.js` — that makes the simulator and the live provider share one pipeline. Call out cross-file couplings that a contributor could break without a TypeScript or schema error.
>
> Finish with: (a) a dependency diagram in text, (b) the five files with the highest fan-in, and (c) three questions the code does not answer that should be checked manually.

**What to verify independently.** Open each cited file and confirm the function name and export exist. Confirm `createProviderIngest` sets `source: 'live'` and never accepts a client-supplied source. Check that the sequence matches `tools/browser/e2e.mjs`. Confirm no claim is made that Code0 ran the app.

**Tests and verification methods.**

```powershell
npm --prefix backend test
npm --prefix frontend test
$env:AI_OFFLINE = '1'
node tools/browser/e2e.mjs
Remove-Item Env:AI_OFFLINE
```

---

## Activity 2 — Review the transactional money path and its invariants

**Status:** PENDING — not run.

**Objective.** Stress-review the deterministic payout path for concurrency and failure handling. Confirm or falsify the project's central claims: one payout per `(policy, event)` pair, no annual-cap overspend under competing events, safe replay, and a recovery path that never silently marks an event paid.

**Relevant files.**
- `backend/src/domain/payout.js` — `payoutKey` (SHA-256 of `policyId:eventId`), `calculatePayout`
- `backend/src/domain/eligibility.js` — seven ordered rules, `evaluatePolicy`
- `backend/src/services/settlement.js` — `settleEvent`, `retryPayout`, `finishEvent`
- `backend/src/services/settlementAuthorization.js` — `authorizeEvaluation`, reservation write, E11000 retry
- `backend/src/services/settlementPosting.js` — `drivePayout`, `post`, `recordFailure`, `MAX_CYCLE_ATTEMPTS = 3`
- `backend/src/services/settlementRecords.js`
- `backend/src/models/Payout.js` — `idempotencyKey` unique index, `{ policyId, eventId }` compound unique index
- `backend/src/models/Policy.js` — `paidPaise`, `reservedPaise`
- `backend/src/models/Transaction.js`
- `backend/src/utils/transaction.js`
- `backend/src/jobs/settlementRecovery.js` — `recoverSettlementBatch`, 30-second interval, batch of 4
- `backend/test/settlement.test.js`, `test/eligibility-store.test.js`, `test/ledger.test.js`

**Suggested Code0 prompt.**

> Review the simulated settlement path as a reliability engineer. Use only the files listed in this activity. Answer these questions with file and line references:
>
> 1. The idempotency key is a SHA-256 hex of `policyId:eventId` produced by `payoutKey` in `domain/payout.js`. Where is this key enforced at the database level? There are two indexes on `Payout` — `idempotencyKey` (unique) and `{ policyId, eventId }` (compound unique). Which one fires first under a concurrent insert, and what does `authorizeEvaluation` do when it catches `err.code === 11000`?
> 2. `authorizeEvaluation` re-runs `evaluatePolicy` inside the reservation transaction with a fresh read of `paidPaise` and `reservedPaise`. Identify every place a balance can be reserved (`reservedPaise += amountPaise`), released, retained on failure, or decremented (`paidPaise += amountPaise`, `reservedPaise -= amountPaise`) in `settlementPosting.js`. What guard prevents `paidPaise + reservedPaise` from exceeding `annualLimitPaise`?
> 3. Under two simultaneous different events competing for one annual limit, which write serializes them? The `Policy.updateOne` in `settlementPosting.js` uses `$expr: { $lte: [{ $add: ['$paidPaise', '$reservedPaise'] }, '$snapshot.terms.annualLimitPaise'] }` — explain why this is the cap guard and what happens if it fails.
> 4. Trace all five payout states — `PENDING`, `PROCESSING`, `PAID`, `FAILED`, `UNDER_REVIEW`. How is each reached? `drivePayout` loops until `PAID`, `UNDER_REVIEW`, or `FAILED` with no `nextRetryAt`. `MAX_CYCLE_ATTEMPTS` is 3. What does `retryPayout` reset, and which states are terminal?
> 5. `recoverSettlementBatch` finds events with `status: { $in: ['VERIFIED', 'FAILED'] }` and `updatedAt < 30 seconds ago`, processes up to 4, and runs every 30 seconds. What does it miss: events stuck at `PROCESSING` (process crash mid-transaction), `UNDER_REVIEW` payouts, and `FAILED` payouts with exhausted retries? Rank findings by severity and distinguish confirmed behavior from assumptions.

**What to verify independently.** Check `Payout` indexes in `backend/src/models/Payout.js`. Confirm the transaction helper starts a driver session and rebuilds documents on retry. Run the concurrency tests rather than trusting the review. Confirm `NEEDS_REVIEW` is not described as fraud and that no branch is described as an automatic denial.

**Tests and verification methods.**

```powershell
npm --prefix backend test -- --test-name-pattern="settlement"
npm --prefix backend test -- --test-name-pattern="eligibility"
npm --prefix backend test -- --test-name-pattern="ledger"
```

---

## Activity 3 — React review of the weekly benefit calculator and operator pricing UI

**Status:** PENDING — not run.

**Objective.** Review the weekly preview screens for correctness, state management and accessibility. Key concerns: the stale-quote guard, form parsing to integer paise without floating-point drift, mutation variable reuse for the backtest, optional earnings fields, and the hard separation between preview and active coverage.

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

**What to verify independently.** Read the code paths before accepting any finding. Run the frontend suite and production build. Use the real browser script against an isolated database and confirm no policy or payout changes after previewing. Check that the required disclaimer — "Illustrative pricing for a technology prototype. Not insurance, not a licensed product. No real money is charged or paid." — is present.

**Tests and verification methods.**

```powershell
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build
node tools/browser/weekly.mjs
```

---

## Activity 4 — Analyze observation ingestion, deduplication and provider resilience

**Status:** PENDING — not run.

**Objective.** Review the Express ingestion contract, the MongoDB natural-key deduplication strategy, and the weather adapter pipeline for failure modes. A change here can silently create duplicate events, drop valid observations, or mislabel model forecast data as station data.

**Relevant files.**
- `backend/src/services/events.js` — `ingest`, `createProviderIngest`, `simulateEvent`, E11000 handler
- `backend/src/validation/events.js` — `observationInput`, `inspectObservation`, canonical vs rejected path
- `backend/src/models/Event.js` — `verified_observation_key` partial unique index (canonical only), `rejected_observation_attempt` partial unique index
- `backend/src/services/eventPipeline.js`
- `backend/src/weather/windows.js`, `http.js`, `openMeteoClient.js`, `openaqClient.js`, `cpcbAqi.js`
- `backend/src/jobs/weatherIngestion.js`, `backend/src/config/weather.js`
- `backend/test/events.test.js`, `test/weather-ingestion.test.js`, `test/weather-windows-http.test.js`, `test/weather-open-meteo.test.js`, `test/weather-air-quality.test.js`

**Suggested Code0 prompt.**

> Analyze the observation ingestion path as a backend reviewer. Use the listed files and reason from the real code:
>
> 1. The canonical event natural key is `{ type, city, windowStart, source }` enforced by the `verified_observation_key` partial unique index (`canonical: true` only). Rejected observations use a SHA-256 `rejectionFingerprint` enforced by `rejected_observation_attempt`. Walk through all four cases: identical replay of a canonical event, changed value for the same window, a plausible-but-rejected observation, and a corrected retry after rejection. Cite the `sameReading` check and the E11000 branch in `ingest`.
> 2. Explain how `timestamp` (the `windowEnd`) becomes `windowStart` via `windowEnd - durationHours * 3_600_000`. Why does the IST window helper use 24 unmodified UTC hourly labels for rain rather than IST midnight boundaries? Identify where missing hourly values are skipped rather than interpolated.
> 3. Trace the weather runner: batching across cities, `Promise.allSettled` isolation, the OpenAQ → CAMS provider fallback in `cpcbAqi.js`, the in-process overlap lock in `weatherIngestion.js`, and the handling of 429/timeout/5xx. Which failures are retried within the run, which are deferred to the next scheduled window, and which skip a city entirely?
> 4. Identify any path where a valid observation could be silently dropped, or a duplicate counted as created. Distinguish confirmed defects from documented limitations (e.g. the overlap lock is per-process, not distributed).
> 5. Propose focused tests for the gaps you find. Do not modify `Event.js`, `events.js` validation, eligibility or settlement code.

**What to verify independently.** Inspect the two partial indexes in `Event.js`. Run the ingestion tests. On a disposable database, run the ingestion job twice for the same window and confirm the second run reports duplicates, not new events. Never point a test run at the hosted demo database while a scheduler is active.

**Tests and verification methods.**

```powershell
npm --prefix backend test -- --test-name-pattern="event"
npm --prefix backend test -- --test-name-pattern="weather"
```

---

## Activity 5 — Diagnose "eligible but not paid" and audit negative-path tests

**Status:** PENDING — not run.

**Objective.** Build an operator-grade diagnostic decision tree for cases where a worker is eligible or believes they should be paid but no simulated credit appears. Then identify which branches are already covered by tests and which are not.

**Relevant files.**
- `backend/src/domain/eligibility.js` — seven rules: `VERIFIED_SUPPORTED`, `ACTIVE_AFTER_WAIT`, `COVERAGE_AREA`, `THRESHOLD_DURATION`, `NO_EXCLUSION`, `AVAILABLE_LIMITS`, `NO_EXISTING_PAYOUT`
- `backend/src/services/eligibility.js` — `runEligibility`, `loadFacts`, `loadEligibilityFacts`
- `backend/src/services/settlement.js` — `settleEvent`, `retryPayout`, `finishEvent`
- `backend/src/services/settlementAuthorization.js` — `authorizeEvaluation`, `notPaid`, `UNDER_REVIEW` path
- `backend/src/services/settlementPosting.js` — `drivePayout`, `MAX_CYCLE_ATTEMPTS = 3`, `recordFailure`
- `backend/src/models/Evaluation.js`, `Payout.js`, `Policy.js`, `Notification.js`
- `backend/src/jobs/settlementRecovery.js`
- `backend/test/eligibility-rules.test.js`, `eligibility-store.test.js`, `settlement.test.js`, `ledger.test.js`

**Suggested Code0 prompt.**

> Act as a debugging lead for this repository. Without editing code, produce a decision tree that explains why a worker can see "eligible" but no simulated payout. Cover at least:
>
> 1. `INELIGIBLE` vs `NEEDS_REVIEW`: `INELIGIBLE` is set when any rule returns `passed === false`; `NEEDS_REVIEW` is set when no rule fails but at least one returns `passed === null`. `NEEDS_REVIEW` creates a `UNDER_REVIEW` payout with `amountPaise: 0` and no reservation. `INELIGIBLE` creates a `NOT_PAID` notification with no payout. Which one reserves money and which does not?
> 2. An `ELIGIBLE` evaluation that cannot be authorized because `paidPaise + reservedPaise` changed between the eligibility scan and the authorization transaction. `authorizeEvaluation` re-runs `evaluatePolicy` inside the transaction with a fresh policy read. If the re-check returns `INELIGIBLE`, `notPaid` is called. Trace this path.
> 3. A payout in each of the five states — `PENDING`, `PROCESSING`, `PAID`, `FAILED`, `UNDER_REVIEW`. How is each reached? What does `retryPayout` reset (`status → PENDING`, `cycleAttempts → 0`, `nextRetryAt → null`, `reasonCode → MANUAL_RETRY`)? Which states are terminal (`PAID`, `UNDER_REVIEW`, `FAILED` with no `nextRetryAt` and exhausted retries)?
> 4. A settlement that never completed: `recoverSettlementBatch` finds events with `status: VERIFIED` or `FAILED` and `updatedAt < 30 seconds ago`. "Stuck at VERIFIED" means `afterVerified` was called but `settleEvent` threw before `finishEvent` committed. What does the recovery job do, and what does it not cover (e.g. `PROCESSING` leaks from a mid-transaction crash)?
> 5. The weekly preview is intentionally separate from the active ledger — preview quotes cannot write to `Payout`, `Transaction` or `Policy`. Confirm the boundary.
>
> For each branch, name the file and function that decides it, the persisted field or record that proves it, and the worker/operator screen that surfaces it. Map each branch to an existing test. List untested branches and propose the smallest tests that would exercise them.

**What to verify independently.** Reproduce at least one branch with the real test fixture or a disposable database before accepting the explanation. Confirm `NEEDS_REVIEW` is not described as fraud and no branch is described as an automatic denial. Check that retry semantics match `settlementPosting.js` and `retryPayout`.

**Tests and verification methods.**

```powershell
npm --prefix backend test
npm --prefix backend test -- --test-name-pattern="settlement"
node tools/browser/e2e.mjs
```

---

## Recording real Code0 usage

Create a private record only after you actually run an activity. Do not paste invented responses, dates or screenshots into the public repository.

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

Guidelines for a truthful record: quote the prompt verbatim if it changed from the suggestion above; distinguish Code0's suggestion from what you accepted; paste real command output; state which claims you verified by reading code versus by running tests; never include credentials, connection strings or private worker data. A rejected or unhelpful response is legitimate usage evidence.

## Scope boundaries

These prompts deliberately exclude the FastAPI service beyond its health and internal-key guard — the current service has no trained models and no prediction endpoints. They also exclude Docker startup, hosted-database connectivity and deployment, because those depend on your environment and must be verified on your machine.

Any recommendation that touches `backend/src/models/Event.js`, `backend/src/validation/events.js`, `backend/src/domain/eligibility.js`, `backend/src/domain/payout.js`, or the settlement services must be treated as a proposal requiring approval and an ADR entry first.
