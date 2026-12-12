import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zylo-init-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tools'));
  const cli = join(dir, 'tools', 'init-env.mjs');
  copyFileSync(new URL('./init-env.mjs', import.meta.url), cli);
  const file = join(dir, '.env');
  function run(...args) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0);
    return r.stdout + r.stderr;
  }
  return {file,run,read:()=>readFileSync(file, 'utf8')};
}
test('new hosted setup opts out of local auto-seeding and never echoes generated secrets', t => {
  const f=fixture(t), output=f.run('--hosted'), vals=parseEnv(f.read());
  assert.equal(vals.ENABLE_DEMO_SEED,'false'); assert.equal(vals.MONGO_URI,'');
  assert.equal(vals.MONGO_DB_NAME,'');
  const keys=[vals.JWT_SECRET, vals.AI_INTERNAL_KEY, vals.DEMO_PASSWORD];
  assert.equal(new Set(keys).size,3);
  for(const value of keys) assert.ok(value.length >= 32 && !output.includes(value));
});
test('hosted upgrade appends missing keys only; retains comments, quoted URI, blanks and rerun bytes', t => {
  const f=fixture(t);
  const original="# My setup\r\nMONGO_URI='mongodb+srv://cluster.invalid/?retryWrites=true&w=majority'\r\nAI_INTERNAL_KEY=\r\nCUSTOM=keep";
  writeFileSync(f.file,original);
  const output=f.run('--hosted'), snapshot=f.read(), vals=parseEnv(snapshot);
  assert.ok(snapshot.startsWith(original+'\r\n')); assert.equal(vals.CUSTOM,'keep');
  assert.equal(vals.AI_INTERNAL_KEY,''); assert.equal(vals.MONGO_URI,parseEnv(original).MONGO_URI);
  assert.ok(!output.includes(vals.MONGO_URI) && !output.includes(vals.JWT_SECRET));
  assert.ok(output.includes('AI_INTERNAL_KEY'));
  f.run('--hosted'); assert.ok(f.read()===snapshot);
});
test('legacy initializer keeps local opt-in and does not modify an existing file', t => {
  const f=fixture(t);f.run();const saved=f.read();assert.equal(parseEnv(saved).ENABLE_DEMO_SEED,'true');
  f.run();assert.ok(f.read()===saved);
});
