import { BlockList, isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import ConnectionString from 'mongodb-connection-string-url';
import { mongo } from 'mongoose';

// Use the same native driver that owns Mongoose's sessions, not the driver
// installed by the dev-only replica-set fixture. Client construction does no DB I/O.
const { MongoClient } = mongo;
const messages = {
  INVALID_URI: 'Invalid MONGO_URI or unsupported connection option.',
  INVALID_DATABASE: 'Specify a safe, named, non-system database in MONGO_URI or MONGO_DB_NAME.',
  DATABASE_MISMATCH: 'The URI database and MONGO_DB_NAME must match exactly.',
  INVALID_MODE: 'MONGO_MODE must be local or hosted when set.',
  INVALID_ENDPOINT:
    'Use TCP endpoints appropriate for MONGO_MODE; do not mix local endpoints into a hosted target.',
  TLS_REQUIRED:
    'Hosted MongoDB connections require TLS with certificate and hostname verification.',
  CONNECTION_FAILED: 'MongoDB connection failed. Check connectivity, TLS and authentication.',
  PROBE_FAILED: 'MongoDB did not answer the readiness commands.',
  UNSUPPORTED_TOPOLOGY:
    'A writable, session-capable MongoDB replica set or mongos supporting transactions is required.',
  INITIALIZATION_FAILED: 'Database model or index initialization failed.',
  TRANSACTION_FAILED:
    'The read-only transaction failed. Check transaction support and read permission on the selected database.',
};

export class MongoTargetError extends Error {
  constructor(code) {
    super(messages[code]);
    this.code = code;
  }
}

// The driver also accepts low-level Node socket/TLS, proxy and diagnostic
// options in a URI. Expose connection-string settings for this app, not those
// escape hatches (or a third way to specify dbName via the query string).
const uriOptions = new Set(
  [
    'appName',
    'authSource',
    'authMechanism',
    'authMechanismProperties',
    'compressors',
    'replicaSet',
    'directConnection',
    'loadBalanced',
    'srvMaxHosts',
    'srvServiceName',
    'retryReads',
    'retryWrites',
    'readPreference',
    'readConcernLevel',
    'journal',
    'w',
    'wtimeoutMS',
    'maxPoolSize',
    'connectTimeoutMS',
    'serverSelectionTimeoutMS',
    'socketTimeoutMS',
    'waitQueueTimeoutMS',
    'tls',
    'ssl',
    'tlsCAFile',
    'tlsCRLFile',
    'tlsCertificateKeyFile',
    'tlsCertificateKeyFilePassword',
    'tlsInsecure',
    'tlsAllowInvalidCertificates',
    'tlsAllowInvalidHostnames',
  ].map((key) => key.toLowerCase()),
);
const quiet = Object.freeze({
  default: 'off',
  command: 'off',
  topology: 'off',
  serverSelection: 'off',
  connection: 'off',
  client: 'off',
});
const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8);
loopback.addAddress('::1', 'ipv6');

function endpointKind(host) {
  if (!host) throw new MongoTargetError('INVALID_ENDPOINT'); // includes Unix sockets
  const name = host.toLowerCase().replace(/\.$/, '');
  const family = isIP(name) === 6 ? 'ipv6' : 'ipv4';
  if (host.toLowerCase() === 'mongo') return 'compose';
  if (name === 'localhost' || loopback.check(name, family)) return 'loopback';
  // Fail closed on ambiguous local aliases (including abbreviated/numeric IPv4)
  // and wildcard bind addresses. Do not resolve any DNS names to grant exemptions.
  const ascii = family === 'ipv6' ? name : domainToASCII(name);
  if (
    !ascii ||
    ['localhost', 'mongo', '0.0.0.0', '::', '::ffff:0:0'].includes(ascii) ||
    ascii.endsWith('.localhost') ||
    loopback.check(ascii, family)
  ) {
    throw new MongoTargetError('INVALID_ENDPOINT');
  }
  return 'remote';
}

function validName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 63 &&
    !/[^A-Za-z0-9_-]/.test(name) &&
    !['admin', 'config', 'local'].includes(name.toLowerCase())
  );
}

export function readMongoTarget(
  { MONGO_URI: uri, MONGO_DB_NAME: explicitName, MONGO_MODE: mode } = process.env,
) {
  try {
    if (mode !== undefined && !['local', 'hosted'].includes(mode))
      throw new MongoTargetError('INVALID_MODE');
    if (typeof uri !== 'string' || /[#\s]/u.test(uri)) throw new MongoTargetError('INVALID_URI');
    const url = new ConnectionString(uri);
    const pathName = decodeURIComponent(url.pathname.slice(1)) || undefined;
    // An empty optional slot in a generated .env or in Compose means omitted.
    // This still rejects a pathless URI unless a non-empty database was specified.
    const dbName = explicitName === undefined || explicitName === '' ? pathName : explicitName;
    if (!validName(dbName) || (pathName !== undefined && !validName(pathName)))
      throw new MongoTargetError('INVALID_DATABASE');
    if (pathName !== undefined && pathName !== dbName)
      throw new MongoTargetError('DATABASE_MISMATCH');

    const seen = new Set();
    for (const key of url.searchParams.keys()) {
      const normalized = key.toLowerCase();
      if (!uriOptions.has(normalized) || seen.has(normalized))
        throw new MongoTargetError('INVALID_URI');
      seen.add(normalized);
    }
    // Inspect the driver's actual TCP seed list (or unresolved SRV name) and
    // interpreted options. In particular, do not use URL.hostname on a seed list.
    const base = {
      dbName,
      readPreference: 'primary',
      maxPoolSize: 20,
      mongodbLogComponentSeverities: quiet,
    };
    const parsed = new MongoClient(uri, base).options;
    const hosts = parsed.srvHost ? [parsed.srvHost] : parsed.hosts.map((address) => address.host);
    const kinds = hosts.map(endpointKind);
    const local =
      !url.isSRV &&
      (kinds.every((kind) => kind === 'loopback') ||
        (kinds.length === 1 && kinds[0] === 'compose'));
    if (
      (mode === 'hosted' && kinds.some((kind) => kind !== 'remote')) ||
      (mode === 'local' && !local)
    )
      throw new MongoTargetError('INVALID_ENDPOINT');
    if (
      !local &&
      (parsed.tls === false || parsed.rejectUnauthorized === false || parsed.checkServerIdentity)
    )
      throw new MongoTargetError('TLS_REQUIRED');

    const options = {
      ...base,
      ...(!local && { tls: true, rejectUnauthorized: true }),
      serverSelectionTimeoutMS: local ? 3000 : 8000,
      connectTimeoutMS: local ? 3000 : 8000,
      waitQueueTimeoutMS: 5000,
      socketTimeoutMS: 15000,
    };
    // Keep the URI in the closure, not in diagnostics or the printable target.
    return Object.freeze({
      dbName,
      local,
      createClient: (appName) => new MongoClient(uri, { ...options, appName }),
    });
  } catch (error) {
    throw error instanceof MongoTargetError ? error : new MongoTargetError('INVALID_URI');
  }
}

export async function openMongoClient(target, appName) {
  let client;
  try {
    client = target.createClient(appName);
    await client.connect();
    return client;
  } catch {
    await client?.close().catch(() => {});
    throw new MongoTargetError('CONNECTION_FAILED');
  }
}

export async function transactionTopology(db) {
  let pong, hello;
  try {
    const admin = db.admin();
    const options = { readPreference: 'primary' };
    [pong, hello] = await Promise.all([
      admin.command({ ping: 1, maxTimeMS: 2000 }, options),
      admin.command({ hello: 1, maxTimeMS: 2000 }, options),
    ]);
  } catch {
    throw new MongoTargetError('PROBE_FAILED');
  }
  if (pong?.ok !== 1 || hello?.ok !== 1) throw new MongoTargetError('PROBE_FAILED');
  if (
    hello.isWritablePrimary === true &&
    Number.isInteger(hello.logicalSessionTimeoutMinutes) &&
    hello.logicalSessionTimeoutMinutes > 0
  ) {
    // Transactions arrived in MongoDB 4.0 (wire 7) for replica sets, 4.2 (8) for mongos.
    if (hello.msg === 'isdbgrid' && hello.maxWireVersion >= 8) return 'mongos';
    if (typeof hello.setName === 'string' && hello.setName && hello.maxWireVersion >= 7)
      return 'replicaSet';
  }
  throw new MongoTargetError('UNSUPPORTED_TOPOLOGY');
}
