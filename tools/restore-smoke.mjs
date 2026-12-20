// No bind mounts, published ports, app credentials or access to existing databases.
import { execFileSync } from "node:child_process";
const script = `set -eu
mongod --bind_ip 127.0.0.1 --fork --logpath /tmp/restore.log --wiredTigerCacheSizeGB 0.25
mongosh --quiet source --eval 'db.payouts.createIndex({event:1},{unique:true});db.payouts.insertMany([{event:1,amount:28000},{event:2,amount:7000}]);'
mongodump --db source --archive=/tmp/test.archive --gzip --quiet
mongorestore --archive=/tmp/test.archive --gzip --nsFrom='source.*' --nsTo='restored.*' --quiet
mongosh --quiet restored --eval 'const rows=db.payouts.find().sort({event:1}).toArray(); if(rows.length!==2||rows[0].amount!==28000||rows[1].amount!==7000||!db.payouts.getIndexes().some(i=>i.unique&&i.key.event===1)) quit(1);'
`;
execFileSync(
  "docker",
  ["run", "--rm", "--network", "none", "mongo:7.0.24", "sh", "-ec", script],
  { stdio: "inherit", timeout: 120000 },
);
console.log(
  "Isolated archive round trip passed for simulated balances and a unique event index.",
);
