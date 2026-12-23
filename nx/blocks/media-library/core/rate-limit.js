import { createLimiter, withRetry, sleep } from '../../../../nx2/utils/rate-limit.js';

// The main thread and the worker each start 2 calls per second on a site, 4 together, under the
// site's limit of 10.
const RATE = 2;
const MAX_WAIT_MS = 180_000;

const isRead = (opts) => ['GET', 'HEAD'].includes((opts?.method ?? 'GET').toUpperCase());

export function createSitePacedFetch({
  fetchFn, wait = sleep, now = () => Date.now(), timeout = (ms) => AbortSignal.timeout(ms),
}) {
  const limiters = {};
  return (url, opts, { maxWaitMs = MAX_WAIT_MS } = {}) => {
    const [, org, , site] = new URL(url).pathname.split('/');
    const key = `${org}/${site}`;
    limiters[key] ??= createLimiter({ rate: RATE, wait, now });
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
    const paced = async () => {
      const pausedFor = limit.pausedFor();
      if (pausedFor > 0) onPause(pausedFor);
      const stopListening = limit.onPause(onPause);
      try {
        return await withRetry(send, { limit, signal });
      } finally {
        stopListening();
      }
    };
    if (!isRead(opts)) return paced();
    // Only a read is sent again after a network error: a write may have run.
    return paced().catch((e) => {
      if (!(e.cause instanceof TypeError)) throw e;
      return paced();
    });
  };
}
