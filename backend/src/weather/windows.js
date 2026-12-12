export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const IST_OFFSET_MS = 5.5 * HOUR_MS;
export const BUFFER_MS = HOUR_MS / 2;

/** Parse an hourly UTC label without depending on the host's time zone. */
export function parseUtcHour(raw) {
  if (
    typeof raw !== 'string' ||
    raw !== raw.trim() ||
    !/^\d{4}-\d\d-\d\dT\d\d:00(?::00(?:\.0{1,3})?)?Z?$/.test(raw)
  )
    return null;
  const prefix = raw.slice(0, 16);
  const ms = Date.parse(`${prefix}:00.000Z`);
  // Date.parse accepts some overflowing calendar dates, e.g. February 30.
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(`${prefix}:`) ? ms : null;
}

export function istDay(ms) {
  assertTimestamp(ms);
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function istDayStart(day) {
  const utc = typeof day === 'string' ? parseUtcHour(`${day}T00:00`) : null;
  if (utc === null) throw new RangeError('Expected an IST calendar date (YYYY-MM-DD).');
  return utc - IST_OFFSET_MS;
}

function assertTimestamp(ms) {
  if (!Number.isSafeInteger(ms) || Math.abs(ms) > 8_640_000_000_000_000 - DAY_MS)
    throw new RangeError('Expected a valid UTC epoch in milliseconds.');
}

function blockSize(hours) {
  if (!Number.isInteger(hours) || hours <= 0 || 24 % hours !== 0)
    throw new RangeError('Expected a block that divides a 24-hour local day.');
  return hours * HOUR_MS;
}

export function windowForEnd(end, hours) {
  assertTimestamp(end);
  const duration = blockSize(hours);
  if ((end + IST_OFFSET_MS) % duration !== 0)
    throw new RangeError('Window end must fall on an IST block boundary.');
  return { start: end - duration, end, hours };
}

/** Returns oldest-first, excluding any window still inside the data buffer. */
export function completedWindows(nowMs, hours, count, bufferMs = BUFFER_MS) {
  assertTimestamp(nowMs);
  const duration = blockSize(hours);
  if (!Number.isSafeInteger(count) || count < 0 || count > 100_000)
    throw new RangeError('Expected a non-negative bounded window count.');
  if (!Number.isSafeInteger(bufferMs) || bufferMs < 0)
    throw new RangeError('Expected a non-negative data lag in milliseconds.');
  const lastEnd =
    Math.floor((nowMs - bufferMs + IST_OFFSET_MS) / duration) * duration - IST_OFFSET_MS;
  if (count === 0) return [];
  assertTimestamp(lastEnd - count * duration);
  return Array.from({ length: count }, (_, i) =>
    windowForEnd(lastEnd - (count - i - 1) * duration, hours),
  );
}

/** Provider UTC-hour labels, exactly once each in the half-open IST interval. */
export function sampleTimes({ start, end }) {
  assertTimestamp(start);
  assertTimestamp(end);
  const count = (end - start) / HOUR_MS;
  if (!Number.isInteger(count) || count < 1 || count > 24)
    throw new RangeError('Expected a whole number of hourly samples within a day.');
  const first = Math.ceil(start / HOUR_MS) * HOUR_MS;
  return Array.from({ length: count }, (_, i) => first + i * HOUR_MS);
}
