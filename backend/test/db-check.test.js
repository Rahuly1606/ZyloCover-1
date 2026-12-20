import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { checkReadOnly } from '../src/db-check.js';
import { readMongoTarget } from '../src/config/mongoTarget.js';

// Pass only fixture configuration, never inherited database settings or credentials.
const cli = (env) =>
  spawnSync(process.execPath, [fileURLToPath(new URL('../src/db-check.js', import.meta.url))], {
    encoding: 'utf8',
    timeout: 20000,
    env: {
      MONGODB_LOG_COMMAND: 'debug',
      MONGODB_LOG_TOPOLOGY: 'debug',
      MONGODB_LOG_PATH: 'stdout',
      ...env,
    },
  });

test('CLI refuses an invalid hosted target with only a sanitized failure category', () => {
  const res = cli({
    MONGO_URI: 'mongodb://fake_user:fake_password@localhost/fixture',
    MONGO_MODE: 'hosted',
  });
  assert.equal(res.status, 1);
  assert.equal(res.stdout, '');
  assert.deepEqual(JSON.parse(res.stderr), { ok: false, error: 'INVALID_ENDPOINT' });
});

test('native check reads only _id in an aborted transaction on the named disposable replica DB', async () => {
  const rs = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    replSet: { count: 1 },
  });
  let client;
  try {
    const env = { MONGO_URI: rs.getUri(), MONGO_DB_NAME: 'check_fixture' };
    const target = readMongoTarget(env);
    client = target.createClient('test-observer');
    client.monitorCommands = true;
    await client.connect();
    const db = client.db(target.dbName);
    const expected = {
      ok: true,
      database: 'check_fixture',
      topology: 'replicaSet',
      transaction: 'read-only',
    };
    const checkCLI = () => {
      const res = cli(env);
      assert.equal(res.status, 0);
      assert.equal(res.stderr, '');
      assert.equal(res.stdout.trimEnd().split('\n').length, 1);
      assert.deepEqual(JSON.parse(res.stdout), expected);
    };
    checkCLI();
    assert.deepEqual(await db.listCollections({}, { nameOnly: true }).toArray(), []);

    const fixture = { _id: 'not-for-output', detail: 'must not be fetched or printed' };
    await db.collection('plans').insertOne(fixture);
    const commands = [];
    const record = (e) => commands.push(e);
    client.on('commandStarted', record);
    assert.deepEqual(await checkReadOnly(client, target.dbName), expected);
    client.off('commandStarted', record);
    assert.deepEqual(commands.map((e) => e.commandName).sort(), [
      'abortTransaction',
      'find',
      'hello',
      'ping',
    ]);
    const found = commands.find((e) => e.commandName === 'find');
    const aborted = commands.find((e) => e.commandName === 'abortTransaction');
    assert.equal(found.databaseName, target.dbName);
    assert.equal(found.command.startTransaction, true);
    assert.equal(found.command.autocommit, false);
    assert.equal(found.command.readConcern.level, 'snapshot');
    assert.deepEqual(found.command.projection, { _id: 1 });
    assert.ok(found.command.lsid && found.command.txnNumber);
    assert.deepEqual(aborted.command.lsid, found.command.lsid);
    assert.deepEqual(aborted.command.txnNumber, found.command.txnNumber);
    checkCLI();
    assert.deepEqual(await db.collection('plans').find({}).toArray(), [fixture]);
  } finally {
    await client?.close();
    await rs.stop();
  }
});
