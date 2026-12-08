import {
  daFetch, source, versions, isHlx6, fromPath,
} from '../../../../nx2/utils/api.js';
import { DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { createConfigLoader } from '../../../public/loc/copy.js';

// api.aem.live allows 10 requests/s per site, preflights included; 2 calls/s leave room for others.
const HLX6_MIN_START_INTERVAL_MS = 500;
const HLX6_MAX_IN_FLIGHT = 4;
const HLX6_RETRY_DELAYS_MS = [5000, 20000, 60000];
// A tripped limit answers every call with 429 for 60 s; a 429 on the preflight is a TypeError.
const PENALTY_MS = 60000;
const GIVE_UP_MESSAGE = 'No answer from the AEM API. The site may be rate limited, try again in a few minutes.';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createLimiter({
  maxInFlight, minIntervalMs, wait = sleep, now = Date.now,
}) {
  let active = 0;
  let nextStart = 0;
  let pausedUntil = 0;
  const waiting = [];

  const acquire = async () => {
    if (active < maxInFlight) {
      active += 1;
    } else {
      await new Promise((resolve) => { waiting.push(resolve); });
    }
  };

  const release = () => {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      active -= 1;
    }
  };

  const limit = async (task, { signal } = {}) => {
    await acquire();
    try {
      let delay = Math.max(nextStart, pausedUntil) - now();
      while (delay > 0) {
        // eslint-disable-next-line no-await-in-loop
        await wait(delay);
        delay = Math.max(nextStart, pausedUntil) - now();
      }
      signal?.throwIfAborted();
      nextStart = now() + minIntervalMs;
      return await task();
    } finally {
      release();
    }
  };

  limit.pause = (ms) => { pausedUntil = Math.max(pausedUntil, now() + ms); };

  return limit;
}

const isRetryable = (result) => result?.status === 429 || result?.status === 503;

function getPenalty(result) {
  const seconds = Number(result.headers?.get?.('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, PENALTY_MS) : PENALTY_MS;
}

export async function withRetry(task, {
  limiter, signal, delays = HLX6_RETRY_DELAYS_MS, attempt = 0,
}) {
  let result;
  let error;
  try {
    result = await limiter(task, { signal });
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    error = e;
  }
  if (!error && !isRetryable(result)) return result;
  const penalty = error ? PENALTY_MS : result.status === 429 && getPenalty(result);
  const pause = penalty || delays[attempt];
  if (pause) limiter.pause(pause);
  if (attempt >= delays.length) {
    if (error) throw new Error(GIVE_UP_MESSAGE, { cause: error });
    return result;
  }
  return withRetry(task, {
    limiter, signal, delays, attempt: attempt + 1,
  });
}

const limiters = {};

// Like main, which always used admin.da.live, a failed check means a legacy DA site. It
// returns undefined, not false: nx2's helpers ping again and get the same cached rejection.
export async function checkSite(org, site) {
  try {
    return await isHlx6(org, site);
  } catch {
    return undefined;
  }
}

const daFetchUrl = (url, opts) => daFetch({ url, opts });
const daAdmin = (kind, path, opts) => daFetchUrl(`${DA_ADMIN}/${kind}${path}`, opts);

const toForm = (name, value) => {
  const body = new FormData();
  body.append(name, value);
  return body;
};

async function run(path, task, { signal, legacy } = {}) {
  const { org, site } = fromPath(path);
  const hlx6 = await checkSite(org, site);
  if (hlx6 === undefined) return legacy();
  if (!hlx6) return task(hlx6);
  const key = `/${org}/${site}`;
  limiters[key] ??= createLimiter({
    maxInFlight: HLX6_MAX_IN_FLIGHT,
    minIntervalMs: HLX6_MIN_START_INTERVAL_MS,
  });
  return withRetry(() => task(hlx6), { limiter: limiters[key], signal });
}

export async function getSource(path, { noCache, signal } = {}) {
  signal?.throwIfAborted();
  const opts = signal ? { signal } : {};
  // The Helix 6 API does not allow cache-control in CORS and answers no-store anyway.
  const legacyOpts = noCache ? { ...opts, headers: { 'Cache-Control': 'no-cache' } } : opts;
  return run(
    path,
    (hlx6) => source.get(path, { opts: hlx6 ? opts : legacyOpts }),
    { signal, legacy: () => daAdmin('source', path, legacyOpts) },
  );
}

export function saveSource(path, body) {
  const type = path.endsWith('.json') ? 'application/json' : 'text/html';
  return run(path, () => source.save(path, { body }), {
    legacy: () => daAdmin('source', path, { method: 'POST', body: toForm('data', new Blob([body], { type })) }),
  });
}

export async function listSource(path, { signal } = {}) {
  signal?.throwIfAborted();
  const opts = signal ? { signal } : undefined;
  return run(path, () => source.list(path, { opts }), {
    signal,
    legacy: async () => {
      const resp = await daAdmin('list', path, opts);
      return resp.ok
        ? { ok: true, items: await resp.json(), status: resp.status }
        : { ok: false, items: [], status: resp.status };
    },
  });
}

export async function moveSource(path, destination) {
  const { org, site } = fromPath(path);
  if (!(await checkSite(org, site))) {
    return daAdmin('move', path, { method: 'POST', body: toForm('destination', destination) });
  }
  // Not source.move: each step retries on its own, and overwrite lets a repeated copy through.
  const copied = await run(path, () => source.copy(path, { destination, collision: 'overwrite' }));
  return copied.ok ? run(path, () => source.delete(path)) : copied;
}

export function createVersion(path, label) {
  return run(path, () => versions.create(path, { comment: label }), {
    legacy: () => daAdmin('versionsource', path, { method: 'POST', body: JSON.stringify({ label }) }),
  });
}

const DA_ROUTES = ['source', 'versionsource'].map((kind) => ({ kind, prefix: `${DA_ADMIN}/${kind}` }));

// The public copy engine builds DA admin URLs; on Helix 6 they go to the source bus instead.
export async function sourceFetch(href, opts = {}, { legacyFetch = daFetchUrl } = {}) {
  const route = DA_ROUTES.find(({ prefix }) => href.startsWith(`${prefix}/`));
  if (!route) return legacyFetch(href, opts);
  const path = href.slice(route.prefix.length);
  const { org, site } = fromPath(path);
  if (!(await checkSite(org, site))) return legacyFetch(href, opts);
  if (route.kind === 'versionsource') {
    const { label } = opts.body ? JSON.parse(opts.body) : {};
    return createVersion(path, label);
  }
  if (!opts.method || opts.method === 'GET') return getSource(path, { signal: opts.signal });
  const body = opts.body instanceof FormData ? opts.body.get('data') : opts.body;
  return saveSource(path, body);
}

async function loadHlx6Config({ org, site }) {
  const resp = await getSource(`/${org}/${site}/.da/translate.json`);
  if (resp.ok) return resp.json();
  if (resp.status === 404) return { config: { data: [] } };
  throw Object.assign(new Error(`Reading translation config failed (${resp.status})`), { status: resp.status });
}

// Helix 6 has no org-level source, so only the site's translate.json counts.
export function createCopyConfigLoader({ legacyFetch = daFetchUrl } = {}) {
  const loadLegacyConfig = createConfigLoader({ fetch: legacyFetch, daOrigin: DA_ADMIN });
  const hlx6Configs = {};
  return async ({ org, site }) => {
    if (!(await checkSite(org, site))) return loadLegacyConfig({ org, site });
    const key = `/${org}/${site}`;
    hlx6Configs[key] ??= loadHlx6Config({ org, site }).catch((error) => {
      delete hlx6Configs[key];
      throw error;
    });
    return hlx6Configs[key];
  };
}
