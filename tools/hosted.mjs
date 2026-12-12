import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { constants } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const demoDb = 'zylocover_demo';
const help = `Usage: node tools/hosted.mjs <check|backend|ai|frontend>
       node tools/hosted.mjs seed --confirm-db ${demoDb}

Run one service or one database command in the foreground. No local mongod or automatic seed.
Database settings and secrets come only from the repo-root .env, never the shell.
Help and frontend do not load it. On 127.0.0.1: frontend 5173, backend 4000, AI 8000.
AI uses the shell's PYTHON executable, then .venv or ai/.venv, then the platform Python.
Seed requires NODE_ENV in both the shell and .env to be unset, development or test.`;

const osKeys =
  process.platform === 'win32'
    ? ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'USERPROFILE', 'TEMP', 'TMP']
    : ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE'];

class UsageError extends Error {}
class ConfigError extends Error {}

function rootConfig(root) {
  try {
    return parseEnv(readFileSync(join(root, '.env'), 'utf8'));
  } catch {
    throw new ConfigError('Cannot read or parse the repo-root .env.');
  }
}

function python(root, override) {
  // A relative executable path is relative to the caller, not the child's ai/ cwd.
  if (override)
    return override.includes('/') || override.includes(sep) ? resolve(override) : override;
  const binary = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  for (const dir of ['.venv', 'ai/.venv']) {
    const exe = join(root, dir, binary);
    if (existsSync(exe)) return exe;
  }
  return process.platform === 'win32' ? 'python.exe' : 'python3';
}

// Construct from scratch: never merge process.env or forward arbitrary VITE_*/NODE_*/PYTHON*.
export function prepare(argv, root = repoRoot, caller = process.env) {
  const [cmd, flag, confirmation] = argv;
  if (!argv.length || (argv.length === 1 && ['help', '-h', '--help'].includes(cmd))) return null;
  const plain = argv.length === 1 && ['check', 'backend', 'ai', 'frontend'].includes(cmd);
  const seed =
    cmd === 'seed' && argv.length === 3 && flag === '--confirm-db' && confirmation === demoDb;
  if (!plain && !seed) throw new UsageError();

  const env = {};
  for (const key of osKeys) {
    if (caller[key] !== undefined) env[key] = caller[key];
  }
  const node = (dir, ...args) => ({ exe: process.execPath, args, cwd: join(root, dir), env });
  if (cmd === 'frontend') {
    env.API_PROXY_TARGET = 'http://127.0.0.1:4000';
    return node(
      'frontend',
      'node_modules/vite/bin/vite.js',
      '--host',
      '127.0.0.1',
      '--port',
      '5173',
      '--strictPort',
    );
  }

  const file = rootConfig(root);
  function required(key) {
    if (!file[key]?.trim()) throw new ConfigError(`Set ${key} in the repo-root .env.`);
    return file[key]; // Keep quoted values literal, including spaces, # and $.
  }
  if (cmd === 'ai') {
    env.AI_INTERNAL_KEY = required('AI_INTERNAL_KEY');
    return {
      exe: python(root, caller.PYTHON),
      cwd: join(root, 'ai'),
      env,
      args: ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
    };
  }

  env.MONGO_MODE = 'hosted';
  env.MONGO_URI = required('MONGO_URI');
  if (file.MONGO_DB_NAME) env.MONGO_DB_NAME = file.MONGO_DB_NAME;
  if (cmd === 'check') return node('backend', 'src/db-check.js');

  const modes = [file.NODE_ENV, caller.NODE_ENV].filter((v) => v !== undefined);
  if (seed && modes.some((v) => v !== 'development' && v !== 'test')) {
    throw new ConfigError('Seed refused: check NODE_ENV in both the repo-root .env and the shell.');
  }
  env.NODE_ENV = modes.includes('production') ? 'production' : (modes[0] ?? 'development');
  if (seed) {
    env.DEMO_PASSWORD = required('DEMO_PASSWORD');
    env.ENABLE_DEMO_SEED = 'true';
    env.HOSTED_SEED_CONFIRM = confirmation; // Never accept confirmation via file or environment.
    return node('backend', 'src/seed.js');
  }
  Object.assign(env, {
    JWT_SECRET: required('JWT_SECRET'),
    AI_INTERNAL_KEY: required('AI_INTERNAL_KEY'),
    BIND_HOST: '127.0.0.1',
    PORT: '4000',
    AI_URL: 'http://127.0.0.1:8000',
    CORS_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
  });
  // The provider key is available only to the backend, never to the Vite or AI children.
  for (const key of ['WEATHER_INGEST_ENABLED', 'WEATHER_INGEST_CRON', 'WEATHER_INGEST_RUN_ON_START', 'WEATHER_INGEST_LEADER', 'WEATHER_BACKFILL_WINDOWS', 'WEATHER_HTTP_TIMEOUT_MS', 'OPENAQ_API_KEY', 'OPENAQ_RADIUS_M']) {
    if (file[key] !== undefined) env[key] = file[key];
  }
  return node('backend', 'src/server.js');
}

async function foreground({ exe, args, cwd, env }) {
  // spawn otherwise copies NODE_V8_COVERAGE even with an explicit environment.
  const child = spawn(exe, args, {
    cwd,
    env: { NODE_V8_COVERAGE: undefined, ...env },
    stdio: 'inherit',
    shell: false,
  });
  const forward = (signal) => {
    // An attached Windows console broadcasts Ctrl+C to both processes. child.kill
    // would forcibly terminate the child instead of letting it handle that event.
    if (process.platform === 'win32' && signal === 'SIGINT') return;
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  try {
    const [code, signal] = await once(child, 'close');
    return code ?? (constants.signals[signal] ? 128 + constants.signals[signal] : 1);
  } finally {
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
  }
}

// import.meta.main arrived after 22.12; resolve symlinks on older Node releases.
const entry = process.argv[1];
if (
  import.meta.main ??
  (entry && existsSync(entry) && pathToFileURL(realpathSync(entry)).href === import.meta.url)
) {
  try {
    const spec = prepare(process.argv.slice(2));
    if (spec) process.exitCode = await foreground(spec);
    else console.log(help);
  } catch (error) {
    // Never print raw argv, configuration, spawn errors/paths or driver exceptions.
    const usage = error instanceof UsageError;
    console.error(
      usage
        ? help
        : error instanceof ConfigError
          ? error.message
          : 'Could not start the child. Check its executable and installed dependencies.',
    );
    process.exitCode = usage ? 2 : 1;
  }
}
