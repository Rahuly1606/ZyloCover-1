// Disposable, local-only demo. Uses real services and an empty temporary replica set.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { withStack } from './native-stack.mjs';

const flags = new Set(process.argv.slice(2));
const usage = 'node tools/demo.mjs [--no-ai] [--show-password | --check]';
if ([...flags].some((x) => !['--no-ai', '--show-password', '--check'].includes(x))) {
  throw new Error(`Unknown option. Usage: ${usage}`);
}
if (flags.has('--show-password') && (!process.stdout.isTTY || flags.has('--check'))) {
  throw new Error(
    'Use --show-password only at your own interactive terminal, not in logs or a verification run.',
  );
}
process.env.BIND_HOST = '127.0.0.1';
const password = randomBytes(24).toString('base64url');
const seed = promisify(execFile);
let finish;
const stop = new Promise((resolve) => {
  finish = resolve;
});
const signal = () => finish();
process.once('SIGINT', signal);
process.once('SIGTERM', signal);
try {
  await withStack(
    async ({ web, env }) => {
      const { stdout } = await seed(process.execPath, ['src/seed.js'], {
        cwd: fileURLToPath(new URL('../backend/', import.meta.url)),
        env: { ...env, ENABLE_DEMO_SEED: 'true', DEMO_PASSWORD: password },
        windowsHide: true,
      });
      process.stdout.write(stdout);
      // Verify seed access through the actual frontend proxy, without exposing cookies/credentials.
      for (const [email, role] of [
        ['admin@zylo.example', 'admin'],
        ['mira@zylo.example', 'worker'],
      ]) {
        const res = await fetch(`${web}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
          signal: AbortSignal.timeout(8000),
        });
        assert.equal(res.status, 200, `Seeded ${role} login failed`);
        assert.equal((await res.json()).data.role, role);
        const cookie = res.headers.getSetCookie()[0]?.split(';')[0];
        assert.ok(cookie, 'Missing session cookie');
        const checked = await fetch(`${web}/api/v1/${role === 'admin' ? 'admin/audit' : 'plans'}`, {
          headers: { Cookie: cookie },
          signal: AbortSignal.timeout(8000),
        });
        assert.equal(checked.status, 200, `${role} read failed`);
        assert.ok((await checked.json()).data.length > 0, `No seeded ${role} records`);
      }
      console.log('Seeded worker and admin logins, plan list and audit entries verified.');
      if (flags.has('--check')) return;
      console.log(
        `Simulated prototype: ${web}\nThis fresh database is removed on normal shutdown.`,
      );
      if (flags.has('--show-password'))
        console.log(`Local seed password (this run only): ${password}`);
      else
        console.log(
          'Register a new worker, or restart with --show-password for access to the seeded accounts.',
        );
      console.log('Press Enter or Ctrl+C in this terminal to stop the demo.');
      process.stdin.once('data', signal);
      process.stdin.once('end', signal);
      process.stdin.resume();
      try {
        await stop;
      } finally {
        process.stdin.removeListener('data', signal);
        process.stdin.removeListener('end', signal);
        process.stdin.pause();
      }
    },
    { ai: !flags.has('--no-ai') },
  );
  console.log('Native demo stopped. Temporary replica set closed.');
} finally {
  process.removeListener('SIGINT', signal);
  process.removeListener('SIGTERM', signal);
}
