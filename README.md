# ZyloCover

**Simulated prototype — not insurance.** All premiums, benefits, policies and payouts in this application are fictional. There is no checkout, bank connection or transfer of real money. Use synthetic worker information only.

A delivery rider can lose a working day to heavy rain, heat or severe pollution. ZyloCover demonstrates what an explainable, parametric benefit could look like: an operator records a weather observation, the server evaluates each enrolled policy against its original frozen terms, and the worker receives a simulated credit with a plain-language explanation. Workers never have to trust a number typed into a dashboard.

---

See the [worker and operator release guide](docs/portal-release.md) for coverage balances, the shift planner, support tickets, offline help and verification steps.

## Table of contents

- [Project description and features](#project-description-and-features)
- [Technologies used](#technologies-used)
- [Application architecture](#application-architecture)
- [Business logic — how payments are calculated](#business-logic--how-payments-are-calculated)
- [Quick start (hosted MongoDB, no Docker)](#quick-start-hosted-mongodb-no-docker)
- [Start with local MongoDB (Docker)](#start-with-local-mongodb-docker)
- [Walk through a disruption](#walk-through-a-disruption)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [Further reading](#further-reading)

---

## Project description and features

ZyloCover is a full-stack engineering prototype for a parametric weather benefit platform targeting gig-economy delivery workers in Indian cities. It is not a licensed insurance product and no real money is involved.

**Worker features**
- Cookie-based account registration and login
- Work profile: city, occupation and platform
- Plan marketplace with versioned plan comparisons and a premium breakdown
- Policy draft, activation and cancellation
- Seven-rule eligibility explanation per observation (plain language, not a score)
- Simulated payout dashboard with transaction receipts
- Read/unread notifications for credits, review holds and failed postings
- City-scoped weather conditions history

**Operator/admin features**
- Event simulator: submit rain, heat or AQI observations for any city
- Inspect the full event trace: received → validated → verified → processed
- View per-policy evaluation decisions and grouped outcomes
- Inspect, filter and retry eligible failed payout postings
- Versioned plan editor: create new plan versions or archive plans
- Audit log for all admin actions and state transitions (`/admin/audit`)

**Platform features**
- Duplicate event detection: replaying the same observation returns the same IDs, not a second credit
- Annual cap enforcement: competing events cannot overspend one worker's annual limit
- Snapshotted policy terms: later plan edits never change an active policy's benefit
- Settlement recovery job: resumes interrupted events after a process restart
- Scheduled weather ingestion in local Compose. See [weather configuration](docs/live-weather.md) for hosted mode.
- Weekly Lite, Standard and Plus simulations with explicit activation, optional renewal and shared income limits

---

## Technologies used

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, React Router v6, TanStack Query, Axios, React Hook Form, Zod, Tailwind CSS |
| Backend | Node.js 22, Express, Mongoose, MongoDB transactions, Zod validation |
| Database | MongoDB replica set (Atlas hosted or local single-node) |
| AI service | FastAPI with an on-demand seasonal trigger model |
| Testing | Node test runner (backend), Vitest + jsdom + Testing Library (frontend), pytest + HTTPX (AI), Playwright (E2E) |
| Tooling | node-cron (weather scheduler), Playwright (browser journeys), Docker Compose (optional local stack) |

---

## Application architecture

```text
Worker / operator browser
        │  same-origin /api/v1 — HttpOnly SameSite=Strict session cookie
        ▼
React + TypeScript (Vite dev proxy / nginx in Compose)
        │
        ▼
Express + Mongoose  ──────────────────────────────────────────────────────┐
        │                                                                  │
  routes → controllers → services → domain functions                      │
        │                                                                  │
  record → validate → verify → evaluate saved policy terms                │
        │                                                                  │
  reserve → simulate credit → notify + audit                              │
        │                                                                  │
        └──────────────────────── MongoDB replica set (one member) ───────┘

FastAPI /health and private /advisory (optional, independent of payments)
```

**Backend layout (`backend/src/`)**

```
routes/        HTTP routing only
controllers/   Request parsing, response shaping
services/      Orchestration: events, eligibility, settlement, ledger, audit
domain/        Pure deterministic functions: eligibility rules, payout math, plan terms
models/        Mongoose schemas: User, Plan, Policy, Event, Evaluation, Payout, Transaction, Notification, Audit
jobs/          settlementRecovery — resumes VERIFIED/FAILED events every 30 seconds
config/        Database connection, environment, weather scheduler config
validation/    Zod schemas for all inbound data
```

**Frontend layout (`frontend/src/`)**

```
account/       Auth pages, session management
cover/         Plan marketplace, policy management, admin plan editor
eligibility/   Seven-rule explanation view
payments/      Payout dashboard, transaction ledger
weather/       Event simulator, observation history, forecast
operator/      Audit log
weekly/        Worker benefit calculator, activation and admin pricing
portal/        Shared layout, home dashboard, routes
```

---

## Business logic — how payments are calculated

> All amounts are fictional. No real money is charged or paid at any point.

### Find a work area

Search 7,330 Indian locations by name, common alias or state. Save the actual work area under **Work profile**, then use **72-hour forecast** to check upcoming conditions. [Work area coverage](docs/work-areas.md) explains the GeoNames directory, how local history is collected and when weekly plans are available.

### Weekly protection

Open **Benefit calculator** with a completed worker profile. Select the corresponding occupation and city, enter daily earnings, and calculate a single undiscounted week. Review limits and confirm the simulated debit. **My policies** shows the stored terms and lets you stop renewal. The admin **Weekly pricing** screen shows city exposure and pricing flags. [Weekly rules and assumptions](docs/weekly-pricing.md) describe activation, historical replay and advisory limitations.

### Legacy Shift premium estimation

When a worker requests a quote, the premium is calculated from four integer factors and rounded exactly once:

```
premium = basePremium × occupationFactor × cityFactor × tierFactor
          ─────────────────────────────────────────────────────────
                              1,000,000

Rounded half-up to the nearest paise (never floored).
```

Example for Shift Essential, Mumbai, delivery worker:
- Base premium: ₹120 (12,000 paise)
- Occupation factor: 100% (delivery)
- City factor: 110% (Mumbai)
- Tier factor: 100% (Essential)
- **Final premium: ₹132 (13,200 paise)**

The premium is frozen into the policy snapshot at draft time. Later plan edits do not change it.

### Payout calculation

When a qualifying weather event is verified, the server evaluates every active policy against its frozen terms using seven deterministic rules. For an eligible policy, the simulated benefit is:

```
uncapped benefit = dailyBenefit × severityMultiplier × coveredDays

final payout = min(uncapped benefit, per-event remaining limit, annual remaining limit)
```

Severity bands (from plan data):
| Band | Trigger example (rain) | Multiplier (seeded plans) |
|---|---|---|
| Moderate | ≥ 64.5 mm / 24 h | 100% |
| Severe | ≥ 115.6 mm / 24 h | 150% |
| Extreme | ≥ 204.5 mm / 24 h | 200% |

Example: Shift Essential, moderate rain, 1 covered day:
- Daily benefit: ₹600 (60,000 paise)
- Severity: 100% (moderate)
- Covered days: 1
- **Simulated payout: ₹600 → capped at per-event limit ₹1,800 → ₹600 posted**

All arithmetic uses BigInt to avoid floating-point drift. The result is stored as integer paise.

### The seven eligibility rules

Every policy is evaluated against these rules in order. A single `false` result means `INELIGIBLE`. A `null` (missing data) means `NEEDS_REVIEW`. All seven must pass for `ELIGIBLE`.

| Rule code | What it checks |
|---|---|
| `VERIFIED_SUPPORTED` | Observation is verified, canonical, and its type is covered by the saved plan |
| `ACTIVE_AFTER_WAIT` | Policy is active and the waiting period has ended by the observation window close |
| `COVERAGE_AREA` | Observation city matches the policy's saved work area |
| `THRESHOLD_DURATION` | Reading meets the saved threshold and duration for the event type |
| `NO_EXCLUSION` | Worker's occupation is not in the plan's excluded occupations list |
| `AVAILABLE_LIMITS` | Per-event and annual remaining balances are both above zero at evaluation time |
| `NO_EXISTING_PAYOUT` | No payout record already exists for this policy and event pair |

### Duplicate and concurrency protection

- The idempotency key is a SHA-256 hash of `policyId:eventId`. A unique index on `Payout` enforces one record per pair.
- The reservation (`reservedPaise += amount`) and the posting (`paidPaise += amount`, `reservedPaise -= amount`) are separate MongoDB transactions.
- A `$expr` guard in the posting transaction ensures `paidPaise + reservedPaise ≤ annualLimitPaise` at write time, even under concurrent events.
- Replaying the same observation returns the same event ID and payout ID — no second credit is created.

### Payout states

```
PENDING → PROCESSING → PAID          (normal path)
                     → FAILED        (up to 3 automatic retries, then operator retry)
         → UNDER_REVIEW              (rule ambiguity or advisory flag; reserves nothing)
```

`NEEDS_REVIEW` is not a fraud accusation or an automatic denial. The original evaluation is preserved even if a later balance check finds a different remaining amount.

---

## Quick start (hosted MongoDB, no Docker)

**Requirements:** Node.js 22.12+, a MongoDB Atlas cluster (replica set or transaction-capable sharded cluster), PowerShell.

### Step 1 — Install dependencies

```powershell
npm ci --prefix backend
npm ci --prefix frontend
```

### Step 2 — Configure environment

```powershell
node tools/init-env.mjs --hosted
notepad .env
```

In the root `.env`, set:

```
MONGO_URI=<your Atlas connection string>
MONGO_DB_NAME=zylocover_demo
```

If `JWT_SECRET` or `AI_INTERNAL_KEY` are blank, generate each one:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

### Step 3 — Verify the connection

```powershell
node tools/hosted.mjs check
```

This runs an aborted read-only transaction to confirm topology, TLS and transaction support. It does not seed or modify data.

### Step 4 — Seed demo data (once, on a fresh database only)

```powershell
node tools/hosted.mjs seed --confirm-db zylocover_demo
```

Re-seeding does not reset passwords or restore cancelled policies. Only run this against a fresh, dedicated `zylocover_demo` database.

### Step 5 — Start the app in 3 separate PowerShell terminals

**Terminal 1 — Backend** (start this first, wait for ready)

```powershell
node tools/hosted.mjs backend
```

**Terminal 2 — Frontend**

```powershell
node tools/hosted.mjs frontend
```

**Terminal 3 — AI service (optional)**

```powershell
node tools/hosted.mjs ai
```

Open **http://127.0.0.1:5173**. Get the demo password:

```powershell
node --env-file=.env -p "process.env.DEMO_PASSWORD"
```

| Sign in as | Email | Role |
|---|---|---|
| Operator | `admin@zylo.example` | Run simulations, audit log |
| Mira | `mira@zylo.example` | Mumbai worker, active Shift Essential |
| Dev | `dev@zylo.example` | Delhi courier, active Shift Plus |
| Tara | `tara@zylo.example` | Bengaluru worker, no policy |

### Health check URLs

```
http://127.0.0.1:4000/api/v1/health   ← backend
http://127.0.0.1:5173/healthz          ← frontend
http://127.0.0.1:8000/health           ← AI (if running)
```

---

## Start with local MongoDB (Docker)

With Docker Desktop running Linux containers, Docker Compose v2 and Node.js 22.12+ installed:

```powershell
node tools/init-env.mjs
$env:ENABLE_DEMO_SEED = 'true'  # local Compose demo only
docker compose config --quiet
docker compose up --build --wait
Remove-Item Env:ENABLE_DEMO_SEED
node tools/compose-smoke.mjs
```

Open **http://localhost:5173**. Display the generated password with:

```powershell
node --env-file=.env -p "process.env.DEMO_PASSWORD"
```


---

## Walk through a disruption

Use separate browser profiles (or one regular + one private window) for the worker and admin — tabs in the same profile share a session cookie.

1. Register a new worker, choose **Food delivery** and **Mumbai**, enter a fictional platform and save the profile.
2. In **Plan marketplace**, open **Shift Essential**, request an estimate, create a draft and confirm **Activate simulated policy**. The seeded Essential plan has no waiting period.
3. In the admin window, open **Event simulator**, choose **Mumbai monsoon deluge** and click **Run simulation**.
4. Inspect the source badge, recorded trace steps and grouped decisions.
5. Back on the worker dashboard, click **Refresh dashboard**, open the eligibility explanation, then check the transaction ledger and notification. A fresh Essential policy received **₹900 simulated** in the recorded journey.
6. Click **Duplicate event** in the simulator and replay the identical observation — the same event and credit appear, not a second payment.
7. Try **Below-threshold event** to see a verified reading that does not qualify for a payout.

For a shorter demo, sign in as Mira (Mumbai, active Shift Essential) instead of registering a new worker.

---

## Testing

### Backend unit tests (75 tests)

```powershell
npm --prefix backend test
```

Covers auth, ownership, plan versioning, policy lifecycle, event ingestion, deduplication, all seven eligibility rules, ledger concurrency, settlement idempotency and recovery.

### Frontend unit tests

```powershell
npm --prefix frontend test
npm --prefix frontend run build
```

### AI service tests

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ai\requirements-dev.txt
Push-Location ai
& ..\.venv\Scripts\python.exe -m pytest -q
Pop-Location
```

### Browser E2E (Playwright, Chromium)

Install the browser once:

```powershell
npm ci --prefix tools/browser
npm --prefix tools/browser run install:browser
```

Run the full journey with AI stopped:

```powershell
$env:AI_OFFLINE = '1'
node tools/browser/e2e.mjs
Remove-Item Env:AI_OFFLINE
```

The E2E test verifies: worker registration → profile → policy activation → admin rain event → seven passing rules → ₹900 simulated payout → transaction and notification → identical replay returns same IDs with no second credit.

The browser tests start their own disposable local databases and do not use your hosted `.env`.

### Test results summary (last recorded run)

| Suite | Tests | Pass | Fail |
|---|---|---|---|
| Backend | 75 | 75 | 0 |
| Frontend | 50 | 50 | 0 |
| AI (pytest) | 6 | 6 | 0 |
| Browser E2E | Full journey | Pass | — |

See [TESTING.md](TESTING.md) for full transcripts and evidence.

---

## Known limitations

- **Pricing uncertainty.** The replay can block unsustainable quotes. Missing or sparse archives still permit assumption-based simulations. Self-reported earnings and city readings cannot establish actual income lost.
- **Operational limits.** The local Compose stack passed smoke checks. MongoDB leases coordinate scheduled work, but production failover and multiple simultaneous backend replicas remain unverified.

- **Not a real insurance product.** All money, policies and payouts are fictional simulations. No real funds are charged or transferred.
- **Single-node replica set.** The demo uses one MongoDB member for transaction support. This is not high availability.
- **No public deployment.** The app runs on loopback only. It uses HTTP, unauthenticated local MongoDB and demo credentials — not suitable for any shared or public hosting without a full security redesign.

---

## Further reading

| Document | Contents |
|---|---|
| [DEPLOYMENT.md](DEPLOYMENT.md) | Full native, hosted and Docker setup runbooks |
| [TESTING.md](TESTING.md) | All test transcripts and evidence by phase |
| [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) | Phase gate checklist and all architecture decisions (ADR-001 to ADR-019) |
| [CODE0_USAGE.md](CODE0_USAGE.md) | Five planned Code0 activities: pipeline mapping, money-path review, React UI review, ingestion analysis, and "eligible but not paid" diagnostics — with exact prompts grounded in the real source code |
| [docs/live-weather.md](docs/live-weather.md) | Open-Meteo and OpenAQ ingestion setup, IST window buffering, model vs station sources |
| [docs/weekly-pricing.md](docs/weekly-pricing.md) | Weekly activation, renewals, modeled pricing and archive backtest |

**Screenshots from the running app:**
[desktop landing](docs/screenshots/landing-1440.png) · [mobile landing](docs/screenshots/landing-375.png) · [active policy](docs/screenshots/worker-active-policy.png) · [operator simulation](docs/screenshots/admin-simulated-observation.png) · [rule explanation](docs/screenshots/worker-rule-explanation.png) · [paid dashboard](docs/screenshots/worker-paid-dashboard.png) · [notification](docs/screenshots/worker-notification.png)
