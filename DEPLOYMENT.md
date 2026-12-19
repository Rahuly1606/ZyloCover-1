# Running the simulated prototype

This is an engineering demo, not a licensed product or a production deployment. Use fictional worker data only. The app can run on your computer with a hosted MongoDB database, or with a separate local replica set. A hosted database does not publish the app. Container startup and connectivity to your hosted cluster must be checked from your machine.

## Hosted MongoDB: separate PowerShell terminals

Install Node.js 22.12+ and, for the optional AI service, Python 3.11. Use a dedicated demo database on a MongoDB replica set or transaction-capable sharded cluster. For Atlas, create a database user with `readWrite` on `zylocover_demo` only, and add your current public IP in **Network Access**. Use the **Drivers** connection string and keep TLS enabled. If a password was ever in an example file, rotate it before connecting.

From the project root, install the dependencies and open the private configuration:

```powershell
npm ci --prefix backend
npm ci --prefix frontend
node tools/init-env.mjs --hosted
notepad .env
```

In the **root `.env`**, paste the complete hosted connection string into `MONGO_URI`. Use the provider's escaping or percent-encode reserved characters in the username/password. Keep driver options such as `authSource` intact. If the URI has no database after the host, set `MONGO_DB_NAME=zylocover_demo`. If the URI already has a database name, leave `MONGO_DB_NAME` empty or use exactly the same name. The [root example](.env.example) shows the field names, not usable credentials. The initializer fills only missing fields in an existing file. If `JWT_SECRET` or `AI_INTERNAL_KEY` is already blank, run `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` separately for each blank key and paste each result privately. Do not share the file or put these values in `frontend/.env` or `VITE_` variables.

```powershell
node tools/hosted.mjs check
```

The check reports the database name and topology and aborts a read-only transaction; it does not initialize indexes or seed. `INVALID_DATABASE` means the name is missing or unsupported; `DATABASE_MISMATCH` means the URI path and explicit name disagree. For `CONNECTION_FAILED`, check the Atlas IP access list, database user credentials, and whether your network resolves the SRV records. For `TRANSACTION_FAILED`, check database permissions and topology. A passing read-only check does not prove write permissions; the backend needs to create its indexes and write app records in the selected database. Backend health remains unavailable until startup checks complete.

On a **fresh, dedicated `zylocover_demo` database only**, run this once if you want the admin account, example workers and plans. Starting the app never runs this seed. It is refused for other database names and will not reset existing fixture passwords or restore cancelled coverage.

```powershell
node tools/hosted.mjs seed --confirm-db zylocover_demo
```

For the optional AI health service, install its runtime once from the project root:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ai\requirements.txt
```

Open three PowerShell terminals in the project root. Run the backend in one and leave it running:

```powershell
node tools/hosted.mjs backend
```

Run the optional AI service in the next. The private advisory endpoint fits a trigger model on demand. Payout rules continue to work offline.

```powershell
node tools/hosted.mjs ai
```

Run the frontend in the third:

```powershell
node tools/hosted.mjs frontend
```

Open **http://127.0.0.1:5173**. There is no local `mongod` or `mongosh` step. Backend readiness is at `http://127.0.0.1:4000/api/v1/health`. Stop other local or Docker instances first if the ports are already in use. After seeding, sign in as `admin@zylo.example`; the generated `DEMO_PASSWORD` is in your private `.env`. New accounts registered in the UI are workers, not administrators.

## Hosted MongoDB with Docker Desktop

Follow the same hosted database and root `.env` setup. Use `compose.hosted.yaml` **on its own**; the default file is for a local MongoDB volume. Stop the desktop launchers or the other Compose project before starting a second frontend on port 5173. Compose can prioritize environment variables set in your PowerShell session over `.env`; clear any stale MongoDB variables in that terminal before running the hosted commands.

```powershell
docker compose -f compose.hosted.yaml config --quiet
docker compose -f compose.hosted.yaml up -d --build --wait --wait-timeout 300 backend
docker compose -f compose.hosted.yaml up -d --build --wait --wait-timeout 300 ai
docker compose -f compose.hosted.yaml up -d --build --wait --wait-timeout 300 frontend
docker compose -f compose.hosted.yaml ps -a
node tools/compose-smoke.mjs --hosted
```

The smoke check expects the selected frontend, backend and AI containers and a read-only transaction from the backend to your hosted database. It does not expect seed records. If you need the demo fixtures, use the explicit one-off command below only against the dedicated database. `down` stops the app containers; it does not delete any cloud data.

```powershell
docker compose -f compose.hosted.yaml run --rm --build --no-deps -e HOSTED_SEED_CONFIRM=zylocover_demo seed
```

Never share expanded `docker compose config` output or container environment inspection; they can include secrets. [TESTING.md](TESTING.md) distinguishes static Compose validation and local regression tests from startup on a real Docker host.

## Docker Desktop on Windows

This section uses the **local MongoDB** Compose file. If you set up `.env` for hosted mode before, set `ENABLE_DEMO_SEED=true` in `.env` only when intentionally starting the original local demo with its local replica set.

Install Node.js 22.12+ (22.x recommended), Docker Desktop with Linux containers and Compose v2. The initial build needs network access to pull base images and package dependencies. From the repo root in PowerShell:

```powershell
docker version
docker compose version
node tools/init-env.mjs
docker compose config --quiet
docker compose up --build --wait
docker compose ps -a
node tools/compose-smoke.mjs
```

Then open http://localhost:5173. `mongo-init` and `seed` are one-shot services; exit code 0 is expected for them. `mongo`, `backend`, `ai` and `frontend` are long-running. MongoDB, the Express API and FastAPI are not published on host ports. Nginx forwards `/api/` to the backend. Replica-set readiness is distinct from a running container: the API only reports ready after it can reach a writable primary and initialize its model indexes.

The root `.env` supplies `JWT_SECRET`, `AI_INTERNAL_KEY`, `ENABLE_DEMO_SEED` and `DEMO_PASSWORD`; [the example](.env.example) intentionally contains no key or password. The initializer will **not** repair or replace existing files. If seeding refuses to run, check for explicit local opt-in and a generated password, not a production configuration. Display only the demo password with `node --env-file=.env -p "process.env.DEMO_PASSWORD"` in private. Do not publish the expanded `docker compose config` output; it can reveal secrets. Share `config --quiet`, `ps -a` and redacted smoke output for verification instead.

To inspect a failed boot, use `docker compose logs --tail=80 mongo-init seed backend frontend ai`. A bind failure normally means another process is using localhost:5173. A `503 DB_UNAVAILABLE` means the API is not ready for real transactions; check the replica-set initialization before testing the UI. Stop with `docker compose down`; the named Mongo volume retains state. Do not add `--volumes` unless you explicitly intend to discard that demo data. Reusing the volume with a *new* `.env` does not reset existing users' passwords.

## Native demo without Docker

Use Node.js 22.12+ and CPython 3.10 or 3.11 (a virtual environment is recommended). From the repo root on Windows PowerShell:

```powershell
npm ci --prefix backend
npm ci --prefix frontend
py -3.11 -m venv .venv
$env:PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
& $env:PYTHON -m pip install -r ai/requirements-dev.txt
node tools/demo.mjs --check
node tools/demo.mjs --show-password
```

On macOS or Linux use the same npm commands and replace the Python preparation with:

```sh
python3 -m venv .venv
export PYTHON="$PWD/.venv/bin/python"
"$PYTHON" -m pip install -r ai/requirements-dev.txt
node tools/demo.mjs --check
node tools/demo.mjs --show-password
```

Open the **local URL printed by the launcher**, not a fixed port. It starts Vite, Express, a real single-node `mongod` replica set, and Uvicorn, then runs the seed and verifies both demo roles through the web proxy. The first run may download the matching MongoDB 7.0.24 binary; allow the download or point `MONGOMS_SYSTEM_BINARY` at a compatible local `mongod`. Hosts must support the chosen MongoDB binary. Press Enter or Ctrl+C to stop. The database is temporary and is removed on normal shutdown. Native runs do not read the root demo password: a new one is generated in memory each time. The explicit `--show-password` option only works on an interactive terminal; do not share terminal recordings containing it. Run `node tools/demo.mjs --no-ai --show-password` for the core demonstration without Python. Mode `--check` boots, seeds, verifies and exits without printing credentials.

## Optional persistent native database

For a multi-session native setup, install MongoDB Community Server 7.0 and `mongosh` separately. Use a *dedicated new* data directory, not an existing MongoDB service or a production database. On Windows, from the repo root, prepare package dependencies and Python as above, then generate the root demo configuration with `node tools/init-env.mjs`. The following example uses separate terminals, all starting in the repo root.

In the database terminal:

```powershell
$dbDir = Join-Path $env:LOCALAPPDATA 'ZyloCover-demo\mongo'
New-Item -ItemType Directory -Force $dbDir | Out-Null
mongod --replSet rs0 --bind_ip localhost --port 27017 --dbpath $dbDir
```

In a second terminal, enter `mongosh "mongodb://127.0.0.1:27017/?directConnection=true"`. **Only for a new, uninitialized demo replica set**, enter `rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]})` at the `mongosh` prompt. Check `db.hello().isWritablePrimary` until it returns `true`; exit the shell. For an existing demo set, check readiness without reinitializing it.

In the backend terminal:

```powershell
$env:NODE_ENV = 'development'
$env:BIND_HOST = '127.0.0.1'
$env:MONGO_MODE = 'local'
$env:MONGO_DB_NAME = 'zylocover'
$env:MONGO_URI = 'mongodb://127.0.0.1:27017/zylocover?replicaSet=rs0&directConnection=true'
$env:ENABLE_DEMO_SEED = 'true'
node --env-file=.env backend/src/seed.js
node --env-file=.env backend/src/server.js
```

In the AI terminal:

```powershell
$env:AI_INTERNAL_KEY = node --env-file=.env -p "process.env.AI_INTERNAL_KEY"
& .\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir ai --host 127.0.0.1 --port 8000
```

In the frontend terminal, run `npm --prefix frontend run dev`, then open http://localhost:5173. The native health URLs are `http://127.0.0.1:4000/api/v1/health`, `http://127.0.0.1:8000/health` and `http://127.0.0.1:5173/healthz`. Stop each foreground process with Ctrl+C; the dedicated database directory and `.env` retain state. [Backend](backend/.env.example), [frontend](frontend/.env.example) and [AI](ai/.env.example) examples document per-service configuration. The Vite proxy target defaults to `http://127.0.0.1:4000`; secrets never need a `VITE_` prefix and must not enter the frontend bundle.

## Reproduce the checks

With the native packages installed, install the version-matched Playwright browser. Linux may need the system libraries listed by Playwright; install them using your normal administrator-approved setup. These commands run entirely against fresh local test databases, independent of any persistent demo.

```powershell
npm ci --prefix tools/browser
npm --prefix tools/browser run install:browser
npm --prefix backend test
npm --prefix frontend test
npm --prefix frontend run build
Push-Location ai
& $env:PYTHON -m pytest -q
Pop-Location
node tools/native-smoke.mjs
node tools/browser/check-responsive.mjs
$env:AI_OFFLINE = '1'
node tools/browser/e2e.mjs
Remove-Item Env:AI_OFFLINE
```

To exercise the same browser journey with FastAPI running, leave `AI_OFFLINE` unset and run `node tools/browser/e2e.mjs`. To capture your own evidence, set `SHOT_DIR` to a new output directory before the browser command; leave it unset if no screenshots are wanted. On POSIX, use `AI_OFFLINE=1 node tools/browser/e2e.mjs`, and run the Python suite with `(cd ai && "$PYTHON" -m pytest -q)`. The E2E checks actual account isolation, the saved policy snapshot, seven rule results, a simulated payout, a matching transaction and a notification, then replays the same event and compares IDs and balances. Compare only *executed* output to [TESTING.md](TESTING.md).

## Before any shared hosting

No shared or public deployment has been performed. This Compose setup intentionally has a private, unauthenticated single-node demo database, HTTP on loopback, and disposable test credentials. It is not an HA or production security design. Do not publish these ports, disable origin checks, or switch on demo seeding against another environment. A separate hosting design would need authenticated private database access, managed secrets, TLS and Secure cookies, backups and restoration tests, operational monitoring, data-retention decisions and replacement of all demo credentials. It would remain a simulation, not a payment service.


## Release boundary

Local Compose runs a loopback HTTP demo and initializes a single-member replica set. When testing with a hosted-mode environment file, set `ENABLE_DEMO_SEED=true` for the local Compose invocation only. Use a separate project name and a free port 5173. Do not deploy the demo Compose file to a public host.

Production startup rejects a local MongoDB target, enabled demo seeding, HTTP browser origins, HTTP remote AI endpoints and reuse of the JWT secret as the internal key. These checks cannot validate a gateway or deployment. Before rollout, verify the hosted database, restore procedures, TLS termination, cookie handling, secret rotation, monitoring and load/failover behavior in the intended environment. Use an isolated database for testing. Never commit credentials.

Scheduled settlement recovery, renewals and weather ingestion use MongoDB job leases renewed every 30 seconds. Expired locks become reclaimable after 90 seconds. A stalled process can overlap its successor, so retain transactional checks and unique indexes. Test network partitions and process loss before scaling. The single-node local replica set provides no host redundancy.
