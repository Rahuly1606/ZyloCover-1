# Repository Guidelines

## Project Structure

- `frontend/src/` contains the React and TypeScript UI. Group components by feature, such as `cover/` or `payments/`. Shared styles live in `styles.css` and `portal.css`.
- `backend/src/` contains the Node.js API. Put business rules in `domain/`, request handling in `controllers/`, persistence models in `models/`, and scheduled work in `jobs/`.
- `ai/app/` contains the optional FastAPI service. `tools/` holds setup scripts, smoke checks, and Playwright journeys.

## Build and Development

Run these commands from the repository root with Node.js 22.12+.

1. Run `npm ci --prefix backend` and `npm ci --prefix frontend` to install locked dependencies.
2. For hosted MongoDB, run `node tools/init-env.mjs --hosted`. Set `MONGO_URI` and `MONGO_DB_NAME` in the root `.env`. Keep credentials out of Git. Run `node tools/hosted.mjs check` to verify transaction support.
3. Start `node tools/hosted.mjs backend`. Once ready, run `node tools/hosted.mjs frontend` in another terminal.
4. Run `npm --prefix frontend run build` to type-check and produce the Vite production bundle.

## Coding Style and Naming

Use two-space indentation, single quotes, and trailing commas in JavaScript and TypeScript. Use PascalCase for React components and camelCase for functions and variables. In each affected npm package, run `npm run lint` and `npm run format:check`. ESLint allows zero warnings. Prettier uses a 100-column print width in the backend.

## Testing

- Run `npm test` inside each affected package. Backend tests use Node's test runner in `backend/test/*.test.js`. Place Vitest tests beside frontend code, for example `App.test.tsx`.
- From `ai/`, install `python -m pip install -r requirements-dev.txt` in a virtual environment, then run `python -m pytest -q`. Name tests `tests/test_*.py`.
- No coverage percentage is specified. Add regression tests for changed behavior. For settlement changes, follow the Playwright setup in `README.md` and run `node tools/browser/e2e.mjs` from the root to verify replay cannot credit a payout twice.

## Commits and Pull Requests

Follow recent commits with a lowercase imperative summary, such as `update node-cron dependency to allow minor version updates`. Describe the change, link relevant issues, list checks run, and include screenshots for visible UI changes.
