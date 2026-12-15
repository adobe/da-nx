import { createLimiter, withRetry, sleep } from '../../../../nx2/utils/rate-limit.js';

// Each call costs 2 at 4 per second: the main thread and the worker each start 2 calls per second
// on a site, 4 together, under the site's limit of 10.
const COUNTED_RATE = 4;
const COST = 2;
const MAX_WAIT_MS = 180_000;

const isRead = (opts) => ['GET', 'HEAD'].includes((opts?.method ?? 'GET').toUpperCase());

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
    const signal = AbortSignal.any([pausedTooLong.signal, timeout(maxWaitMs)]);
    const send = async () => {
      try {
        return await fetchFn(url, opts);
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        // A network error isn't a rate limit: don't pause.
        throw new Error(e.message, { cause: e });
      }
    };
    const onPause = (ms) => {
      if (now() + ms > giveUpAt) pausedTooLong.abort();
    };
    const paced = () => withRetry(send, {
      limit,
      cost: COST,
      signal,
      onPause,
    });
    if (!isRead(opts)) return paced();
    // Only a read is sent again after a network error: a write may have run.
    return paced().catch((e) => {
      if (!(e.cause instanceof TypeError)) throw e;
      return paced();
    });
  };
}
