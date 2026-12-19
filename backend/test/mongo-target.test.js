import assert from 'node:assert/strict';
import test from 'node:test';
import { readMongoTarget, MongoTargetError } from '../src/config/mongoTarget.js';
import { readConfig } from '../src/config/env.js';
import { probeDatabase } from '../src/config/database.js';

// Reserved names are configuration examples only. No client here calls connect().
const target = (uri, env = {}) => readMongoTarget({ MONGO_URI: uri, ...env });
const code = (expected) => (error) => error instanceof MongoTargetError && error.code === expected;

test('URI database and explicit database resolve to the same native client database', () => {
  for (const t of [
    target('mongodb://localhost/zylo_demo'),
    target('mongodb://localhost', { MONGO_DB_NAME: 'zylo_demo' }),
    target('mongodb://localhost/?authSource=admin', { MONGO_DB_NAME: 'zylo_demo' }),
    target('mongodb://localhost/zylo%5Fdemo', { MONGO_DB_NAME: 'zylo_demo' }),
  ]) {
    assert.equal(t.dbName, 'zylo_demo');
    assert.equal(t.createClient('test').db().databaseName, 'zylo_demo');
  }
  assert.equal(target('mongodb://localhost/test').dbName, 'test'); // explicitly named, not a fallback
  assert.throws(
    () => target('mongodb://localhost/first', { MONGO_DB_NAME: 'First' }),
    code('DATABASE_MISMATCH'),
  );
  for (const uri of [
    'mongodb://localhost',
    'mongodb://localhost/?authSource=admin',
    'mongodb+srv://cluster.invalid/',
  ]) {
    assert.throws(() => target(uri), code('INVALID_DATABASE'));
  }
  for (const name of ['', 'admin', 'Local', 'CONFIG', 'a/b', 'a.b', 'a b', 'a$b', 'x'.repeat(64)]) {
    assert.throws(
      () => target('mongodb://localhost/', { MONGO_DB_NAME: name }),
      code('INVALID_DATABASE'),
    );
    assert.throws(
      () => target(`mongodb://localhost/${encodeURIComponent(name)}`),
      code('INVALID_DATABASE'),
    );
  }
  assert.equal(target('mongodb://localhost/good', { MONGO_DB_NAME: '' }).dbName, 'good');
  assert.throws(() => target('mongodb://localhost/good?dBName=test'), code('INVALID_URI'));
});

test('SRV and standard seed lists keep driver semantics, verified TLS and bounded timeouts', () => {
  const standard = target(
    'mongodb://reader:p%40ss%2Fword@one.invalid:27018,two.invalid:27019/app?authSource=admin&replicaSet=rs0&serverSelectionTimeoutMS=0&socketTimeoutMS=0',
  );
  const srv = target('mongodb+srv://cluster.invalid/?retryWrites=true&w=majority&appName=demo', {
    MONGO_DB_NAME: 'app',
    MONGO_MODE: 'hosted',
  });
  for (const t of [standard, srv, target('mongodb://a.invalid/app?ssl=true')]) {
    const client = t.createClient('test');
    assert.equal(t.local, false);
    assert.equal(client.db().databaseName, 'app');
    assert.equal(client.options.tls, true);
    assert.equal(client.options.rejectUnauthorized, true);
    assert.equal(client.options.checkServerIdentity, undefined); // native TLS hostname verification
    for (const key of [
      'connectTimeoutMS',
      'serverSelectionTimeoutMS',
      'socketTimeoutMS',
      'waitQueueTimeoutMS',
    ]) {
      assert.ok(client.options[key] > 0 && client.options[key] <= 30000);
    }
  }
  const options = standard.createClient('test').options;
  assert.equal(options.hosts.length, 2);
  assert.deepEqual(
    options.hosts.map((h) => h.port),
    [27018, 27019],
  );
  assert.equal(options.replicaSet, 'rs0');
  assert.equal(options.credentials.source, 'admin');
  assert.throws(
    () => target('mongodb://a.invalid,b.invalid/app?directConnection=true'),
    code('INVALID_URI'),
  );
  assert.throws(() => target('mongodb+srv://a.invalid:27017/app'), code('INVALID_URI'));
});

test('hosted policy applies with or without an explicit mode and rejects verification overrides', () => {
  for (const prefix of [
    'mongodb://one.invalid,two.invalid/app?',
    'mongodb+srv://cluster.invalid/app?',
  ]) {
    for (const option of [
      'TLS=false',
      'sSl=false',
      'tlsInsecure=true',
      'tlsAllowInvalidCertificates=true',
      '%74lsAllowInvalidHostnames=true',
    ]) {
      assert.throws(() => target(prefix + option), code('TLS_REQUIRED'));
    }
    for (const option of [
      'tls=true&TLS=false',
      'ssl=true&tls=false',
      'tlsDisableCertificateRevocationCheck=true',
      'tlsDisableOCSPEndpointCheck=true',
      'rejectUnauthorized=false',
      'checkServerIdentity=no',
      'servername=other.invalid',
      'proxyHost=other.invalid',
      'enableTrace=true',
    ]) {
      assert.throws(() => target(prefix + option), code('INVALID_URI'));
    }
  }
});

test('only loopback seed lists or a single Compose mongo qualify for local policy', () => {
  for (const hosts of [
    'localhost',
    '127.0.0.1:27111',
    '[::1]:27112',
    'localhost:27017,127.0.0.2:27018',
    'mongo:27017',
  ]) {
    assert.equal(target(`mongodb://${hosts}/fixture`, { MONGO_MODE: 'local' }).local, true);
    assert.throws(
      () => target(`mongodb://${hosts}/fixture`, { MONGO_MODE: 'hosted' }),
      code('INVALID_ENDPOINT'),
    );
  }
  for (const hosts of [
    'mongo,mongo',
    'mongo,127.0.0.1',
    'localhost,a.invalid',
    'b.invalid,127.0.0.1',
    'mongo,a.invalid',
  ]) {
    assert.equal(target(`mongodb://${hosts}/fixture`).local, false);
    assert.throws(
      () => target(`mongodb://${hosts}/fixture`, { MONGO_MODE: 'hosted' }),
      code('INVALID_ENDPOINT'),
    );
  }
  for (const hosts of [
    '127.1',
    '0x7f000001',
    '[::ffff:127.0.0.1]',
    'foo.localhost',
    '0.0.0.0',
    '[::]',
    '%2Ftmp%2Fmongo.sock',
  ]) {
    assert.throws(
      () => target(`mongodb://${hosts}/fixture`, { MONGO_MODE: 'hosted' }),
      code('INVALID_ENDPOINT'),
    );
  }
  assert.throws(
    () => target('mongodb+srv://localhost/fixture', { MONGO_MODE: 'hosted' }),
    code('INVALID_ENDPOINT'),
  );
  assert.throws(
    () => target('mongodb://a.invalid/fixture', { MONGO_MODE: 'local' }),
    code('INVALID_ENDPOINT'),
  );
  assert.throws(
    () => target('mongodb://localhost/fixture', { MONGO_MODE: 'typo' }),
    code('INVALID_MODE'),
  );
});

test('server configuration validates before boot and errors do not quote URI inputs', () => {
  const env = {
    MONGO_URI: 'mongodb+srv://probe.invalid/',
    MONGO_DB_NAME: 'demo',
    MONGO_MODE: 'hosted',
    JWT_SECRET: 'a'.repeat(32),
    AI_INTERNAL_KEY: 'b'.repeat(32),
  };
  assert.equal(readConfig(env).mongoTarget.dbName, 'demo');
  for (const uri of [
    'mongodb://fake_user:fake_password@probe.invalid/%XX',
    'mongodb://fake_user:fake_password@probe.invalid:a/demo',
    'mongodb://probe.invalid/demo?fake_password=x',
    'mongodb://fake_user:fake_password@localhost/demo',
  ]) {
    assert.throws(
      () => readConfig({ ...env, MONGO_URI: uri }),
      (error) => {
        assert.ok(error instanceof MongoTargetError);
        assert.doesNotMatch(String(error), /mongodb:\/\/|probe\.invalid|fake_user|fake_password/);
        assert.equal(error.cause, undefined);
        return true;
      },
    );
  }
});

test('readiness requires a writable session/transaction-capable replica set or mongos', async () => {
  const hello = {
    ok: 1,
    isWritablePrimary: true,
    logicalSessionTimeoutMinutes: 30,
    maxWireVersion: 21,
  };
  const probe = (response, pong = { ok: 1 }) =>
    probeDatabase({
      readyState: 1,
      db: { admin: () => ({ command: async (cmd) => (cmd.ping ? pong : response) }) },
    });
  assert.equal(await probe({ ...hello, setName: 'fixture' }), true);
  assert.equal(await probe({ ...hello, msg: 'isdbgrid' }), true);
  for (const change of [
    {},
    { setName: 'rs', isWritablePrimary: false },
    { setName: 'rs', logicalSessionTimeoutMinutes: null },
    { setName: 'rs', maxWireVersion: 6 },
    { msg: 'isdbgrid', logicalSessionTimeoutMinutes: undefined },
    { msg: 'isdbgrid', maxWireVersion: 7 },
  ]) {
    assert.equal(await probe({ ...hello, ...change }), false);
  }
  assert.equal(await probe({ ...hello, setName: 'rs' }, { ok: 0 }), false);
});

test('production rejects demo configuration, insecure origins and reused service secrets', () => {
  const base = {
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb+srv://probe.invalid/',
    MONGO_DB_NAME: 'demo',
    MONGO_MODE: 'hosted',
    JWT_SECRET: 'a'.repeat(32),
    AI_INTERNAL_KEY: 'b'.repeat(32),
    CORS_ORIGINS: 'https://demo.invalid',
    AI_URL: 'https://private.invalid',
  };
  assert.equal(readConfig(base).nodeEnv, 'production');
  for (const [key, value] of Object.entries({
    AI_URL: 'http://remote.invalid',
    CORS_ORIGINS: 'http://demo.invalid',
    ENABLE_DEMO_SEED: 'true',
    AI_INTERNAL_KEY: base.JWT_SECRET,
  })) {
    assert.throws(() => readConfig({ ...base, [key]: value }), new RegExp(key));
  }
  assert.throws(
    () => readConfig({ ...base, MONGO_MODE: 'local', MONGO_URI: 'mongodb://127.0.0.1/demo' }),
    /MONGO_URI/,
  );
});
