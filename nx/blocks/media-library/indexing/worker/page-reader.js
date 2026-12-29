import { createLimiter, withRetry } from '../../../../../nx2/utils/rate-limit.js';
import { fetchPageMarkdown } from './fetch.js';

// A quarter of the 200 requests per second that aem.page allows
const RATE_AFTER_429 = 50;
const MAX_PAUSE_WITHOUT_READ_MS = 180_000;
const MAX_PAUSE_MS = 600_000;

// Unpaced until the first 429. Once a maximum is reached, the rest fail without a request.
export function createPageReader({
  org, repo, ref, daEtcOrigin, siteToken,
}) {
  const paced = createLimiter({ rate: RATE_AFTER_429, maxInFlight: Infinity });
  const gaveUp = new AbortController();
  let pausedMs = 0;
  let pausedMsAtLastRead = 0;

  const limit = (task, opts) => (pausedMs > 0 ? paced(task, opts) : task());
  limit.pausedFor = paced.pausedFor;
  limit.pause = (ms) => {
    pausedMs += Math.max(0, ms - paced.pausedFor());
    paced.pause(ms);
    if (pausedMs > MAX_PAUSE_MS || pausedMs - pausedMsAtLastRead > MAX_PAUSE_WITHOUT_READ_MS) {
      gaveUp.abort();
    }
  };

  const read = async (path) => {
    const page = await fetchPageMarkdown(path, org, repo, daEtcOrigin, ref, siteToken);
    if (page.status === 200) pausedMsAtLastRead = pausedMs;
    return page;
  };

  return async (path) => {
    try {
      return await withRetry(() => read(path), { limit, signal: gaveUp.signal });
    } catch (error) {
      if (error !== gaveUp.signal.reason) throw error;
      return { status: 429 };
    }
  };
}
