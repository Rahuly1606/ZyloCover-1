import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUFFER_MS,
  DAY_MS,
  HOUR_MS,
  completedWindows,
  istDay,
  istDayStart,
  parseUtcHour,
  sampleTimes,
  windowForEnd,
} from '../src/weather/windows.js';
import { createJsonRequest, ProviderError } from '../src/weather/http.js';

const epoch = (s) => Date.parse(s);
const iso = (ms) => new Date(ms).toISOString();

test('parses timezone-less provider hour labels as UTC and discards overflow dates/offsets', () => {
  const expected = epoch('2026-12-11T22:00:00Z');
  for (const reading of ['2026-12-11T22:00', '2026-12-11T22:00Z', '2026-12-11T22:00:00.000Z']) {
    assert.equal(parseUtcHour(reading), expected);
  }
  for (const reading of [
    null,
    1800,
    '2026-12-11',
    '2026-12-11T22:00\n',
    '2026-12-11T22:30',
    '2026-12-11T22:00+05:30',
    '2026-02-30T00:00',
    '2026-12-11T24:00',
    '2026-12-11T22:00:01',
  ]) {
    assert.equal(parseUtcHour(reading), null, String(reading));
  }
  assert.equal(istDay(epoch('2026-12-11T18:29:59.999Z')), '2026-12-11');
  assert.equal(istDay(epoch('2026-12-11T18:30:00.000Z')), '2026-12-12');
  assert.equal(iso(istDayStart('2026-12-12')), '2026-12-11T18:30:00.000Z');
  assert.throws(() => istDayStart('2026-02-30'), RangeError);
});

test('daily tumbling uses midnight IST and adds a full 30-minute buffer across month/year boundaries', () => {
  const before = completedWindows(epoch('2026-12-31T18:59:59.999Z'), 24, 2);
  const on = completedWindows(epoch('2026-12-31T19:00:00Z'), 24, 2);
  assert.equal(on[1].end - on[1].start, DAY_MS);
  assert.equal(BUFFER_MS, HOUR_MS / 2);
  assert.deepEqual(
    before.map((w) => iso(w.end)),
    ['2026-12-29T18:30:00.000Z', '2026-12-30T18:30:00.000Z'],
  );
  assert.deepEqual(
    on.map((w) => iso(w.end)),
    ['2026-12-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'],
  );
  assert.equal(istDay(on[1].end - 1), '2026-12-31');
  const labels = sampleTimes(on[1]);
  assert.equal(labels.length, 24);
  assert.equal(iso(labels[0]), '2026-12-30T19:00:00.000Z');
  assert.equal(iso(labels.at(-1)), '2026-12-31T18:00:00.000Z');
});

test('heat windows are aligned to 0, 3, 6… IST and share no provider hour', () => {
  const before = completedWindows(epoch('2026-12-11T21:59:59.999Z'), 3, 2);
  const after = completedWindows(epoch('2026-12-11T22:00:00Z'), 3, 2);
  assert.equal(iso(before.at(-1).end), '2026-12-11T18:30:00.000Z');
  assert.equal(iso(after.at(-1).end), '2026-12-11T21:30:00.000Z');
  assert.equal(after[0].end, after[1].start);
  assert.deepEqual(sampleTimes(after.at(-1)).map(iso), [
    '2026-12-11T19:00:00.000Z',
    '2026-12-11T20:00:00.000Z',
    '2026-12-11T21:00:00.000Z',
  ]);
  assert.equal(new Set(after.flatMap(sampleTimes)).size, 6);
  assert.deepEqual(windowForEnd(after[1].end, 3), after[1]);
  assert.throws(() => windowForEnd(after[1].end + 1, 3), RangeError);
});

const origin = 'https://weather.example.invalid';
const ok = () => Response.json({ available: true });

test('HTTP uses GET, never follows redirects, and retries network and 5xx with exponential jitter', async () => {
  const waits = [],
    urls = [];
  const request = createJsonRequest({
    random: () => 0.5,
    sleep: async (ms) => waits.push(ms),
    fetchImpl: async (url, options) => {
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['X-API-Key'], 'synthetic-key');
      assert.ok(options.signal instanceof AbortSignal);
      urls.push(String(url));
      if (urls.length === 1) throw new Error('untrusted raw exception');
      if (urls.length === 2) return new Response('error', { status: 502 });
      if (urls.length === 3) return new Response('error', { status: 503 });
      return ok();
    },
  });
  assert.deepEqual(
    await request(`${origin}/hourly`, { headers: { 'X-API-Key': 'synthetic-key' } }),
    { available: true },
  );
  assert.deepEqual(waits, [250, 500, 1000]);
  assert.equal(urls.length, 4);
});

test('429 respects Retry-After seconds and HTTP dates', async () => {
  let attempt = 0;
  const now = epoch('2026-12-11T15:00:00Z');
  const waits = [];
  const request = createJsonRequest({
    now: () => now,
    random: () => 0.5,
    sleep: async (ms) => waits.push(ms),
    fetchImpl: async () => {
      attempt++;
      if (attempt === 1)
        return new Response('error', { status: 429, headers: { 'Retry-After': '3' } });
      if (attempt === 2)
        return new Response('error', {
          status: 429,
          headers: { 'Retry-After': new Date(now + 5000).toUTCString() },
        });
      return ok();
    },
  });
  assert.equal((await request(origin)).available, true);
  assert.deepEqual(waits, [3000, 5000]);
});

test('long Retry-After defers that origin without delaying fallback or leaking raw provider details', async () => {
  let networkCalls = 0;
  let now = 40_000;
  const request = createJsonRequest({
    now: () => now,
    sleep: async () => assert.fail('do not sleep past the cycle budget'),
    fetchImpl: async (url) => {
      networkCalls++;
      return url.origin === origin && networkCalls === 1
        ? new Response('upstream-private-payload', {
            status: 429,
            headers: { 'Retry-After': '120' },
          })
        : ok();
    },
  });
  const retryError = (e) =>
    e instanceof ProviderError &&
    e.code === 'RATE_LIMITED' &&
    e.retryAfterMs === 120_000 &&
    !e.message.includes('upstream-private-payload');
  await assert.rejects(request(origin), retryError);
  await assert.rejects(request(`${origin}/other-path`), retryError);
  assert.equal(networkCalls, 1);
  assert.equal((await request('https://fallback.example.invalid')).available, true);
  now += 120_000;
  assert.equal((await request(origin)).available, true);
  assert.equal(networkCalls, 3);
});

test('a timeout also includes JSON body read and disposes of the timed-out stream', async () => {
  let canceled = false;
  let fetches = 0;
  const request = createJsonRequest({
    timeoutMs: 10,
    retries: 1,
    sleep: async () => {},
    fetchImpl: async () => {
      fetches++;
      if (fetches === 1)
        return new Response(
          new ReadableStream({
            cancel: () => {
              canceled = true;
            },
          }),
        );
      return ok();
    },
  });
  assert.equal((await request(origin)).available, true);
  assert.equal(fetches, 2);
  assert.equal(canceled, true);
});

test('client cancellation interrupts noncooperative I/O and does not retry', async () => {
  const controller = new AbortController();
  let fetches = 0;
  const request = createJsonRequest({
    timeoutMs: 500,
    fetchImpl: () => {
      fetches++;
      queueMicrotask(() => controller.abort(new Error('sensitive-upstream-exception')));
      return new Promise(() => {});
    },
  });
  await assert.rejects(request(origin, { signal: controller.signal }), (e) => {
    assert.equal(e.code, 'ABORTED');
    assert.doesNotMatch(e.message, /sensitive/);
    return true;
  });
  assert.equal(fetches, 1);
});

test('malformed JSON, 4xx, oversized bodies and scalar data fail once without retries', async () => {
  for (const [make, code] of [
    [() => new Response('internal request detail ['), 'INVALID_JSON'],
    [() => new Response('untrusted message', { status: 401 }), 'HTTP_ERROR'],
    [() => new Response('redirect', { status: 302 }), 'HTTP_ERROR'],
    [() => Response.json('not an object'), 'INVALID_RESPONSE'],
    [() => new Response('x'.repeat(128)), 'BODY_LIMIT'],
  ]) {
    let fetches = 0;
    const request = createJsonRequest({
      maxBytes: 64,
      fetchImpl: async () => {
        fetches++;
        return make();
      },
      sleep: async () => assert.fail('permanent input errors must not retry'),
    });
    await assert.rejects(request(`${origin}/requested?apiKey=synthetic-never-leak`), (e) => {
      assert.equal(e.code, code);
      assert.doesNotMatch(e.message, /apiKey|untrusted|internal request|synthetic|example.invalid/);
      return true;
    });
    assert.equal(fetches, 1);
  }
});
