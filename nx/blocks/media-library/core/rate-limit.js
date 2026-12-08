export const defaultDelay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// No timer when idle: chained timers in a hidden tab are throttled to ~1/min.
export function createRateLimiter(initialRate, {
  delay = defaultDelay, now = () => Date.now(),
} = {}) {
  let intervalMs = Math.ceil(1000 / initialRate);
  let nextStart = 0;

  return {
    // Resolves false, without waiting, once the next start is past the deadline.
    async acquire(deadline = Infinity) {
      // Check again after each timer: timers can fire late, and a backoff can move nextStart.
      for (let waitMs = nextStart - now(); waitMs > 0; waitMs = nextStart - now()) {
        if (nextStart > deadline) return false;
        await delay(waitMs);
      }
      if (now() > deadline) return false;
      nextStart = now() + intervalMs;
      return true;
    },
    handleResponse(res) {
      const rate = parseFloat(res.headers.get('x-ratelimit-rate'));
      if (rate > 0) intervalMs = Math.ceil(1000 / rate);
    },
    backoff(seconds) {
      nextStart = Math.max(nextStart, now() + seconds * 1000);
    },
  };
}

// Once tripped, the AEM API answers every call of the site with 429 for 60 s, preflights too.
const PENALTY_MS = 60_000;
// The API counts the CORS preflight too, and these calls send Authorization.
const COUNTED_PER_REQUEST = 2;

function getRetryAfterMs(resp) {
  const seconds = parseInt(resp.headers.get('x-retry-after') || resp.headers.get('retry-after'), 10);
  return seconds > 0 ? seconds * 1000 : PENALTY_MS;
}

const unwrap = ({ resp, error }) => {
  if (resp) return resp;
  throw error ?? new TypeError('The site stayed rate limited');
};

// countedRate is per thread: the main thread and the worker each pace, under the API's 10/s.
export function createPacedFetch({
  fetchFn,
  maxConcurrent = 4,
  countedRate = 4,
  retryDelaysMs = [1000, 2000, 4000],
  maxWaitMs = 180_000,
  delay = defaultDelay,
  now = () => Date.now(),
}) {
  const limiter = createRateLimiter(countedRate / COUNTED_PER_REQUEST, { delay, now });
  const waiting = [];
  let active = 0;

  const acquireSlot = (deadline) => {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      waiting.push(resolve);
      if (deadline === Infinity) return;
      delay(deadline - now()).then(() => {
        if (!waiting.includes(resolve)) return;
        waiting.splice(waiting.indexOf(resolve), 1);
        resolve(false);
      });
    });
  };

  const releaseSlot = () => {
    const next = waiting.shift();
    if (next) next(true);
    else active -= 1;
  };

  const attemptFetch = async (url, opts) => {
    try {
      return { resp: await fetchFn(url, opts) };
    } catch (error) {
      return { error };
    }
  };

  // retry: false for writes: a network error or 503 doesn't say whether the write happened.
  return async (url, opts, { retry = true, maxWaitMs: callMaxWaitMs } = {}) => {
    const giveUpAt = now() + (callMaxWaitMs ?? maxWaitMs);
    // Only a call with its own wait limit gives up on a slot; the slot holders bound the others.
    if (!(await acquireSlot(callMaxWaitMs === undefined ? Infinity : giveUpAt))) return unwrap({});
    try {
      let last = {};
      for (let attempt = 0; ; attempt += 1) {
        if (!(await limiter.acquire(giveUpAt))) return unwrap(last);
        last = await attemptFetch(url, opts);
        const { resp, error } = last;
        if (['AbortError', 'TimeoutError'].includes(error?.name)) throw error;
        // A 429 on the preflight reaches the browser as a network error.
        const penaltyMs = error ? PENALTY_MS : resp.status === 429 && getRetryAfterMs(resp);
        if (penaltyMs) limiter.backoff(penaltyMs / 1000);
        const retryable = penaltyMs
          ? !error || retry
          : retry && resp.status === 503 && attempt < retryDelaysMs.length;
        if (!retryable) return unwrap(last);
        if (!penaltyMs) limiter.backoff(retryDelaysMs[attempt] / 1000);
      }
    } finally {
      releaseSlot();
    }
  };
}

// The API counts each site on its own.
export function createSitePacedFetch(options) {
  const pacers = {};
  return (url, ...args) => {
    const [, org, , site] = new URL(url).pathname.split('/');
    const key = `${org}/${site}`;
    pacers[key] ??= createPacedFetch(options);
    return pacers[key](url, ...args);
  };
}
