// Read-only acceptance checks for an ALREADY RUNNING local (default) or hosted Compose project.
// Never create fixtures, start containers, change a balance or print credentials.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--hosted')) {
  console.error('Usage: node tools/compose-smoke.mjs [--hosted]');
  process.exit(2);
}
const hosted = args[0] === '--hosted';
const mode = hosted ? 'HOSTED' : 'LOCAL';
const composeFile = hosted ? 'compose.hosted.yaml' : 'compose.yaml';
const binding = '127.0.0.1:5173';
const base = `http://${binding}`;
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
async function get(path, status) {
  const r = await fetch(base + path, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  expect(r.status === status, `${path}: expected HTTP ${status}, received ${r.status}.`);
  return r;
}
function composeRead(args, check, parse = (s) => s) {
  // Fixed commands, argument arrays and no shell, including on Windows.
  try {
    const output = execFileSync('docker', ['compose', '-f', composeFile, ...args], {
      cwd, windowsHide: true, encoding: 'utf8', timeout: hosted ? 45000 : 15000,
      maxBuffer: 16384, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parse(output.trim());
  } catch {
    // Driver/Compose output can contain credentials. Never echo it on failure.
    throw new Error(`${check} failed. Inspect docker compose -f ${composeFile} ps -a in the repo root.`);
  }
}
function inside(service, args, check) {
  return composeRead(['exec', '-T', service, ...args], check, JSON.parse);
}
const aiCheck = `const r = await fetch('http://ai:8000/health', {redirect:'error', signal:AbortSignal.timeout(5000)});
  if (!r.ok) process.exit(1);
  console.log(JSON.stringify({ok:(await r.json()).status === 'ok'}));`;
const localMongoCheck = `const hello = db.getSiblingDB('admin').runCommand({hello:1});
  const z = db.getSiblingDB('zylocover');
  const workers = ['mira@zylo.example', 'dev@zylo.example', 'tara@zylo.example'];
  const seededOwners = z.users.find({email:{$in:workers.slice(0,2)},role:'worker'}, {_id:1}).toArray();
  const ownersWithPolicy = z.policies.distinct('ownerId', {ownerId:{$in:seededOwners.map(x=>x._id)}});
  print(JSON.stringify({primary:hello.isWritablePrimary === true && hello.setName === 'rs0',
    admins:z.users.countDocuments({email:'admin@zylo.example',role:'admin'}),
    workers:z.users.countDocuments({email:{$in:workers},role:'worker'}),
    plans:z.plans.countDocuments({seedKey:{$in:['essential','plus']}}),
    coveredDemoOwners:ownersWithPolicy.length}));`;
try {
  console.log(`[${mode}] Read-only Compose smoke (${composeFile}).`);
  // Both projects use the same address. Don't accept HTTP from the other one.
  expect(composeRead(['port', 'frontend', '80'], 'Frontend port lookup') === binding,
    `The selected frontend is not published on ${binding}.`);
  const html = await (await get('/', 200)).text();
  expect(/id=["']root["']/.test(html), 'Frontend did not return its React entry page.');
  expect((await (await get('/healthz', 200)).text()).trim() === 'ready', 'nginx is not ready.');
  const api = await (await get('/api/v1/health', 200)).json().catch(() => null);
  expect(api?.success === true && api.data?.status === 'ready', 'API is not ready through nginx.');
  await get('/api/v1/me', 401);
  console.log('Published frontend, nginx-to-API readiness and unauthenticated access check passed.');
  const ai = inside('backend', ['node', '--input-type=module', '-e', aiCheck], 'Private AI probe');
  expect(ai.ok === true, 'AI readiness did not pass over the private service network.');
  console.log('Internal backend-to-AI health passed (not a model accuracy test).');
  if (hosted) {
    const db = inside('backend', ['node', 'src/db-check.js'], 'Hosted database probe');
    expect(db?.ok === true && typeof db.database === 'string' && db.database.trim().length > 0,
      'Hosted database probe did not identify a ready database.');
    expect(['replicaSet', 'mongos'].includes(db.topology) && db.transaction === 'read-only',
      'Hosted database probe did not confirm a supported topology and read-only transaction.');
    console.log(`[HOSTED] Compose smoke PASS: readiness, private AI and read-only ${db.topology} transaction. No fixtures required.`);
  } else {
    const m = inside('mongo', ['mongosh', '--norc', '--quiet', '--eval', localMongoCheck], 'Local MongoDB probe');
    expect(m.primary === true, 'MongoDB is not the writable rs0 primary.');
    console.log(`Observed demo records: ${m.admins} admin, ${m.workers} workers, ${m.plans} seeded plans, ${m.coveredDemoOwners} seeded owners with a policy record.`);
    expect(m.admins === 1 && m.workers === 3 && m.plans === 2 && m.coveredDemoOwners === 2,
      'The expected local demo fixtures are not present. Inspect docker compose -f compose.yaml logs seed.');
    console.log('[LOCAL] Compose smoke PASS: readiness, private AI and saved demo fixtures.');
  }
} catch (error) {
  console.error(`[${mode}] Compose smoke FAILED: ${error.message}`);
  process.exitCode = 1;
}
