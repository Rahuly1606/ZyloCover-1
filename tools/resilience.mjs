// Synthetic data only. Always start a new, loopback-only replica set.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { withLease } from "../backend/src/jobs/lease.js";
const requireBackend = createRequire(
  new URL("../backend/package.json", import.meta.url),
);
const mongoose = requireBackend("mongoose");
const { MongoMemoryReplSet } = requireBackend("mongodb-memory-server-core");
const rs = await MongoMemoryReplSet.create({
  binary: { version: process.env.MONGOMS_VERSION || "7.0.24" },
  instanceOpts: Array.from({ length: 3 }, () => ({
    launchTimeout: 60000,
    args: ["--wiredTigerCacheSizeGB", "0.25"],
  })),
  replSet: {
    count: 3,
    name: "zyloResilience",
    ip: "127.0.0.1",
    storageEngine: "wiredTiger",
  },
});
try {
  await mongoose.connect(rs.getUri("disposable"), {
    serverSelectionTimeoutMS: 45000,
  });
  const db = mongoose.connection.db;
  const ledger = db.collection("synthetic_ledger");
  await ledger.createIndex({ authorization: 1 }, { unique: true });
  const seed = Array.from({ length: 100 }, (_, i) => ({
    authorization: i,
    amountPaise: 100 + i,
  }));
  await ledger.insertMany(seed, { writeConcern: { w: "majority" } });
  const before = (await db.admin().command({ hello: 1 })).primary;
  await db
    .admin()
    .command({ replSetStepDown: 15, secondaryCatchUpPeriodSecs: 8 })
    .catch((err) => {
      if (err.name !== "MongoNetworkError") throw err;
    });
  let primary;
  for (let i = 0; i < 30; i++) {
    await delay(500);
    const hello = await db.admin().command({ hello: 1 });
    if (hello.isWritablePrimary && hello.primary !== before) {
      primary = hello.primary;
      break;
    }
  }
  assert.ok(primary, "a different primary must be elected");
  assert.equal(await ledger.countDocuments(), seed.length);
  await mongoose.connection.transaction(async (session) => {
    await ledger.insertOne(
      { authorization: 100, amountPaise: 200 },
      { session },
    );
  });
  const jobs = await Promise.all(
    Array.from({ length: 12 }, () =>
      withLease("synthetic", async () => {
        await delay(2000);
        return true;
      }),
    ),
  );
  assert.equal(jobs.filter(Boolean).length, 1);
  assert.equal(await ledger.countDocuments(), 101);
  console.log(
    "Three-member failover passed. Majority writes survived, a new transaction committed and one of 12 concurrent jobs ran.",
  );
} finally {
  await mongoose.disconnect();
  await rs.stop();
}
