// No raw URLs, query strings, request bodies, headers, database URIs or exceptions.
const keys = [
  'requestId',
  'method',
  'route',
  'status',
  'durationMs',
  'port',
  'delayMs',
  'provider',
  'city',
  'type',
  'windowEnd',
  'reason',
  'created',
  'duplicate',
  'rejected',
  'conflict',
  'error',
  'skipped',
];
export function log(event, attributes = {}) {
  const record = { time: new Date().toISOString(), event };
  for (const key of keys) {
    if (Object.hasOwn(attributes, key)) record[key] = attributes[key];
  }
  process.stdout.write(`${JSON.stringify(record)}\n`);
}
