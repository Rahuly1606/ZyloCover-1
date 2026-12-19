# ZyloCover development log

Simulated prototype. A native service check and a Compose run are different pieces of evidence. See TESTING.md for commands and observed results.

## Gate checklist

| Phase | Exit check | State |
|---|---|---|
| 1 | Every service boots and answers readiness | Passed locally and in isolated Docker Compose |
| 2 | Auth, roles and ownership tests | Passed |
| 3 | Components render; responsive check | Passed |
| 4 | Plan and policy tests | Passed |
| 5 | All three observations traverse ingestion | Passed |
| 6 | Every deterministic rule tested | Passed |
| 7 | Payout concurrency and idempotency | Passed |
| 8 | Advisory service and offline behavior | Fitted on four city archives. Offline worker journey passed |
| 9 | Admin flows use persisted data | MongoDB API tests, operator journey and weekly editor checked |
| 10 | Full suites and browser workflow | See the latest run in TESTING.md |
| 11 | Documentation matches the implementation | Weekly and deployment guides updated |

## Current decisions

Weekly activation supersedes the preview-only scope of ADR-018. Existing Shift snapshots keep their saved terms. Weekly terms require complete windows and share a daily cap. The first successful reservation wins when observations arrive out of order. A separate premium debit collection preserves the payout ledger contract.

The 65% modeled target and 100% historical stress cutoff are simulation assumptions. No trained model changes amounts or eligibility. Scheduled workers use renewable MongoDB leases in addition to transactional idempotency. Deployment remains local.

## Earlier decisions

**ADR-001 — Native evidence is not Compose evidence.** Context: the build host has Node and Python, but neither Docker nor mongod on PATH. Decision: provide Compose and a native integration harness using `mongodb-memory-server-core` (dev-only, launches an actual MongoDB binary, not an emulator). Alternative: mock persistence or claim Compose success from YAML parsing. Consequence: transaction and HTTP checks can run here; container build, networking and boot remain separate acceptance tests.

**ADR-002 — One private replica-set member for the demo.** Context: successful payment simulation updates more than one collection and different events share an annual budget. Decision: use a Mongo replica set for atomic multi-document writes; no public database or AI port in Compose. Alternative: distributed single-document reconciliation. Consequence: simpler consistency model, not high availability. The no-auth DB is suitable only inside this isolated, local, synthetic demo; never connect personal worker data.

**ADR-003 — Same-origin browser API.** Context: the client needs an API without an embedded deployment URL. Decision: Vite proxies `/api` natively and nginx proxies it in Compose; only the loopback web port is published. Alternative: separately exposed API and cross-origin cookies. Consequence: fewer browser trust boundaries, and UI can distinguish unavailable data from zero observations. The backend still checks origins itself.

**ADR-004 — Resolve audit findings before building on dependencies.** Context: the first production npm audits reported issues in the initially selected dependency lines. Decision: upgrade Mongoose, Zod, React Router and the form adapter to compatible reviewed majors and re-run checks, rather than suppress findings. Consequence: reproducibility via locks; audit results only describe the time of the check. PostCSS/Autoprefixer and the Vite React plugin build Tailwind/JSX; resolver adapter connects RHF to Zod; jsdom/jest-dom and Supertest exercise components and HTTP in tests. Uvicorn serves the internal ASGI app; HTTPX drives its tests. No third-party payment SDK.

**ADR-005 — Revocable, cookie-only sessions.** Context: shared devices and browser script exposure. Decision: a 15-minute HttpOnly, SameSite=Strict JWT cookie carries a version, not trusted roles; read the user record on each request. Logout and disabling revoke sessions. Alternative: browser-stored bearer tokens and refresh rotation. Consequence: expiry requires login; HTTPS/Secure cookies are mandatory beyond loopback.

**ADR-006 — Local-only seed with reserved identities.** Context: repeatable demos must never change a real account. Decision: a guarded seed uses fixed fixture IDs, a transaction and a generated password in ignored local configuration. Alternative: fixed public password and update-by-email. Consequence: collisions fail closed and reruns preserve existing credentials.

**ADR-007 — A shift record, not a live feed, on the public page.** Context: claims about current weather must be sourced. Decision: make the hero a labeled illustration and route authenticated data through same-origin queries. Alternative: a fictitious weather dashboard. Consequence: the landing works without credentials and cannot be mistaken for real observations. See [design notes](docs/design-notes.md). Playwright is the browser-only QA dependency, separate from the production app.

**ADR-008 — Snapshot terms once, settle in integer paise.** Context: plan prices and benefits change. Decision: quote from the stored profile, round once, and freeze plan, location and premium when drafting. One active cover is enforced by a partial unique index; an insured interval is half-open, at most 365 days. Alternative: reprice against a mutable plan or renew automatically. Consequence: history is reproducible; no stacking or renewal. Driver-managed transactions rebuild documents on retries rather than reusing aborted Mongoose state.

**ADR-009 — Verify the reading before comparing it to any policy.** Context: two enrolled workers can hold different threshold versions. Decision: record source and aggregation on ingestion; rain means a 24-hour total, sustained means the minimum across consecutive hours, and averaged AQI must use an actual 24-hour CPCB reading. A below-threshold observation is still valid evidence. Reject conflicting natural-key payloads; store rejected attempts separately so they cannot block corrections. Alternative: make the simulator decide payouts. Consequence: one downstream pipeline serves both sources.

**ADR-010 — Keep the original seven-rule explanation.** Context: later replays and balance changes would otherwise rewrite why the worker originally qualified. Decision: evaluate historical activity at the observation close, capture every named rule and source in a unique policy/event record, and keep missing evidence or multi-source conflicts for human review. Compare other cities in bounded batches to retain out-of-area explanations. Alternative: overwrite decisions or use a probabilistic approval. Consequence: deterministic, replayable history; the all-candidate sweep is intended for a small local demonstration, not nationwide scale.

**ADR-011 — Reserve and post as separate durable actions.** Context: parallel events spend one allowance, and a retry must not calculate a new credit. Decision: use policy balance writes in replica-set transactions, a unique SHA-256 policy/event authorization, one ledger row per payout and deduplicated notifications. Recheck rules before reservation; after a failure retry only that reservation. Review holds reserve nothing; terminal posting failures retain their reservation until retried. Alternative: independent inserts after a balance read. Consequence: recoverable simulation without double-spend; money never leaves MongoDB.

**ADR-012 — Preserve the P0 tier gate.** Context: the native application works but a Compose v2 startup attempt stopped before image creation because there is no Docker engine. Decision: provide a read-only host-side smoke check and keep container acceptance outstanding. Alternative: equate native results or `compose config` with container readiness. Consequence: P1 remains gated unless the developer verifies Compose or explicitly changes the sequencing.

**ADR-013 — Only sell simulated terms the source can measure.** Context: a review found the plan editor accepted shorter rain windows than ingestion supports. Decision: rain uses a 24-hour accumulation, so its duration is fixed in the editor and rejected if changed at the API. Rain threshold and severity values remain editable; sustained heat and pollution durations remain plan data. Alternative: invent totals from incomplete readings. Consequence: the contract matches what the simulator and rule engine can verify.

## Operator handoff — Docker verification first

The developer chose to keep the P0 gate rather than begin P1 on the native stack. The native exit checks for phases 1–7 have passed; the Compose CLI validated the file, but no Docker engine was available for its startup attempt. Phases 8–11, Code0 prompts/usage templates, and P2 polish remain pending. No Code0 session or deployment is claimed. Follow [the Docker runbook](DEPLOYMENT.md#docker-desktop-on-windows), then return `docker compose ps -a` and `node tools/compose-smoke.mjs` output (or the first failing command/error). Do not include `.env`, passwords or expanded Compose configuration.

## Hosted MongoDB refactor

**ADR-014 — Explicit, verified database targets.** Context: a managed MongoDB URI often leaves the database path empty, but ZyloCover must never silently write to the driver’s default database. Decision: use the MongoDB connection-string parser (shared with Mongoose's native driver) and require a safe database name in `MONGO_URI` or `MONGO_DB_NAME`; reject disagreement, require verified TLS for hosted connections, and check for a session-capable replica set or mongos. The read-only preflight runs an aborted transaction without loading app models or indexes. Alternative: string-split the URI or disable transactions. Consequence: existing atomicity guarantees are preserved; cluster permissions, network access and transaction support must be checked at the target.

**ADR-015 — Separate local app processes from the database and seed lifecycle.** Context: the developer wants to use hosted MongoDB without running `mongod` locally. Decision: start each process separately with `tools/hosted.mjs`, and provide a separate app-only Compose file. Only the backend and explicit seed receive Mongo credentials; the AI service receives only its internal key; the frontend does not load the root `.env`. The hosted seed requires explicit confirmation and a database named `zylocover_demo`, and never resets fixtures on a repeat. Alternative: start a Mongo container or auto-seed the supplied URI. Consequence: a fresh hosted database is empty until configured deliberately. Local Compose remains available and the native test harness always uses a disposable loopback database. No hosted deployment or Docker boot is claimed by this refactor; the gate remains open.

## External weather and weekly pricing task

**ADR-016 — Keep the original observation and settlement contracts.** Context: the event accepts a UTC window end and derives its start from duration; canonical identity is type, city, start and source. Decision: internal ingestion supplies provider ID only; sourced observations are restricted to buffered IST tumbling windows with no missing-value fabrication. Chennai is registered centrally without changing the event schema or validator source. Old plan versions may have no Chennai factor and do not invent a quote. Consequence: stable replays are duplicates; changed evidence is a conflict. UTC model rainfall bins shift the true accumulation edges 30 minutes early and a heat spell can straddle a block. See [the live-weather runbook](docs/live-weather.md).

**ADR-017 — Station first, model fallback, forecasts separate.** Context: station coverage varies and the top CPCB breakpoint is open-ended. Decision: use OpenAQ station medians with per-pollutant completeness, fall back per city/window to CAMS, label PM-only and document the assumed severe-band cap. Forecasts use a separate read-only cache. Alternative: fill missing readings or send forecasts through the event pipeline. Consequence: provenance remains visible and forecasts do not trigger payouts. The opted-in cron has one configured leader, not cross-process election.

**ADR-018 — Weekly proposals are a separate versioned catalogue.** Context: the current snapshot locks price at draft and the existing payment path has three shared tiers, no week/day/income counters and a credit-only ledger. Decision: use plan-specific band data and settings in an authenticated preview, never route these plans into policy activation. The preview takes a 70% declared-income cap, uses rounded paise benefits, and reports affordability and upper-band cap pressure without repricing. Alternative: retrofit the protected paths or advertise a weekly policy with legacy settlement. Consequence: no activation lock or premium debit; approval and atomic ledger changes are required before these terms can settle.

**ADR-019 — Calibrate by exposure, preserve missing data.** Context: the free weather archive and CAMS India history have different coverage. Decision: keep actual daily aggregates, read rates against versioned thresholds, use the first qualifying heat block per day, and surface explicit fallbacks when five-year exposure is insufficient. A separate 12-month, same-formula hypothetical replay reports missing windows, term-locked weekly quotes and simulated credits; it writes nothing to the payout ledger. Alternative: extrapolate sparse history or populate an empty chart with assumed triggers. Consequence: calculations stay inspectable and an unavailable archive produces an unavailable result.
