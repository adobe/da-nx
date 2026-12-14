import { createLimiter, withRetry, sleep } from '../../../../nx2/utils/rate-limit.js';

// Each call costs 2 at 4 per second: the main thread and the worker each start 2 calls per second
// on a site, 4 together, under the site's limit of 10.
const COUNTED_RATE = 4;
const COST = 2;
const MAX_WAIT_MS = 180_000;

export function createSitePacedFetch({
  fetchFn, wait = sleep, now = () => Date.now(), timeout = (ms) => AbortSignal.timeout(ms),
}) {
  const limiters = {};
  return (url, opts, { maxWaitMs = MAX_WAIT_MS } = {}) => {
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
        if (!(e instanceof TypeError)) throw e;
        // A network error isn't a rate limit, and a write may have happened: don't pause or resend.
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
