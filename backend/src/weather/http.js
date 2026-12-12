import { setTimeout as delay } from 'node:timers/promises';

const MAX_RETRY_WAIT_MS = 30_000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const messages = Object.freeze({
  INVALID_REQUEST: 'Invalid provider request.',
  INVALID_RESPONSE: 'Provider returned an invalid response.',
  INVALID_JSON: 'Provider returned invalid JSON.',
  BODY_LIMIT: 'Provider response exceeded the size limit.',
  HTTP_ERROR: 'Provider returned a non-success status.',
  RATE_LIMITED: 'Provider rate limit reached.',
  NETWORK_ERROR: 'Provider network call failed.',
  TIMEOUT: 'Provider response did not finish in time.',
  ABORTED: 'Provider request cancelled.',
});

// Never attach the request URL, headers, response body or raw exception.
export class ProviderError extends Error {
  constructor(code, { status, retryAfterMs } = {}) {
    super(Object.hasOwn(messages, code) ? messages[code] : messages.INVALID_RESPONSE);
    this.name = 'ProviderError';
    this.code = Object.hasOwn(messages, code) ? code : 'INVALID_RESPONSE';
    if (Number.isInteger(status)) this.status = status;
    if (Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0) this.retryAfterMs = retryAfterMs;
  }
}

function retryAfter(value, nowMs) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const raw = value.trim();
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - nowMs;
  if (!Number.isFinite(ms) && !/^\d+$/.test(raw)) return undefined;
  return Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(ms)));
}

async function untilAborted(signal, work) {
  if (!signal) return work();
  if (signal.aborted) throw signal.reason;
  let onAbort;
  const abort = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([abort, Promise.resolve().then(work)]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function discard(stream) {
  try {
    // Do not let a failing cancellation obscure the HTTP error or timeout.
    void Promise.resolve(stream?.cancel()).catch(() => {});
  } catch {
    // Nothing else to release.
  }
}

async function readJson(response, signal, maxBytes) {
  if (Number(response.headers?.get?.('content-length')) > maxBytes) {
    discard(response.body);
    throw new ProviderError('BODY_LIMIT');
  }
  let result;
  if (typeof response.body?.getReader === 'function') {
    const reader = response.body.getReader();
    const cancel = () => discard(reader);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    const pieces = [];
    let finished = false;
    signal.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        let part;
        try {
          part = await reader.read();
        } catch {
          throw new ProviderError('NETWORK_ERROR');
        }
        if (signal.aborted) throw signal.reason;
        if (part.done) {
          finished = true;
          break;
        }
        if (!(part.value instanceof Uint8Array)) throw new ProviderError('INVALID_RESPONSE');
        size += part.value.byteLength;
        if (size > maxBytes) throw new ProviderError('BODY_LIMIT');
        try {
          pieces.push(decoder.decode(part.value, { stream: true }));
        } catch {
          throw new ProviderError('INVALID_JSON');
        }
      }
      try {
        pieces.push(decoder.decode());
        result = JSON.parse(pieces.join(''));
      } catch {
        throw new ProviderError('INVALID_JSON');
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!finished) cancel();
      reader.releaseLock();
    }
  } else if (typeof response.json === 'function') {
    // Allow lightweight injected fetch doubles without a ReadableStream.
    try {
      result = await response.json();
    } catch {
      throw new ProviderError('INVALID_JSON');
    }
  } else {
    throw new ProviderError('INVALID_RESPONSE');
  }
  if (result === null || typeof result !== 'object') throw new ProviderError('INVALID_RESPONSE');
  return result;
}

export function createJsonRequest({
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
  retries = 3,
  sleep = (ms, signal) => delay(ms, undefined, { signal }),
  random = Math.random,
  now = Date.now,
  maxBytes = MAX_BODY_BYTES,
} = {}) {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2_147_483_647 ||
    !Number.isInteger(retries) ||
    retries < 0 ||
    retries > 3 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1
  )
    throw new TypeError('Invalid provider timeout, retry or size configuration.');

  const limitedUntil = new Map();
  // Long Retry-After values defer this provider rather than stretching a cycle.
  // Retain the cool-down even if an individual station/city catches the error.
  function deferOrigin(origin, ms) {
    const deadline = Math.min(Number.MAX_SAFE_INTEGER, now() + ms);
    limitedUntil.set(origin, Math.max(limitedUntil.get(origin) ?? 0, deadline));
  }

  async function attempt(url, { headers, signal }) {
    if (signal?.aborted) throw new ProviderError('ABORTED');
    const controller = new AbortController();
    const cancel = () => controller.abort(new ProviderError('ABORTED'));
    const timer = setTimeout(() => controller.abort(new ProviderError('TIMEOUT')), timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return await untilAborted(controller.signal, async () => {
        let response;
        try {
          response = await fetchImpl(url, {
            method: 'GET',
            redirect: 'error',
            headers,
            signal: controller.signal,
          });
        } catch {
          throw new ProviderError('NETWORK_ERROR');
        }
        if (controller.signal.aborted) {
          discard(response?.body);
          throw controller.signal.reason;
        }
        const status = response?.status;
        if (!Number.isInteger(status) || status < 100 || status > 599)
          throw new ProviderError('INVALID_RESPONSE');
        if (status < 200 || status >= 300) {
          discard(response.body);
          const retryAfterMs = retryAfter(response.headers?.get?.('retry-after'), now());
          throw new ProviderError(status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR', {
            status,
            retryAfterMs,
          });
        }
        return readJson(response, controller.signal, maxBytes);
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  return async function request(input, { headers, signal } = {}) {
    if (signal?.aborted) throw new ProviderError('ABORTED');
    let url;
    try {
      url = new URL(input);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
    } catch {
      throw new ProviderError('INVALID_REQUEST');
    }
    const until = limitedUntil.get(url.origin) ?? 0;
    const remaining = until - now();
    if (remaining > 0)
      throw new ProviderError('RATE_LIMITED', { status: 429, retryAfterMs: remaining });
    if (until) limitedUntil.delete(url.origin);

    for (let n = 0; ; n += 1) {
      try {
        return await attempt(url, { headers, signal });
      } catch (error) {
        if (signal?.aborted) throw new ProviderError('ABORTED');
        if (!(error instanceof ProviderError)) throw new ProviderError('INVALID_RESPONSE');
        const transient =
          error.status === 429 ||
          error.status >= 500 ||
          error.code === 'NETWORK_ERROR' ||
          error.code === 'TIMEOUT';
        if (!transient) throw error;
        const jitter = Math.round(250 * 2 ** n * (0.5 + random()));
        const waitMs = Math.max(jitter, error.retryAfterMs ?? 0);
        if (error.status === 429 && error.retryAfterMs > 0)
          deferOrigin(url.origin, error.retryAfterMs);
        if (n >= retries || waitMs > MAX_RETRY_WAIT_MS) throw error;
        try {
          await untilAborted(signal, () => sleep(waitMs, signal));
        } catch {
          throw new ProviderError(signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR');
        }
      }
    }
  };
}
