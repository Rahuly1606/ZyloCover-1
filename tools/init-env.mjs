// Local setup only. Never contact a database, print a secret, or replace an existing value.
import { randomBytes } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const file = new URL('../.env', import.meta.url);
const secret = (bytes = 48) => randomBytes(bytes).toString('base64url');
const hosted = process.argv.length === 3 && process.argv[2] === '--hosted';

function initialize() {
  if (!hosted && process.argv.length !== 2) throw new Error('USAGE');
  const entries = {
    ...(hosted && { MONGO_URI: '', MONGO_DB_NAME: '' }),
    JWT_SECRET: secret(),
    AI_INTERNAL_KEY: secret(),
    ENABLE_DEMO_SEED: hosted ? 'false' : 'true',
    DEMO_PASSWORD: secret(24),
  };
  const lines = (keys, eol) => keys.map(k => `${k}=${entries[k]}${eol}`).join('');
  const keys = Object.keys(entries);
  try {
    writeFileSync(file, lines(keys, '\n'), { flag: 'wx', mode: 0o600 });
    console.log('Created ignored .env with independent random demo secrets.');
    if (hosted) console.log('Edit MONGO_URI and select the database in the root .env.');
    return;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  if (!hosted) {
    console.log('Kept existing .env; check .env.example for required keys.');
    return;
  }
  // Only --hosted opts in to filling *missing* fields; never replace a secret,
  // existing URL, comment, or intentionally blank setting. Preserve file ACLs.
  if (!lstatSync(file).isFile()) throw new Error('NOT_FILE');
  const before = readFileSync(file, 'utf8');
  const current = parseEnv(before);
  const missing = keys.filter(k => !Object.hasOwn(current, k));
  if (missing.length) {
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    appendFileSync(file, (before && !before.endsWith('\n') ? eol : '') + lines(missing, eol));
  }
  console.log(missing.length ? 'Added missing hosted settings to .env; preserved all existing values.' : 'Kept existing .env unchanged.');
  const blank = ['JWT_SECRET', 'AI_INTERNAL_KEY', 'DEMO_PASSWORD'].filter(k => Object.hasOwn(current, k) && !current[k]?.trim());
  if (blank.length) console.log(`Existing empty fields kept: ${blank.join(', ')}. See DEPLOYMENT.md for generating replacements privately.`);
}
try { initialize(); }
catch (e) {
  console.error(e.message === 'USAGE' ? 'Usage: node tools/init-env.mjs [--hosted]' : 'Could not initialize the root .env. Check the file type, encoding and permissions.');
  process.exitCode = 1;
}
