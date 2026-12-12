# ZyloCover

**Simulated prototype — not insurance.** All premiums, benefits, policies and payouts in this application are fictional. There is no checkout, bank connection or transfer of real money. Use synthetic worker information only.

A delivery rider can lose a working day to heavy rain, heat or severe pollution. ZyloCover demonstrates what an explainable, parametric benefit could look like: an operator records an observation, the server evaluates each enrolled policy against its original terms, and the worker receives a simulated credit or an explanation. Workers never have to trust a number typed into a dashboard.

**Checkpoint:** The core worker-to-payout journey has run in Chromium against Express and a real MongoDB replica set, including a run with the Python service stopped. It is not a claim of a completed P1 product, container deployment or public launch. See [the test record](TESTING.md) and [the phase checklist and decisions](DEVELOPMENT_LOG.md).

## Quick start (hosted MongoDB, no Docker)

**Requirements:** Node.js 22.12+, a MongoDB Atlas cluster, PowerShell.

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

### Step 4 — Seed demo data (once, on a fresh database only)

```powershell
node tools/hosted.mjs seed --confirm-db zylocover_demo
```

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

## Use your hosted MongoDB URL

Use the [hosted MongoDB runbook](DEPLOYMENT.md#hosted-mongodb-separate-powershell-terminals) to start the backend, frontend and optional AI in separate PowerShell terminals. Put the connection string only in the ignored root `.env`, then run `node tools/hosted.mjs check`. Starting the app never seeds hosted MongoDB. If you want the demo admin and plans, seed only a fresh, dedicated `zylocover_demo` database using the explicit confirmation in the runbook. [Hosted Compose](DEPLOYMENT.md#hosted-mongodb-with-docker-desktop) starts only app containers; it does not start a second MongoDB.

For the optional data jobs and weekly preview seeds, see [external weather](docs/live-weather.md) and [weekly pricing](docs/weekly-pricing.md). Both write jobs are off until explicitly enabled.

## Start the demo with local MongoDB

With Docker Desktop running Linux containers, Docker Compose v2 and Node.js 22.12+ installed, open PowerShell in this project's root:

```powershell
node tools/init-env.mjs
docker compose config --quiet
docker compose up --build --wait
node tools/compose-smoke.mjs
```

Open **http://localhost:5173**. The initializer creates an ignored `.env` with independent random secrets and a demo-only password; it does not overwrite an existing file. Compose v2 validated the configuration. The attempt to start it stopped before building images because no Docker engine was available. **Container startup and seeding are not verified.** A native smoke test cannot verify the images or Compose networking. For a tested path without Docker, see the [native setup](DEPLOYMENT.md#native-demo-without-docker).

| Sign in as | Demo email | Fresh-seed state |
|---|---|---|
| Operator | `admin@zylo.example` | Can run simulations and inspect payout processing |
| Mira | `mira@zylo.example` | Mumbai delivery worker, active Shift Essential |
| Dev | `dev@zylo.example` | Delhi courier, active Shift Plus |
| Tara | `tara@zylo.example` | Bengaluru worker, no seeded policy |

For Compose, **only in a private terminal**, display the generated password with `node --env-file=.env -p "process.env.DEMO_PASSWORD"`. All four fictional accounts share that local password. Re-seeding does not reset an account's password or restore cancelled policies. The temporary native demo uses a separate password per run, displayed only when explicitly requested.

## Walk through a disruption

Use separate browser profiles, or one regular and one private window, for the worker and admin. Tabs in the same browser profile share a session cookie. Register a new worker, choose **Food delivery** and **Mumbai**, enter a fictional platform and save the profile. In **Plan marketplace**, open **Shift Essential**, request an estimate, create a draft and confirm **Activate simulated policy**. The seed version of this plan has no waiting period. For a shorter demo, sign in as Mira instead.

In the other window, sign in as the operator. Open **Event simulator**, choose **Mumbai monsoon deluge** and select **Run simulation** after activation. Inspect the source badge, recorded steps and grouped decisions. Back on the worker's overview, select **Refresh dashboard**, open the eligibility explanation, then check the transaction ledger and notification. A fresh Essential policy in the recorded browser journey received **₹900 simulated**. A policy with different terms, a waiting period or a depleted limit need not get the same result.

Choose **Duplicate event** in the simulator and replay the identical observation. The same event and credit should appear, not a second payment. The [recorded E2E](docs/evidence/phase07-e2e-offline.log) checked IDs and balances, not just a success message. Try **Below-threshold event** to see a verified reading that does not qualify for a payout.

## What is implemented

Workers have cookie-based accounts, a work profile, versioned plan comparisons, a premium breakdown, policy activation/cancellation, city-scoped conditions, seven-rule explanations, simulated payouts, transaction receipts and read/unread notifications. Administrators can version or archive plans, submit rain/heat/CPCB AQI observations, inspect the event trace and evaluations, and inspect or retry eligible failed postings. Admin actions and state transitions are persisted; operators can inspect and filter them in **Audit log** (`/admin/audit`) or via `/api/v1/admin/audit`. The API enforces roles and ownership independently of the UI.

Money is stored as integer paise. Estimation uses base premium × occupation factor × city factor × tier factor, rounded once. Settlement uses the lower of daily benefit × severity multiplier × covered days, the per-event limit and the available annual balance, accounting for existing reservations. A unique policy/event key, a reservation and a MongoDB transaction prevent duplicate credits and competing events from overspending the same limit. A `NEEDS_REVIEW` case is not a fraud accusation or an automatic denial. The original evaluation is kept even if settlement later finds a different remaining balance.

Illustrative seeded triggers are **64.5 mm of rain in 24 hours**, **42 °C sustained for 3 hours**, and **CPCB AQI 401 sustained for 3 hours or a qualifying 24-hour average**. Thresholds, durations and severity bands come from plan data. Snapshotting protects existing policies from later plan edits. An observation has its own `source`; a `live` observation would still only ever generate *simulated* money. The simulator and opted-in external ingestion both use the original settlement pipeline. [External weather setup](docs/live-weather.md) explains model versus station sources, buffered IST windows and the advisory-only 72-hour forecast. [Weekly pricing and benefits](docs/weekly-pricing.md) explains the proposed Lite, Standard and Plus plans, modeled prices and archive backtest. These previews are not enrollable and cannot write to the legacy ledger. The FastAPI service remains health-only and untrained.

## How the pieces connect

```text
Worker / operator browser
        │  same-origin /api/v1; HttpOnly session cookie
        ▼
React + TypeScript ── Vite dev proxy or nginx ── Express + Mongoose
                                                  │
                record → validate → verify → evaluate saved policy terms
                                                  │
                             reserve → simulate credit → notify + audit
                                                  │
                                    MongoDB replica set (one member)

FastAPI /health is internal; it is not a dependency of the payment path.
```

`frontend/src/` contains the public site, shared UI, account and portal layouts, and the `cover`, `weather`, `eligibility` and `payments` views. React Router, TanStack Query, Axios, React Hook Form, Zod and Tailwind handle navigation, data, forms and styling. `backend/src/` separates routes, controllers, services, deterministic domain functions, schemas, middleware and recovery jobs. `ai/app/` contains the FastAPI service and internal-key guard. `tools/` contains local launch and verification scripts; `tools/browser/` contains the Playwright journeys. `compose.yaml` defines the local stack; `docs/evidence/` and `docs/screenshots/` contain observed results.

## Verification and screenshots

After the native install described in [DEPLOYMENT.md](DEPLOYMENT.md), run `npm --prefix backend test`, `npm --prefix frontend test`, `node tools/native-smoke.mjs` and `node tools/browser/e2e.mjs`. The Python command is `python -m pytest -q` from `ai/` using the prepared virtual environment. Use `AI_OFFLINE=1` for the browser outage case (PowerShell: `$env:AI_OFFLINE='1'`). The browser tests start fresh local databases; they do **not** use your demo volume. [TESTING.md](TESTING.md) distinguishes native checks, fixtures and pending Docker checks.

Real captures from the running native app: [desktop landing](docs/screenshots/landing-1440.png), [mobile landing](docs/screenshots/landing-375.png), [active policy](docs/screenshots/worker-active-policy.png), [operator simulation](docs/screenshots/admin-simulated-observation.png), [rule explanation](docs/screenshots/worker-rule-explanation.png), [paid worker dashboard](docs/screenshots/worker-paid-dashboard.png) and [notification](docs/screenshots/worker-notification.png). The browser capture masks account identifiers. No public deployment or Code0 run is claimed.
