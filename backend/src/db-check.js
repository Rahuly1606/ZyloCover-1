import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MongoTargetError,
  openMongoClient,
  readMongoTarget,
  transactionTopology,
} from './config/mongoTarget.js';

// Native driver only: opening a Db/Collection handle does not create it. Do
// not import application models, initialize indexes, seed, or commit this probe.
export async function checkReadOnly(client, dbName) {
  const db = client.db(dbName);
  const topology = await transactionTopology(db);
  try {
    await client.withSession(async (session) => {
      session.startTransaction({ readConcern: { level: 'snapshot' }, readPreference: 'primary' });
      try {
        await db
          .collection('plans')
          .findOne({}, { session, projection: { _id: 1 }, maxTimeMS: 4000 });
      } finally {
        await session.abortTransaction();
      }
    });
  } catch {
    throw new MongoTargetError('TRANSACTION_FAILED');
  }
  return { ok: true, database: dbName, topology, transaction: 'read-only' };
}

export async function runDbCheck(env = process.env) {
  const target = readMongoTarget(env);
  const client = await openMongoClient(target, 'zylocover-db-check');
  try {
    return await checkReadOnly(client, target.dbName);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await runDbCheck()));
  } catch (error) {
    console.error(
      JSON.stringify({
        ok: false,
        error: error instanceof MongoTargetError ? error.code : 'CHECK_FAILED',
      }),
    );
    process.exitCode = 1;
  }
}
