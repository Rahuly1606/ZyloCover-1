# Verification record

## Expanded work areas

The [directory and browser checks](docs/work-areas.md) cover name resolution, coordinate validation, per-city forecasts, saved profiles, activation restrictions and live provider samples. The original four-city verification below describes the earlier release.

## Weekly integration and local release checks

See [the weekly verification record](docs/weekly-verification.md) for the current Docker, advisory, browser and pricing results. The following sections describe earlier runs.

## Historical evidence

Only executed commands are reported as results. The evidence directory holds transcripts; snippets below are excerpts, not reconstructed success messages. Native checks use a fresh local replica set with a real `mongod`, not a substitute database. The Compose CLI validated the configuration and attempted startup; no Docker engine was available, so no container ran. No deployment was performed.

## Phase 1 — native simultaneous boot

```text
$ node tools/native-smoke.mjs
MongoDB + API: 200 and readiness assertion passed
Vite: 200 and readiness assertion passed
Frontend proxy to API: 200 and readiness assertion passed
FastAPI: 200 and readiness assertion passed
Browser entry HTML: 200; React mount present
Native stack smoke PASS (not a Docker Compose test)
```

Production npm audit: see [before / after transcript](docs/evidence/phase01-npm.log). Initial findings were not suppressed; dependency majors were changed and the checks rerun. Python scaffold transcript: [pytest](docs/evidence/phase01-pytest.log). `docker compose version` exited 127 (`docker: command not found`). YAML parsing is not a Compose boot.

## Phase 2 — auth, ownership and seed

`cd backend && npm test` (full [transcript](docs/evidence/phase02-backend.log)):

```text
1..19
# tests 19
# suites 0
# pass 19
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 10815.5682
```

The [first run](docs/evidence/phase02-initial-failure.log) exposed premature collection setup. Startup now waits for indexes after connecting. Seed replay and conflict refusal were also exercised against MongoDB.

## Phase 3 — integrated frontend and responsive browser

[Full run](docs/evidence/phase03-integrated.log); the production build emitted non-fatal size and annotation warnings.

```text
$ node tools/browser/check-responsive.mjs
MongoDB + API: 200 and readiness assertion passed
Vite: 200 and readiness assertion passed
Frontend proxy to API: 200 and readiness assertion passed
FastAPI: 200 and readiness assertion passed
375x812: visible disclaimer, no horizontal overflow, navigated to /login and found password form
768x1024: visible disclaimer, no horizontal overflow, navigated to /login and found password form
1440x900: visible disclaimer, no horizontal overflow, navigated to /login and found password form
```

## Phase 4 — versioned plans and policy terms

Policy tests ran against MongoDB. See also the [frontend checks](docs/evidence/phase04-ui.log) and [initial retry failure](docs/evidence/phase04-initial-failure.log). [Command transcript](docs/evidence/zylo-phase04-policy.log).

```text
$ cd backend && npm run lint && npm run format:check && npm test
# tests 28
# pass 28
# fail 0
# skipped 0
```

## Phase 5 — source-locked observations

Includes real DB concurrency checks. [Chromium scenario trace](docs/evidence/phase05-browser.log), [UI tests](docs/evidence/phase05-ui.log). [Command transcript](docs/evidence/zylo-phase05-events.log).

```text
$ npm run lint
$ npm run format:check
$ npm test
# tests 38
# pass 38
# fail 0
# skipped 0
```

## Phase 6 — deterministic decision records

The pure rule suite and real DB replay/ownership tests ran. [UI tests](docs/evidence/phase06-ui.log); [initial fixture failure](docs/evidence/phase06-initial-failure.log). [Command transcript](docs/evidence/zylo-phase06-eligibility.log).

```text
$ npm run lint
$ npm run format:check
$ npm test
# tests 53
# pass 53
# fail 0
# skipped 0
```

## Phase 7 — ledger, cap contention and complete native browser journey

Combined backend suite; [UI checks](docs/evidence/phase07-ui.log). The [initial browser run](docs/evidence/phase07-initial-browser.log) stopped before the payout route landed. The [passing full offline E2E](docs/evidence/phase07-e2e-offline.log) is a separate executed run. The [initial backend failure](docs/evidence/phase07-initial-failure.log) preceded a Mongoose hydration fix. [Command transcript](docs/evidence/zylo-phase07-settle.log).

```text
$ npm run lint
$ npm run format:check
$ npm test
# tests 65
# pass 65
# fail 0
# skipped 0
```

### Full native browser run with AI stopped

```text
$ AI_OFFLINE=1 node tools/browser/e2e.mjs
MongoDB + API: 200 and readiness assertion passed
Vite: 200 and readiness assertion passed
Frontend proxy to API: 200 and readiness assertion passed
Local simulated demo accounts: 4 inserted; 0 unchanged.
E2E: new worker registered and completed Mumbai delivery profile through the browser
E2E: server quote matched frozen premium; worker confirmed active Shift Essential policy
E2E: admin submitted a qualifying simulated rain event; worker saw seven saved passing rules
E2E: dashboard and portal show 90000 paise simulated; receipt, ledger credit and worker notification linked
E2E: identical replay retained the same event, payout, transaction and notification IDs; no additional debit or credit
E2E PASS (AI service stopped; real Chromium, Express and MongoDB)
```

## P0 acceptance boundary

[Compose v2 transcript](docs/evidence/p0-compose.log): `config --quiet` exited 0, but `up --build --wait` exited 1 because the daemon was unavailable. No container startup or in-container seed is claimed. The read-only `tools/compose-smoke.mjs` must pass on a Docker host. See [the operator audit browser check](docs/evidence/p0-audit.log) and [native demo launcher checks](docs/evidence/p0-native-demo.log).

### Reviewed checkpoint rerun

Review found that the plan editor could advertise a shorter rainfall duration than the ingestion contract. The corrected API rejects such a plan; the editor displays the fixed 24-hour window. After the fix the [full native rerun](docs/evidence/p0-reviewed.log) reported:

```text
# tests 66
# pass 66
# fail 0
Tests  50 passed (50)
6 passed, 1 warning in 0.53s
E2E PASS (AI service stopped; real Chromium, Express and MongoDB)
```

## Hosted MongoDB refactor

The connection string parser, target selection, TLS policy and seed guards were checked using synthetic configuration. The transaction preflight and earlier backend write paths ran against disposable MongoDB 7.0.24 replica sets. The user’s `.env` was not loaded and their hosted database was not contacted.

The [backend transcript](docs/evidence/hosted-backend.log) contains `npm --prefix backend run lint`, `npm --prefix backend run format:check` and `npm --prefix backend test`:

```text
# tests 75
# pass 75
# fail 0
# skipped 0
```

The [launcher transcript](docs/evidence/hosted-launcher.log) contains `node --test tools/init-env.test.mjs tools/hosted.test.mjs`, including real Vite and FastAPI loopback checks:

```text
# tests 11
# pass 11
# fail 0
# skipped 0
```

The [Chromium regression](docs/evidence/hosted-browser-regression.log) exercised the ₹900 simulated payout and identical replay with AI stopped and synthetic stale hosted variables in the parent shell. The server used the local disposable database. The [Compose transcript](docs/evidence/hosted-compose.log) records successful `config --quiet` on both files and verifies that the hosted default lists only `ai`, `backend` and `frontend`. Neither container startup nor an Atlas connection was tested. See [DEPLOYMENT.md](DEPLOYMENT.md#hosted-mongodb-separate-powershell-terminals) to verify from the intended host using `node tools/hosted.mjs check` and, for containers, `node tools/compose-smoke.mjs --hosted`.

## Part A — real-data ingestion

[Backend suite](docs/evidence/weather-backend.log): 106 passed, 0 failed. [Frontend suite and build](docs/evidence/weather-frontend.log): 53 passed, 0 failed, production build passed. [Python suite](docs/evidence/weather-pytest.log): 6 passed. [Launcher suite](docs/evidence/weather-launchers.log): 11 passed. The [original browser payout journey](docs/evidence/weather-e2e.log) passed with AI stopped. Unit and provider-failure integration tests stubbed fetch; the [`source: live` DB pipeline test](docs/evidence/weather-integration.log) uses synthetic provider fixtures, not real station data.

On a disposable replica set with real Open-Meteo Weather/CAMS responses, `npm --prefix backend run ingest:once` exited 0 both times. The [raw CLI output and real DB counts](docs/evidence/weather-live.log) show 24 new rows, then 24 duplicates and zero new rows. All four cities have 2 each of rain, heat and AQI. A Mumbai observation of 0 mm at `2026-12-10T18:30:00.000Z` was `INELIGIBLE` and had no payout. An [earlier smoke attempt](docs/evidence/weather-live-first-attempt.log) completed the first pass but the second child reported a DB startup failure; the recorded successful rerun uses asynchronous child processes. Neither run used a hosted user database or OpenAQ API key. OpenAQ tests mock v3 transport.

## Part B — weekly calculator and historical calibration

The [full backend run](docs/evidence/weather-pricing-backend.log) reported `# tests 135`, `# pass 135`, `# fail 0`, `# skipped 0`. The [frontend run](docs/evidence/weather-pricing-frontend.log) reported `Tests  61 passed (61)` and a production build. The [regression run](docs/evidence/weather-pricing-regressions.log) recorded 11 launcher tests, 6 Python tests (one dependency warning) and a passing original Chromium policy-to-payout flow with AI stopped. These automated tests use isolated databases and do not fetch from the public providers. The separate [real Chromium weekly check](docs/evidence/pricing-browser.log) used the actual Express API and MongoDB: it verified the worker quote and no-archive state, confirmed no policy/payout mutation, and opened the operator loss-ratio watch and editor.

The [math fixture transcript](docs/evidence/pricing-fixture.log) includes the ₹3,000 expected annual loss → ₹57.69 weekly expected loss → ₹88.76 technical price → ₹89 whole-rupee quote. It uses the supplied Mumbai assumptions, not the archived price.

On a fresh disposable replica set, the [actual public archive calibration](docs/evidence/pricing-calibration.log) printed `{"event":"pricing.calibration.summary","updatedCities":4,"retainedCities":0,"mode":"illustrative"}` and returned `Calibration command exit=0`. Below are Standard's days/year (rounded to two decimals) versus the supplied placeholder; AQI stays an assumption because 1,583 of 1,826 days (86.7%) missed the 95% cutoff. The last 12 months of this archive had 365 valid days per peril in all four cities and supported the preview replay. For Mumbai, that example produced ₹1,600 in hypothetical benefits versus ₹2,504.71 in modeled premiums. In the isolated check it created zero observations, payouts or ledger entries.

```text
Mumbai     rain  6.00 vs    9  open-meteo-archive   1826 valid days
Mumbai     heat  0.00 vs  0.5  open-meteo-archive   1826 valid days
Mumbai     aqi   0.50 vs  0.5  assumption           1583 valid days
Delhi      rain  0.60 vs    2  open-meteo-archive   1826 valid days
Delhi      heat  9.60 vs   12  open-meteo-archive   1826 valid days
Delhi      aqi   8.00 vs    8  assumption           1583 valid days
Bengaluru  rain  0.00 vs    3  open-meteo-archive   1826 valid days
Bengaluru  heat  0.00 vs    0  open-meteo-archive   1826 valid days
Bengaluru  aqi   0.00 vs    0  assumption           1583 valid days
Chennai    rain  2.00 vs    6  open-meteo-archive   1826 valid days
Chennai    heat  0.00 vs    3  open-meteo-archive   1826 valid days
Chennai    aqi   0.00 vs    0  assumption           1583 valid days
```

[Diff and protected-file check](docs/evidence/weather-pricing-diff.log) used a temporary Git snapshot because the selected folder is not a Git working tree. No Git metadata was added there. All 14 listed Event, validation, eligibility, and settlement/ledger source files remained byte-identical. [Static Compose check](docs/evidence/weather-pricing-config.log) checked credential scoping, not container boot.
