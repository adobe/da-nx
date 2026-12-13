import { createLimiter, withRetry, sleep } from '../../../../nx2/utils/rate-limit.js';

// The main thread and the worker each pace a site: 4 + 4 counted requests per second, under 10.
const COUNTED_RATE = 4;
// These calls send Authorization, so their CORS preflight counts too.
const COST = 2;
// Once tripped, the AEM API answers every call of the site with 429 for 60 s, preflights too.
const PENALTY_MS = 60_000;
const MAX_WAIT_MS = 180_000;

// retry: false for writes: a network error doesn't say whether the write happened.
export function createSitePacedFetch({
  fetchFn, wait = sleep, now = () => Date.now(), timeout = (ms) => AbortSignal.timeout(ms),
}) {
  const limiters = {};
  return (url, opts, { retry = true, maxWaitMs = MAX_WAIT_MS } = {}) => {
    const [, org, , site] = new URL(url).pathname.split('/');
    const key = `${org}/${site}`;
    limiters[key] ??= createLimiter({ rate: COUNTED_RATE, wait, now });
    const limit = limiters[key];
    const giveUpAt = now() + maxWaitMs;
    const pausedTooLong = new AbortController();
    const send = async () => {
      try {
        return await fetchFn(url, opts);
      } catch (e) {
        if (retry || !(e instanceof TypeError)) throw e;
        limit.pause(PENALTY_MS);
        throw new Error(e.message, { cause: e });
      }
    };
    const onPause = (ms) => {
      if (now() + ms > giveUpAt) pausedTooLong.abort();
    };
    return withRetry(send, {
      limit,
      cost: COST,
      signal: AbortSignal.any([pausedTooLong.signal, timeout(maxWaitMs)]),
      onPause,
    });
  };
}
