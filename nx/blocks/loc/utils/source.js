import {
  daFetch, source, versions, isHlx6, fromPath,
} from '../../../../nx2/utils/api.js';
import { DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { getSiteLimiter, sleep, withRetry as withPacedRetry } from '../../../../nx2/utils/rate-limit.js';
import { createConfigLoader } from '../../../public/loc/copy.js';

// Each call counts twice, so a site gets at most 2.5 calls a second.
const HLX6_COST = 2;
// A 429 waits for the site's pause; a 503 holds back only its own call.
const HLX6_RETRY_DELAYS_MS = [5000, 20000, 60000];

const isRetryable = (result) => result?.status === 429 || result?.status === 503;

export async function withRetry(task, {
  limit, signal, wait = sleep, attempt = 0,
}) {
  const result = await withPacedRetry(task, {
    limit, cost: HLX6_COST, signal, retries: 0,
  });
  if (attempt >= HLX6_RETRY_DELAYS_MS.length || !isRetryable(result)) return result;
  if (result.status === 503) await wait(HLX6_RETRY_DELAYS_MS[attempt], signal);
  return withRetry(task, {
    limit, signal, wait, attempt: attempt + 1,
  });
}

// Like main, which always used admin.da.live, a failed check means a legacy DA site. It
// returns undefined, not false: nx2's helpers ping again and get the same cached rejection.
export async function checkSite(org, site, { fetch } = {}) {
  try {
    return await isHlx6(org, site, { fetch });
  } catch {
    return undefined;
  }
}

const viaDaFetch = (fetch) => (url, opts) => daFetch({ url, opts, fetch });
const daAdmin = (kind, path, { opts, fetch } = {}) => viaDaFetch(fetch)(`${DA_ADMIN}/${kind}${path}`, opts);

const toForm = (name, value) => {
  const body = new FormData();
  body.append(name, value);
  return body;
};

async function run(path, task, { signal, legacy, fetch } = {}) {
  const { org, site } = fromPath(path);
  const hlx6 = await checkSite(org, site, { fetch });
  if (hlx6 === undefined) return legacy();
  const limit = await getSiteLimiter({ org, site });
  if (!limit) return task(hlx6);
  return withRetry(() => task(hlx6), { limit, signal });
}

export async function getSource(path, { noCache, signal, fetch } = {}) {
  signal?.throwIfAborted();
  const opts = signal ? { signal } : {};
  // The Helix 6 API does not allow cache-control in CORS and answers no-store anyway.
  const legacyOpts = noCache ? { ...opts, headers: { 'Cache-Control': 'no-cache' } } : opts;
  return run(
    path,
    (hlx6) => source.get(path, { opts: hlx6 ? opts : legacyOpts, fetch }),
    { signal, fetch, legacy: () => daAdmin('source', path, { opts: legacyOpts, fetch }) },
  );
}

export function saveSource(path, body, { fetch } = {}) {
  const type = path.endsWith('.json') ? 'application/json' : 'text/html';
  return run(path, () => source.save(path, { body, fetch }), {
    fetch,
    legacy: () => daAdmin('source', path, {
      opts: { method: 'POST', body: toForm('data', new Blob([body], { type })) },
      fetch,
    }),
  });
}

export async function listSource(path, { signal } = {}) {
  signal?.throwIfAborted();
  const opts = signal ? { signal } : undefined;
  return run(path, () => source.list(path, { opts }), {
    signal,
    legacy: async () => {
      const resp = await daAdmin('list', path, { opts });
      return resp.ok
        ? { ok: true, items: await resp.json(), status: resp.status }
        : { ok: false, items: [], status: resp.status };
    },
  });
}

// On Helix 6 an existing destination answers 409 and is kept; a legacy DA site overwrites it.
export function copySource(path, destination, { fetch } = {}) {
  return run(path, () => source.copy(path, { destination, fetch }), {
    fetch,
    legacy: () => daAdmin('copy', path, {
      opts: { method: 'POST', body: toForm('destination', destination) },
      fetch,
    }),
  });
}

export async function moveSource(path, destination) {
  const { org, site } = fromPath(path);
  if (!(await checkSite(org, site))) {
    return daAdmin('move', path, { opts: { method: 'POST', body: toForm('destination', destination) } });
  }
  // Not source.move: each step retries on its own, and overwrite lets a repeated copy through.
  const copied = await run(path, () => source.copy(path, { destination, collision: 'overwrite' }));
  return copied.ok ? run(path, () => source.delete(path)) : copied;
}

export function createVersion(path, label, { fetch } = {}) {
  return run(path, () => versions.create(path, { comment: label, fetch }), {
    fetch,
    legacy: () => daAdmin('versionsource', path, {
      opts: { method: 'POST', body: JSON.stringify({ label }) },
      fetch,
    }),
  });
}

const DA_ROUTES = ['source', 'versionsource'].map((kind) => ({ kind, prefix: `${DA_ADMIN}/${kind}` }));

// The public copy engine builds DA admin URLs; on Helix 6 they go to the source bus instead.
export async function sourceFetch(href, opts = {}, {
  fetch, legacyFetch = viaDaFetch(fetch),
} = {}) {
  const route = DA_ROUTES.find(({ prefix }) => href.startsWith(`${prefix}/`));
  if (!route) return legacyFetch(href, opts);
  const path = href.slice(route.prefix.length);
  const { org, site } = fromPath(path);
  if (!(await checkSite(org, site, { fetch }))) return legacyFetch(href, opts);
  if (route.kind === 'versionsource') {
    const { label } = opts.body ? JSON.parse(opts.body) : {};
    return createVersion(path, label, { fetch });
  }
  if (!opts.method || opts.method === 'GET') {
    return getSource(path, { signal: opts.signal, fetch });
  }
  const body = opts.body instanceof FormData ? opts.body.get('data') : opts.body;
  return saveSource(path, body, { fetch });
}

async function loadHlx6Config({ org, site, fetch }) {
  const resp = await getSource(`/${org}/${site}/.da/translate.json`, { fetch });
  if (resp.ok) return resp.json();
  if (resp.status === 404) return { config: { data: [] } };
  throw Object.assign(new Error(`Reading translation config failed (${resp.status})`), { status: resp.status });
}

// Helix 6 has no org-level source, so only the site's translate.json counts.
export function createCopyConfigLoader({ fetch, legacyFetch = viaDaFetch(fetch) } = {}) {
  const loadLegacyConfig = createConfigLoader({ fetch: legacyFetch, daOrigin: DA_ADMIN });
  const hlx6Configs = {};
  return async ({ org, site }) => {
    if (!(await checkSite(org, site, { fetch }))) return loadLegacyConfig({ org, site });
    const key = `/${org}/${site}`;
    hlx6Configs[key] ??= loadHlx6Config({ org, site, fetch }).catch((error) => {
      delete hlx6Configs[key];
      throw error;
    });
    return hlx6Configs[key];
  };
}
