import mongoose from 'mongoose';
import {
  MongoTargetError,
  openMongoClient,
  readMongoTarget,
  transactionTopology,
} from './mongoTarget.js';

// Mongoose compiles models before boot. Allow schema initialization to wait for
// connection; bound ordinary operation buffering and reject traffic until indexes exist.
mongoose.set('bufferCommands', true);
mongoose.set('bufferTimeoutMS', 1500);
let indexesReady = false;
export const databaseReady = () => indexesReady && mongoose.connection.readyState === 1;
mongoose.set('strictQuery', 'throw');

export async function connectDatabase(input) {
  indexesReady = false;
  // Retain the named URI shorthand for injected local fixtures, independent of process.env.
  const target = typeof input === 'string' ? readMongoTarget({ MONGO_URI: input }) : input;
  const client = await openMongoClient(target, 'zylocover-api');
  try {
    await transactionTopology(client.db(target.dbName));
    // Attach the already validated native client only after hello succeeds. All
    // models and Mongoose transactions now use this client's explicit database.
    mongoose.connection.setClient(client);
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    indexesReady = true;
    return mongoose;
  } catch (error) {
    if (mongoose.connection.getClient() === client) await disconnectDatabase();
    else await client.close();
    throw error instanceof MongoTargetError ? error : new MongoTargetError('INITIALIZATION_FAILED');
  }
}

export function disconnectDatabase() {
  indexesReady = false;
  return mongoose.disconnect();
}

export async function probeDatabase(connection = mongoose.connection) {
  if (
    connection.readyState !== 1 ||
    !connection.db ||
    (connection === mongoose.connection && !databaseReady())
  )
    return false;
  try {
    await transactionTopology(connection.db);
    return true;
  } catch {
    return false;
  }
}
