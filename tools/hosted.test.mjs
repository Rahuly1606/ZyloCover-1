import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { prepare } from './hosted.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const venvExe = windows ? 'Scripts/python.exe' : 'bin/python';
const seed = ['seed', '--confirm-db', 'zylocover_demo'];
const fake = {
  MONGO_URI:
    'mongodb+srv://fixture:fake%40pw@cluster.invalid/zylocover_demo?retryWrites=true&w=majority',
  MONGO_DB_NAME: 'zylocover_demo',
  JWT_SECRET: 'fixture-only-JWT-'.repeat(3),
  AI_INTERNAL_KEY: 'fixture-only-AI-'.repeat(3),
  DEMO_PASSWORD: 'fixture only #literal $value',
};
const bait = {
  MONGO_URI: 'mongodb://stale.invalid/not_the_demo',
  MONGO_MODE: 'local',
  MONGO_DB_NAME: 'stale',
  AI_INTERNAL_KEY: 'stale',
  JWT_SECRET: 'stale',
  DEMO_PASSWORD: 'stale',
  ENABLE_DEMO_SEED: 'true',
  HOSTED_SEED_CONFIRM: 'zylocover_demo',
  VITE_TOKEN: 'not-public',
  BIND_HOST: '0.0.0.0',
  PORT: '9999',
  AI_URL: 'https://ai.invalid',
  API_PROXY_TARGET: 'https://proxy.invalid',
  CORS_ORIGINS: 'https://elsewhere.invalid',
  NODE_OPTIONS: '--no-warnings',
  PYTHONPATH: 'unwanted',
};
function put(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}
function dotenv(dir, values) {
  put(
    join(dir, '.env'),
    Object.entries(values)
      .map(([k, v]) => `${k}="${v}"`)
      .join('\n'),
  );
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'zylo hosted & ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  for (const sub of ['tools', 'backend/src', 'ai', 'frontend', 'outside', 'home'])
    mkdirSync(join(root, sub), { recursive: true });
  const cli = join(root, 'tools', 'hosted.mjs');
  copyFileSync(join(source, 'tools', 'hosted.mjs'), cli);
  const home = join(root, 'home');
  const env = {
    ...bait,
    NODE_V8_COVERAGE: undefined,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: home,
    TMP: home,
    TEMP: home,
  };
  for (const k of ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT'])
    if (process.env[k]) env[k] = process.env[k];
  return { root, cli, cwd: join(root, 'outside'), env };
}
function run(f, args, extra) {
  const result = spawnSync(process.execPath, [f.cli, ...args], {
    cwd: f.cwd,
    env: { ...f.env, ...extra },
    encoding: 'utf8',
    timeout: 5000,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  // Even a failing assertion must not emit the captured output or secret values.
  assert.ok(
    !/mongodb(?:\+srv)?:\/\/|never-echo-this/i.test(output) &&
      ![fake.JWT_SECRET, fake.AI_INTERNAL_KEY, fake.DEMO_PASSWORD].some((v) => output.includes(v)),
    'output exposed a private value',
  );
  assert.ok(!result.error, 'CLI did not complete');
  return result;
}

test('each command has an exact argv, cwd and environment allowlist', (t) => {
  const { root } = fixture(t);
  dotenv(root, {
    ...bait,
    ...fake,
    NODE_ENV: 'test',
    PYTHON: 'not-from-the-file',
    ENABLE_DEMO_SEED: 'false',
    HOSTED_SEED_CONFIRM: 'wrong-from-file',
  });
  const exe = join(root, 'interpreter with spaces');
  const caller = {
    ...bait,
    PATH: 'fixture-path',
    NODE_ENV: 'development',
    PYTHON: exe,
    EXTRA_TOKEN: 'private',
    ENABLE_DEMO_SEED: 'false',
    HOSTED_SEED_CONFIRM: 'wrong-from-shell',
  };
  const db = { MONGO_MODE: 'hosted', MONGO_URI: fake.MONGO_URI, MONGO_DB_NAME: fake.MONGO_DB_NAME };
  const cases = [
    [['check'], 'backend', ['src/db-check.js'], db],
    [
      ['backend'],
      'backend',
      ['src/server.js'],
      {
        ...db,
        NODE_ENV: 'test',
        JWT_SECRET: fake.JWT_SECRET,
        AI_INTERNAL_KEY: fake.AI_INTERNAL_KEY,
        PORT: '4000',
        BIND_HOST: '127.0.0.1',
        AI_URL: 'http://127.0.0.1:8000',
        CORS_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
      },
    ],
    [
      ['ai'],
      'ai',
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
      { AI_INTERNAL_KEY: fake.AI_INTERNAL_KEY },
    ],
    [
      ['frontend'],
      'frontend',
      ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
      { API_PROXY_TARGET: 'http://127.0.0.1:4000' },
    ],
    [
      seed,
      'backend',
      ['src/seed.js'],
      {
        ...db,
        NODE_ENV: 'test',
        ENABLE_DEMO_SEED: 'true',
        DEMO_PASSWORD: fake.DEMO_PASSWORD,
        HOSTED_SEED_CONFIRM: 'zylocover_demo',
      },
    ],
  ];
  for (const [argv, dir, args, fields] of cases) {
    const plan = prepare(argv, root, caller);
    assert.equal(plan.cwd, join(root, dir));
    assert.ok(plan.exe === (dir === 'ai' ? exe : process.execPath), 'unexpected executable');
    assert.ok(JSON.stringify(plan.args) === JSON.stringify(args), 'unexpected child arguments');
    const expected = { PATH: caller.PATH, ...fields };
    assert.deepEqual(Object.keys(plan.env).sort(), Object.keys(expected).sort());
    assert.ok(
      Object.entries(expected).every(([k, v]) => plan.env[k] === v),
      'wrong source for child configuration',
    );
  }
});

test('seed requires exact CLI confirmation; neither configuration source can downgrade production', (t) => {
  const { root } = fixture(t);
  dotenv(root, { ...fake, HOSTED_SEED_CONFIRM: 'zylocover_demo', ENABLE_DEMO_SEED: 'true' });
  for (const argv of [
    ['seed'],
    seed.slice(0, 2),
    ['seed', '--confirm-db=zylocover_demo'],
    ['seed', '--confirm-db', 'Zylocover_demo'],
    ['seed', '--confirm-db', 'other'],
    [...seed, '--force'],
    ['backend', ...seed.slice(1)],
    ['check', 'seed'],
  ]) {
    assert.throws(() => prepare(argv, root, bait));
  }
  for (const [file, shell] of [
    ['development', 'production'],
    ['production', 'test'],
    ['test', 'staging'],
    ['', 'test'],
  ]) {
    dotenv(root, { ...fake, NODE_ENV: file });
    assert.throws(() => prepare(seed, root, { ...bait, NODE_ENV: shell }), /Seed refused/);
  }
});

test('only the selected fields are required; missing root values never fall back to stale shell settings', (t) => {
  const { root } = fixture(t);
  dotenv(root, { AI_INTERNAL_KEY: fake.AI_INTERNAL_KEY });
  assert.throws(() => prepare(['check'], root, bait), /Set MONGO_URI/);
  for (const dir of ['ai/.venv', '.venv']) {
    const exe = join(root, dir, venvExe);
    put(exe, 'fixture');
    assert.equal(prepare(['ai'], root, bait).exe, exe);
  }
  for (const name of [{}, { MONGO_DB_NAME: '' }]) {
    dotenv(root, { MONGO_URI: fake.MONGO_URI, ...name });
    assert.ok(!Object.hasOwn(prepare(['check'], root, bait).env, 'MONGO_DB_NAME'));
  }
  assert.throws(() => prepare(['backend'], root, bait), /Set JWT_SECRET/);
  assert.throws(() => prepare(seed, root, bait), /Set DEMO_PASSWORD/);
  assert.throws(() => prepare(['ai'], root, bait), /Set AI_INTERNAL_KEY/);
});

test('CLI help, malformed arguments and frontend do not require or load the root .env', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, '.env')); // Not a readable configuration file.
  for (const argv of [[], ['--help'], ['-h']]) {
    const r = run(f, argv);
    assert.equal(r.status, 0);
    assert.ok(r.stdout.includes('seed --confirm-db zylocover_demo'));
  }
  assert.equal(run(f, ['never-echo-this']).status, 2);
  assert.equal(run(f, ['seed', '--confirm-db', 'never-echo-this']).status, 2);
  put(
    join(f.root, 'frontend/node_modules/vite/bin/vite.js'),
    `
    const ok = process.env.API_PROXY_TARGET === 'http://127.0.0.1:4000' &&
      ['MONGO_URI','MONGO_MODE','MONGO_DB_NAME','AI_INTERNAL_KEY','JWT_SECRET','DEMO_PASSWORD','ENABLE_DEMO_SEED','HOSTED_SEED_CONFIRM','VITE_TOKEN','NODE_OPTIONS'].every(k => !(k in process.env));
    if (ok) console.log('frontend-only');`,
  );
  const r = run(f, ['frontend']);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.trim() === 'frontend-only');
});

test('CLI uses launcher-relative root, preserves child status and reports spawn failure without private input', (t) => {
  const f = fixture(t);
  dotenv(f.root, fake);
  dotenv(f.cwd, bait);
  put(
    join(f.root, 'backend/src/db-check.js'),
    `
    const ok = process.cwd() === ${JSON.stringify(join(f.root, 'backend'))} &&
      process.argv.length === 2 && process.env.MONGO_URI === ${JSON.stringify(fake.MONGO_URI)} &&
      !process.env.JWT_SECRET && !process.env.AI_INTERNAL_KEY && !process.env.DEMO_PASSWORD && !process.env.NODE_OPTIONS;
    process.exitCode = ok ? 37 : 99;`,
  );
  assert.equal(run(f, ['check']).status, 37);
  assert.equal(run(f, ['ai'], { PYTHON: join(f.root, 'never-echo-this') }).status, 1);
});

// Black-box foreground tests. The CLI and its children run from a disposable tree,
// never in the user's checkout. Own the test process group for cleanup on failure.
async function withCli(f, argv, fn) {
  const child = spawn(process.execPath, [f.cli, ...argv], {
    cwd: f.cwd,
    env: f.env,
    detached: !windows,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const closed = once(child, 'close');
  try {
    await fn(child, closed);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      if (windows) {
        // Programmatic SIGTERM on Windows kills the parent without running its handlers.
        const kill = join(f.env.SystemRoot, 'System32', 'taskkill.exe');
        spawnSync(kill, ['/PID', String(child.pid), '/T', '/F'], {
          cwd: f.cwd,
          env: f.env,
          stdio: 'ignore',
          timeout: 5000,
        });
      } else {
        child.kill('SIGTERM');
        await Promise.race([closed, delay(3000, null, { ref: false })]);
      }
    }
    if (!windows && child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (err) {
        // Only the fixture's private process group.
        if (err.code !== 'ESRCH') throw err;
      }
    }
    await closed;
  }
}
async function until(child, probe) {
  for (let i = 0; i < 100; i++) {
    assert.ok(
      child.exitCode === null && child.signalCode === null,
      'service exited before readiness',
    );
    if (await probe()) return;
    await delay(100);
  }
  assert.fail('local service readiness timed out');
}

test(
  'launcher forwards SIGTERM to its child and preserves the resulting status',
  { skip: windows && 'POSIX signal delivery' },
  async (t) => {
    const f = fixture(t);
    dotenv(f.root, { MONGO_URI: fake.MONGO_URI });
    put(
      join(f.root, 'backend/src/db-check.js'),
      `
    process.on('SIGTERM', () => process.exit(24));
    require('node:fs').writeFileSync('ready', '1'); setInterval(() => {}, 1000);`,
    );
    await withCli(f, ['check'], async (child, closed) => {
      await until(child, () => existsSync(join(f.root, 'backend/ready')));
      child.kill('SIGTERM');
      const result = await Promise.race([closed, delay(4000, [], { ref: false })]);
      assert.equal(result[0], 24);
    });
    put(join(f.root, 'backend/src/db-check.js'), "process.kill(process.pid, 'SIGINT');");
    assert.equal(run(f, ['check']).status, 130);
  },
);

// Never probe an already occupied port, follow redirects or use an HTTP proxy.
async function available(port) {
  const server = createServer();
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (err) {
    if (err.code === 'EADDRINUSE') return false;
    throw err;
  }
  await new Promise((resolve) => server.close(resolve));
  return true;
}
function health(port, path, accepts) {
  return new Promise((resolve) => {
    const req = get({ hostname: '127.0.0.1', port, path, agent: false, timeout: 500 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (s) => {
        data += s;
      });
      res.on('end', () => {
        try {
          resolve(res.statusCode === 200 && accepts(data));
        } catch {
          resolve(false);
        }
      });
      res.on('error', () => resolve(false));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

test('real Vite serves the project /healthz on loopback without a root .env', async (t) => {
  const frontend = join(source, 'frontend');
  if (!existsSync(join(frontend, 'node_modules/vite/bin/vite.js')))
    return t.skip('local frontend dependencies not installed');
  if (!(await available(5173))) return t.skip('loopback port 5173 is occupied');
  const f = fixture(t),
    dest = join(f.root, 'frontend');
  for (const file of ['package.json', 'vite.config.ts'])
    copyFileSync(join(frontend, file), join(dest, file));
  // Link only immutable package inputs; .vite and .vite-temp stay inside the fixture.
  mkdirSync(join(dest, 'node_modules'));
  for (const pkg of ['vite', '@vitejs'])
    symlinkSync(
      join(frontend, 'node_modules', pkg),
      join(dest, 'node_modules', pkg),
      windows ? 'junction' : 'dir',
    );
  await withCli(f, ['frontend'], (child) =>
    until(child, () => health(5173, '/healthz', (body) => body.trim() === 'ready')),
  );
});

test('real FastAPI serves the project /health on loopback with only its key', async (t) => {
  const f = fixture(t);
  dotenv(f.root, { AI_INTERNAL_KEY: fake.AI_INTERNAL_KEY });
  const installed = ['.venv', 'ai/.venv'].map((dir) => join(source, dir, venvExe)).find(existsSync);
  if (process.env.PYTHON || installed) f.env.PYTHON = process.env.PYTHON || installed;
  const spec = prepare(['ai'], f.root, f.env);
  const probe = spawnSync(spec.exe, ['-I', '-c', 'import uvicorn, fastapi'], {
    cwd: spec.cwd,
    env: spec.env,
    stdio: 'ignore',
    timeout: 20000,
  });
  if (probe.status !== 0) return t.skip('local Python with FastAPI and Uvicorn not installed');
  if (!(await available(8000))) return t.skip('loopback port 8000 is occupied');
  mkdirSync(join(f.root, 'ai/app'));
  for (const file of ['__init__.py', 'main.py', 'security.py', 'advisory.py'])
    copyFileSync(join(source, 'ai/app', file), join(f.root, 'ai/app', file));
  await withCli(f, ['ai'], (child) =>
    until(child, () =>
      health(8000, '/health', (body) => {
        const { status, model_state } = JSON.parse(body);
        return status === 'ok' && model_state === 'untrained';
      }),
    ),
  );
});
