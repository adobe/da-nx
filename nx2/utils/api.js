/* eslint-disable no-use-before-define */
import {
  HLX_ADMIN, AEM_API, DA_ADMIN, DA_CONTENT, ALLOWED_TOKEN, sheet2object, object2sheet,
} from './utils.js';
import { pacedFetch } from './rate-limit.js';

export const { loadIms, handleSignIn } = await (async () => {
  try {
    const { getNx } = await import(`${window.location.origin}/scripts/utils.js`);
    return await import(`${getNx()}/utils/ims.js`);
  } catch {
    // Default to NX1 ims.js
    return import('../../nx/utils/ims.js');
  }
})();

export { AEM_API };

// ============================================================================
// Public API
// ----------------------------------------------------------------------------
// Namespaces (alphabetical):
//   aem        combined preview + live operations (single or bulk)
//   config     org/site config get/save/delete
//   jobs       background job get/details/stop
//   org        org-level operations
//   signout    DA logout
//   snapshot   snapshot CRUD + review/publish
//   source     DA <-> AEM document operations (get/list/save/copy/move/...)
//   status     AEM status (preview/live) for a path
//   versions   document version list/get/create
//
// Response helpers:
//   asJson     unwrap a method promise to { ok, data, status, error } (JSON)
//   asText     unwrap a method promise to { ok, data, status, error } (text)
//
// Low-level:
//   daFetch    authenticated fetch (used by everything above)
//   isHlx6     Helix 6 upgrade-status probe (cached)
//   fromPath   `/org/site/file/path` -> { org, site, path }
//
// All namespace methods return a raw `Response` (augmented with
// `resp.permissions`) EXCEPT `source.list`, which merges body + header
// continuation token + normalized items into `{ ok, items, continuationToken,
// permissions }`. See `source.list` notes for why.
// ============================================================================

// aem: combined preview + live operations.
// preview/unPreview/publish/unPublish accept `path` as string or array (2+ -> bulk).
// preview/publish also accept an optional `forceUpdate` flag.
export const aem = {
  getPreview: withArgs(({ org, site, path }) => callPath({
    api: 'preview', org, site, path, method: 'GET',
  })),

  getPublish: withArgs(({ org, site, path }) => callPath({
    api: 'live', org, site, path, method: 'GET',
  })),

  preview: withArgs(({ org, site, path, forceUpdate }) => callPath({
    api: 'preview', org, site, path, method: 'POST', forceUpdate,
  })),

  unPreview: withArgs(({ org, site, path }) => callPath({
    api: 'preview', org, site, path, method: 'DELETE', includeDelete: true,
  })),

  publish: withArgs(({ org, site, path, forceUpdate }) => callPath({
    api: 'live', org, site, path, method: 'POST', forceUpdate,
  })),

  unPublish: withArgs(({ org, site, path }) => callPath({
    api: 'live', org, site, path, method: 'DELETE', includeDelete: true,
  })),
};

// config: top-level org/site config.
export const config = {
  get: withArgs(async ({ org, site, cachebust }) => {
    const hlx6 = await isHlx6(org, site);
    if (hlx6) {
      const url = `${AEM_API}/${org}/sites/${site}/config/editor/da.json`;
      const resp = await daFetch({ url });
      if (resp.ok) {
        const cfg = object2sheet(await resp.json());
        return adaptJsonResponse(resp, cfg);
      }
      return resp;
    }
    const url = await getDaApiPath(CONFIG, org, site);
    const finalUrl = cachebust
      ? `${url}${url.includes('?') ? '&' : '?'}nocache=${Date.now()}`
      : url;
    return daFetch({ url: finalUrl });
  }),

  save: withArgs(async ({ org, site, body }) => {
    const hlx6 = await isHlx6(org, site);
    if (hlx6) {
      const url = `${AEM_API}/${org}/sites/${site}/config/editor/da.json`;
      const opts = {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify(sheet2object(JSON.parse(body))),
      };
      return daFetch({ url, opts });
    }
    const url = await getDaApiPath(CONFIG, org, site);
    const formData = new FormData();
    formData.append(CONFIG, body);
    return daFetch({ url, opts: { method: 'PUT', body: formData } });
  }),

  delete: withArgs(async ({ org, site }) => {
    const hlx6 = await isHlx6(org, site);
    if (hlx6) {
      const url = `${AEM_API}/${org}/sites/${site}/config/editor/da.json`;
      const opts = {
        method: 'DELETE',
      };
      return daFetch({ url, opts });
    }

    const url = await getDaApiPath(CONFIG, org, site);
    return daFetch({ url, opts: { method: 'DELETE' } });
  }),

  getAggregated: withArgs(async ({ org, site }) => {
    const hlx6 = await isHlx6(org, site);
    if (!hlx6) return { ...HLX6_ONLY };
    const url = `${AEM_API}/${org}/aggregated/${site}/config.json`;
    return daFetch({ url });
  }),
};

// jobs: background job control.
export const jobs = {
  get: async ({ org, site, topic, name }) => {
    const tail = name ? `/${topic}/${name}` : `/${topic}`;
    const url = await getAemApiPath('jobs', org, site, tail);
    return daFetch({ url });
  },

  details: async ({ org, site, topic, name }) => {
    const url = await getAemApiPath('jobs', org, site, `/${topic}/${name}/details`);
    return daFetch({ url });
  },

  stop: async ({ org, site, topic, name }) => {
    const url = await getAemApiPath('jobs', org, site, `/${topic}/${name}`);
    return daFetch({ url, opts: { method: 'DELETE' } });
  },
};

// org: organization-level operations. New-API only; no hlx6 detection
// (no site to probe). The endpoint will 404 on non-migrated orgs.
const orgNs = {
  listSites: async ({ org, fetch }) => daFetch({ url: `${AEM_API}/${org}/source/`, fetch }),
};
export { orgNs as org };

export const signout = () => {
  daFetch({ url: `${DA_ADMIN}/logout` });
};

// snapshot: snapshot CRUD and review/publish actions.
export const snapshot = {
  list: async ({ org, site }) => {
    const url = await getAemApiPath('snapshots', org, site);
    return daFetch({ url });
  },

  get: async ({ org, site, snapshotId }) => {
    const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}`);
    return daFetch({ url });
  },

  save: async ({ org, site, snapshotId, body }) => {
    const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}`);
    const opts = body ? jsonOpts('POST', body) : { method: 'POST' };
    return daFetch({ url, opts });
  },

  delete: async ({ org, site, snapshotId }) => {
    const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}`);
    return daFetch({ url, opts: { method: 'DELETE' } });
  },

  addPath: async ({ org, site, snapshotId, path }) => {
    const normalized = normalizePath(path);
    if (Array.isArray(normalized) && normalized.length >= 2) {
      const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}/*`);
      return daFetch({ url, opts: jsonOpts('POST', { paths: normalized }) });
    }
    const single = Array.isArray(normalized) ? normalized[0] : normalized;
    const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}${single}`);
    return daFetch({ url, opts: { method: 'POST' } });
  },

  removePath: async ({ org, site, snapshotId, path }) => {
    const normalized = normalizePath(path);
    if (Array.isArray(normalized) && normalized.length >= 2) {
      const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}/*`);
      return daFetch({ url, opts: jsonOpts('POST', { paths: normalized, delete: true }) });
    }
    const single = Array.isArray(normalized) ? normalized[0] : normalized;
    const url = await getAemApiPath('snapshots', org, site, `/${snapshotId}${single}`);
    return daFetch({ url, opts: { method: 'DELETE' } });
  },

  publish: async ({ org, site, snapshotId }) => {
    const url = new URL(await getAemApiPath('snapshots', org, site, `/${snapshotId}`));
    url.searchParams.set('publish', 'true');
    return daFetch({ url: url.toString(), opts: { method: 'POST' } });
  },

  review: async ({ org, site, snapshotId, action }) => {
    const url = new URL(await getAemApiPath('snapshots', org, site, `/${snapshotId}`));
    url.searchParams.set('review', action);
    return daFetch({ url: url.toString(), opts: { method: 'POST' } });
  },
};

// source: DA <-> AEM document operations. First arg is either
// { org, site, path, ...extras } or a `/org/site/file/path` string.
// `extras` (second arg) merges with parsed args when arg is a string.
export const source = {
  get: withArgs(async ({
    org, site, path, cachebust, opts, fetch,
  }) => {
    const url = await getDaApiPath(SOURCE, org, site, path, { fetch });
    const finalUrl = cachebust
      ? `${url}${url.includes('?') ? '&' : '?'}nocache=${Date.now()}`
      : url;
    return daFetch({ url: finalUrl, opts, fetch });
  }),

  // Returns `{ ok, items, continuationToken, permissions }`. Pagination
  // continues when the server returns a `da-continuation-token` header; pass
  // it back via the method's `continuationToken` arg to fetch the next page.
  //
  // Org-level listing (no `site`) merges DA-legacy folders with hlx6
  // source-bus sites — each API is blind to the other's sites, so both are
  // queried (on the first page only; hlx6 has no pagination) and the
  // normalized results are deduped by name.
  list: withArgs(async ({
    org, site, path, continuationToken, opts, fetch,
  }) => {
    const cleanPath = (path || '').replace(/\/$/, '');
    const parentPath = `/${org}${site ? `/${site}` : ''}${cleanPath}`;
    const fetchOpts = continuationToken
      ? { ...opts, headers: { ...opts?.headers, 'da-continuation-token': continuationToken } }
      : opts;

    if (!site) {
      // Only DA returns a continuation token; hlx6 has no pagination, so its
      // (unpaginated) site list is only fetched on the first page.
      const [legacyResult, sitesResult] = await Promise.allSettled([
        daFetch({ url: await getDaApiPath(LIST, org, site, path), opts: fetchOpts, fetch }),
        continuationToken ? null : orgNs.listSites({ org, fetch }),
      ]);
      const legacyResp = legacyResult.status === 'fulfilled' ? legacyResult.value : undefined;
      const sitesResp = sitesResult.status === 'fulfilled' ? sitesResult.value : undefined;
      const legacyItems = await parseListItems(legacyResp, parentPath);
      const siteItems = await parseListItems(sitesResp, parentPath);
      const items = dedupeByName([...legacyItems, ...siteItems]);
      const nextToken = legacyResp?.headers?.get?.('da-continuation-token') || null;
      return {
        ok: !!(legacyResp?.ok || sitesResp?.ok),
        items,
        continuationToken: nextToken,
        permissions: legacyResp?.permissions,
      };
    }

    let resp;
    const hlx6 = await isHlx6(org, site, { fetch });
    if (hlx6) {
      const slashed = path?.endsWith('/') ? path : `${path ?? ''}/`;
      const url = await getDaApiPath(SOURCE, org, site, slashed, { fetch });
      resp = await daFetch({ url, opts: fetchOpts, fetch });
    }
    if (!resp) {
      const url = await getDaApiPath(LIST, org, site, path, { fetch });
      resp = await daFetch({ url, opts: fetchOpts, fetch });
    }
    const nextToken = resp?.headers?.get?.('da-continuation-token') || null;
    const { permissions } = resp || {};
    if (!resp?.ok) {
      return {
        ok: false, items: [], continuationToken: nextToken, permissions, status: resp?.status,
      };
    }
    let raw;
    try {
      raw = await resp.json();
    } catch {
      raw = [];
    }
    const items = Array.isArray(raw) ? hlx6ToDaList(parentPath, raw) : [];
    return { ok: true, items, continuationToken: nextToken, permissions };
  }),

  save: withArgs(async (opts) => {
    const { org, site, fetch } = opts;
    if (await isHlx6(org, site, { fetch })) {
      // eslint-disable-next-line no-underscore-dangle
      return source._saveHlx6(opts);
    }
    // eslint-disable-next-line no-underscore-dangle
    return source._saveDA(opts);
  }),

  _saveHlx6: withArgs(async ({
    org, site, path, body, opts: callerOpts, fetch,
  }) => {
    const url = await getDaApiPath(SOURCE, org, site, path, { fetch });
    const opts = {
      ...callerOpts,
      method: 'POST',
      body,
    };
    const contentType = findContentType(path);
    if (contentType) {
      opts.headers = { 'Content-Type': contentType };
    }
    const resp = await daFetch({ url, opts, fetch });
    // hlx6 source save returns an empty body, whereas DA returns
    // { source: { contentUrl } }. Normalize the success case to that shape
    // so callers can read source.contentUrl uniformly across hlx5/hlx6.
    // contentUrl comes from the response's location header (resolved
    // against the request url) since the server may write the source to a
    // different canonical path than the one requested.
    const location = resp.headers.get('location') || '';
    const sourceUrl = new URL(location, url).href;
    return resp.ok
      ? adaptJsonResponse(resp, { source: { contentUrl: sourceUrl } })
      : resp;
  }),

  _saveDA: withArgs(async ({
    org, site, path, body, opts: callerOpts, fetch,
  }) => {
    const url = await getDaApiPath(SOURCE, org, site, path, { fetch });
    const formData = new FormData();
    formData.append('data', new Blob([body], { type: findContentType(path) }));
    const opts = {
      ...callerOpts,
      method: 'POST',
      body: formData,
    };
    opts.body = formData;
    return daFetch({ url, opts, fetch });
  }),

  // special method to upload media. for hlx6, this will use the api service's '/media' route,
  // for non hlx6 it will just use the normal source save for now.
  uploadMedia: withArgs(async ({ org, site, path, body, fetch }) => {
    const hlx6 = await isHlx6(org, site, { fetch });
    if (!hlx6) {
      // fall back to original source store
      // eslint-disable-next-line no-underscore-dangle
      return source._saveDA({ org, site, path, body, fetch });
    }
    const mediaPath = sanitizedPath(path);
    const url = `${AEM_API}/${org}/sites/${site}/media${mediaPath}`;
    const opts = {
      method: 'POST',
      body,
      headers: {
        'content-type': findContentType(mediaPath) || body?.type || 'application/octet-stream',
      },
    };
    const resp = await daFetch({ url, opts, fetch });
    if (resp.ok) {
      const json = await resp.json();
      // {
      //  uri: 'https://main--site--org.aem.page/media_....,
      //  meta: {
      //    type: 'image/png',
      //    width: 640,
      //    height: 480,
      //  },
      const pfx = `https://main--${site}--${org}.aem.page/`;
      let contentUrl = json.uri;
      if (contentUrl.startsWith(pfx)) {
        contentUrl = `./${contentUrl.substring(pfx.length)}`;
      }
      return adaptJsonResponse(resp, {
        source: {
          contentUrl,
        },
        // exact use to be defined
        meta: json.meta,
      });
    }
    return resp;
  }),

  // HEAD request — the value is in the response headers (doc-id, last-modified, etc.).
  getMetadata: withArgs(async ({ org, site, path, fetch }) => {
    const url = await getDaApiPath(SOURCE, org, site, path, { fetch });
    return daFetch({ url, opts: { method: 'HEAD' }, fetch });
  }),

  delete: withArgs(async ({
    org, site, path, continuationToken, fetch,
  }) => {
    const url = await getDaApiPath(SOURCE, org, site, path, { fetch });
    const opts = { method: 'DELETE' };
    if (continuationToken) {
      const formData = new FormData();
      formData.append('continuation-token', continuationToken);
      opts.body = formData;
    }
    return daFetch({ url, opts, fetch });
  }),

  copy: withArgs(async ({
    org, site, path, destination, collision, continuationToken, fetch,
  }) => {
    const dest = fromPath(destination);
    const sameSite = org === dest.org && site === dest.site;
    const [srcHlx6, destHlx6] = await Promise.all([
      isHlx6(org, site, { fetch }),
      isHlx6(dest.org, dest.site, { fetch }),
    ]);

    // Cross-site copy touching hlx6 can't use a within-site server-side copy;
    // stream the bytes to the destination's source bus instead.
    if (!sameSite && (srcHlx6 || destHlx6)) {
      const getResp = await source.get({ org, site, path, fetch });
      if (!getResp.ok) return getResp;
      let body;
      if (findContentType(path) === 'text/html') {
        // Absolutize relative media_ refs so the destination can re-fetch them.
        const srcBase = srcHlx6
          ? `https://main--${site}--${org}.aem.page${path}`
          : `${DA_CONTENT}/${org}/${site}${path}`;
        body = absolutizeMediaRefs(await getResp.text(), srcBase);
      } else {
        body = await getResp.blob();
      }
      return source.save({
        org: dest.org, site: dest.site, path: dest.path, body, fetch,
      });
    }

    if (srcHlx6) {
      // 'destination' contains '/org/site/' prefix, which is needed for DA source
      // but not for the source bus
      const pfx = `/${org}/${site}/`;
      const dst = destination.startsWith(pfx)
        ? destination.substring(pfx.length - 1)
        : destination;
      const url = new URL(await getDaApiPath(SOURCE, org, site, dst, { fetch }));
      url.searchParams.set('source', path);
      if (collision) url.searchParams.set('collision', collision);
      return daFetch({ url: url.toString(), opts: { method: 'PUT' }, fetch });
    }
    const formData = new FormData();
    formData.append('destination', destination);
    if (continuationToken) formData.append('continuation-token', continuationToken);
    return daFetch({
      url: `${DA_ADMIN}/copy/${org}/${site}${path}`,
      opts: { method: 'POST', body: formData },
      fetch,
    });
  }),

  move: withArgs(async ({
    org, site, path, destination, collision, continuationToken, fetch,
  }) => {
    const dest = fromPath(destination);
    const [srcHlx6, destHlx6] = await Promise.all([
      isHlx6(org, site, { fetch }),
      isHlx6(dest.org, dest.site, { fetch }),
    ]);
    // No server-side move for the source bus or across backends; when hlx6 is
    // involved, emulate as copy + delete. Fails safe: no delete if copy fails.
    if (srcHlx6 || destHlx6) {
      const copyResp = await source.copy({
        org, site, path, destination, collision, fetch,
      });
      if (!copyResp.ok) {
        return copyResp;
      }
      return source.delete({ org, site, path, fetch });
    }
    const formData = new FormData();
    formData.append('destination', destination);
    if (continuationToken) formData.append('continuation-token', continuationToken);
    return daFetch({
      url: `${DA_ADMIN}/move/${org}/${site}${path}`,
      opts: { method: 'POST', body: formData },
      fetch,
    });
  }),

  createFolder: withArgs(async ({ org, site, path, fetch }) => {
    const url = await getDaApiPath(SOURCE, org, site, `${path}/`, { fetch });
    return daFetch({ url, opts: { method: 'POST' }, fetch });
  }),

  deleteFolder: withArgs(({
    org, site, path, continuationToken, fetch,
  }) => source.delete({
    org, site, path: path.endsWith('/') ? path : `${path}/`, continuationToken, fetch,
  })),

  copyFolder: withArgs(async ({
    org, site, path, destination, collision, continuationToken, fetch,
  }) => {
    const hlx6 = await isHlx6(org, site, { fetch });
    if (hlx6) {
      const folderPath = path.endsWith('/') ? path : `${path}/`;
      const folderDestination = destination.endsWith('/') ? destination : `${destination}/`;
      const url = new URL(await getDaApiPath(SOURCE, org, site, folderDestination, { fetch }));
      url.searchParams.set('source', folderPath);
      if (collision) url.searchParams.set('collision', collision);
      return daFetch({ url: url.toString(), opts: { method: 'PUT' }, fetch });
    }
    const formData = new FormData();
    formData.append('destination', destination);
    if (continuationToken) formData.append('continuation-token', continuationToken);
    return daFetch({
      url: `${DA_ADMIN}/copy/${org}/${site}${path}`,
      opts: { method: 'POST', body: formData },
      fetch,
    });
  }),
};

// status: single-path only. H6 has no bulk status endpoint.
export const status = {
  get: withArgs(async ({
    org, site, path, opts,
  }) => {
    const url = await getAemApiPath('status', org, site, path);
    return daFetch({ url, opts });
  }),
};

// versions: list/get/create document versions.
export const versions = {
  list: withArgs(async ({ org, site, path, fetch }) => {
    const hlx6 = await isHlx6(org, site, { fetch });
    if (hlx6) {
      const url = `${AEM_API}/${org}/sites/${site}/source${path}`;
      const [versionResp, auditResp] = await Promise.all([
        daFetch({ url: `${url}/.versions`, fetch }),
        daFetch({ url: `${url}/.history`, fetch }),
      ]);
      if (!versionResp.ok) return versionResp;
      if (!auditResp.ok) return auditResp;
      const [snapshots, { entries, truncated }] = await Promise.all([
        versionResp.json(),
        auditResp.json(),
      ]);
      const resp = adaptJsonResponse(versionResp, hlx6ToDaVersions({ snapshots, entries }));
      resp.truncated = truncated;
      return resp;
    }
    // Legacy DA uses a separate /versionlist endpoint for listing.
    return daFetch({ url: `${DA_ADMIN}/versionlist/${org}/${site}${path}`, fetch });
  }),

  // versionId on hlx6 is the ULID returned by versions.list; on legacy it is
  // the trailing `{versionGuid}/{fileGuid}.{ext}` segment from the list response.
  get: withArgs(async ({ org, site, path, versionId, fetch }) => {
    const hlx6 = await isHlx6(org, site, { fetch });
    if (hlx6) {
      const url = `${AEM_API}/${org}/sites/${site}/source${path}/.versions/${versionId}`;
      return daFetch({ url, fetch });
    }
    return daFetch({ url: `${DA_ADMIN}/versionsource/${org}/${site}/${versionId}`, fetch });
  }),

  create: withArgs(async ({
    org, site, path, operation, comment, fetch,
  }) => {
    const hlx6 = await isHlx6(org, site, { fetch });
    const url = await getDaApiPath(VERSIONS, org, site, path, { fetch });
    const opts = { method: 'POST' };
    if (hlx6) {
      // hlx6 takes operation/comment as query params with no request body.
      const u = new URL(url);
      if (operation) u.searchParams.set('operation', operation);
      if (comment) u.searchParams.set('comment', comment);
      return daFetch({ url: u.toString(), opts, fetch });
    }
    // Legacy DA accepts a { label } JSON body. Map comment -> label.
    if (comment) opts.body = JSON.stringify({ label: comment });
    return daFetch({ url, opts, fetch });
  }),
};

// ----------------------------------------------------------------------------
// Response helpers — opt-in unwrappers for the common parse-or-fail patterns.
// Pass any namespace method's returned promise (or a resolved Response).
//
// Both return a flat object: `{ ok, data, status, error }`.
//   - `ok`     — `resp.ok` (true for 2xx)
//   - `data`   — parsed body (JSON / text). Populated even on non-ok when
//                the error response had a parseable body — matches axios.
//                `null` when the body could not be parsed or there is no response.
//   - `status` — HTTP status code (`0` when there is no response at all).
//   - `error`  — `null` on success; otherwise one of:
//                  `'no-response'`  — daFetch returned `{}` (no auth token)
//                  `'not-ok'`       — response arrived but `resp.ok` is false
//                  `'parse-failed'` — body failed to parse (json/text)
//
// Callers branch on `ok` for the success path, and can inspect `status` /
// `error` / `data` for failure handling without losing information.
// ----------------------------------------------------------------------------

async function unwrap(promise, parser) {
  const resp = await promise;
  if (!resp || typeof resp.status !== 'number') {
    return { ok: false, data: null, status: 0, error: 'no-response' };
  }
  let data = null;
  let error = null;
  try {
    data = await resp[parser]();
  } catch {
    error = 'parse-failed';
  }
  if (!resp.ok && !error) error = 'not-ok';
  return { ok: !!resp.ok, data, status: resp.status, error };
}

// 2xx -> { ok: true, data: <parsed JSON>, status, error: null }
// Non-ok -> { ok: false, data: <error body if parseable, else null>, status, error }
export const asJson = (promise) => unwrap(promise, 'json');

// 2xx -> { ok: true, data: <text>, status, error: null }
// Non-ok -> { ok: false, data: <text if available>, status, error }
export const asText = (promise) => unwrap(promise, 'text');

// ============================================================================
// Low-level fetch + upgrade probe
// ============================================================================

export const daFetch = async ({
  url, opts = { method: 'GET' }, redirect = false, fetch: authFetch, pace = true, maxWaitMs,
}) => {
  const { accessToken } = authFetch ? {} : await loadIms();
  if (!authFetch && !accessToken) {
    handleSignIn();
    return {};
  }

  opts.headers = opts.headers || {};
  const isPrivilegedOrigin = [HLX_ADMIN, AEM_API].some((origin) => new URL(url).origin === origin);
  if (isPrivilegedOrigin) opts.referrerPolicy = 'unsafe-url';

  const canToken = accessToken && ALLOWED_TOKEN.some((origin) => new URL(url).origin === origin);
  if (canToken) {
    opts.headers.Authorization = `Bearer ${accessToken.token}`;
    if (isPrivilegedOrigin) {
      opts.headers['x-content-source-authorization'] = `Bearer ${accessToken.token}`;
      opts.headers.Authorization = `Bearer ${accessToken.token}`;
    }
  }

  const resp = pace
    ? await pacedFetch({ url, opts, maxWaitMs, fetch: authFetch })
    : await (authFetch ?? fetch)(url, opts);
  if (resp.status === 401 || resp.status === 403) {
    if (redirect) window.location = `${window.location.origin}/not-found`;
  }

  // If child actions header is present, use it.
  // This is a hint as to what can be done with the children.
  if (resp.headers?.get('x-da-child-actions')) {
    resp.permissions = resp.headers.get('x-da-child-actions').split('=').pop().split(',');
    return resp;
  }

  // Use the self actions hint if child actions are not present.
  if (resp.headers?.get('x-da-actions')) {
    resp.permissions = resp.headers?.get('x-da-actions')?.split('=').pop().split(',');
    return resp;
  }

  // TODO: HLX6 does not have this, so fake it for now.
  // 404 means not-found (e.g. new doc), not access-denied, so still fake it.
  if ((resp.ok || resp.status === 404) && new URL(url).origin === AEM_API) {
    resp.permissions ??= ['read', 'write'];
  }

  return resp;
};

export const isHlx6 = (() => {
  const cache = {};

  const fetchUpgradeStatus = async (path, fetch) => {
    const lsCache = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    if (lsCache[path]) return true;

    const resp = await daFetch({ url: `${HLX_ADMIN}/ping${path}`, fetch });
    const upgraded = resp.headers.get('x-api-upgrade-available') !== null;
    if (upgraded) {
      lsCache[path] = true;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lsCache));
    }
    return upgraded;
  };

  return (org, site, { fetch } = {}) => {
    if (!site) return false;
    if (site === '.da') return Promise.resolve(false);

    const path = `/${org}/${site}`;
    cache[path] ??= fetchUpgradeStatus(path, fetch);
    return cache[path];
  };
})();

// Convert a `/org/site/file/path` string into `{ org, site, path }`.
export function fromPath(str) {
  const [, org, site, ...parts] = str.split('/');
  return { org, site, path: parts.length ? `/${parts.join('/')}` : '' };
}

// Site token exchange for authenticated content access.
// Uses IIFE pattern for memoized token retrieval.
export const getAemSiteToken = (() => {
  const tokenCache = {};

  const fetchToken = async (org, site) => {
    const { accessToken } = await loadIms();
    const { token } = accessToken;

    const body = JSON.stringify({ org, site, accessToken: token });
    const opts = { method: 'POST', body, headers: { 'Content-Type': 'application/json' } };
    const resp = await fetch(`${HLX_ADMIN}/auth/adobe/exchange`, opts);
    if (!resp.ok) return { error: `Error fetch AEM Site Token ${resp.status}` };
    return resp.json();
  };

  return ({ org, site }) => {
    const path = `/${org}/${site}`;
    tokenCache[path] ??= fetchToken(org, site);
    return tokenCache[path];
  };
})();

// ============================================================================
// Internal helpers
// ============================================================================

const SOURCE = 'source';
const LIST = 'list';
const CONFIG = 'config';
const VERSIONS = 'versions';
const REF = 'main';
const STORAGE_KEY = 'hlx6-upgrade';
const HLX6_ONLY = { error: 'Requires Helix 6 upgrade', status: 501 };

const TYPE_MAP = {
  '.html': 'text/html',
  '.json': 'application/json',
  '.link': 'application/json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
};

/**
 * finds the content type by path extension
 * @param path
 */
function findContentType(path) {
  const ext = Object.keys(TYPE_MAP).find((e) => path.toLowerCase().endsWith(e));
  return TYPE_MAP[ext];
}

function sanitizeName(name) {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^-|-$/g, '');
}

// The API host rejects paths with characters other than [/a-zA-Z0-9._-] or with '..'.
function sanitizedPath(path) {
  const slash = path.lastIndexOf('/') + 1;
  const [, base, ext] = path.slice(slash).match(/^(.*?)(?:\.([^.]*))?$/);
  const extension = ext && sanitizeName(ext);
  return `${path.slice(0, slash)}${sanitizeName(base) || 'image'}${extension ? `.${extension}` : ''}`;
}

// Rewrite relative `media_` refs (src/href/srcset) to absolute URLs against
// `base`. Already-absolute and non-`media_` refs are left untouched.
function absolutizeMediaRefs(html, base) {
  return html.replace(/\b(src|href|srcset)=(["'])(.*?)\2/gi, (full, attr, quote, val) => {
    if (!val.includes('media_') || /^(https?:)?\/\//i.test(val.trim())) return full;
    return `${attr}=${quote}${new URL(val.trim(), base).href}${quote}`;
  });
}

// DA-owned endpoints proxied between DA_ADMIN and AEM_API.
async function getDaApiPath(api, org, site, path = '', { fetch } = {}) {
  const hlx6 = await isHlx6(org, site, { fetch });

  if (api === VERSIONS) {
    if (hlx6) return `${AEM_API}/${org}/sites/${site}/source${path}/.versions`;
    return `${DA_ADMIN}/versionsource/${org}/${site}${path}`;
  }

  if (api === CONFIG) {
    // TODO: For now config is only supported on DA_ADMIN
    // if (hlx6) {
    //   if (!site) return `${AEM_API}/${org}/config.json`;
    //   return `${AEM_API}/${org}/sites/${site}/config.json`;
    // }
    if (!site) return `${DA_ADMIN}/config/${org}/`;
    return `${DA_ADMIN}/config/${org}/${site}/`;
  }

  // HLX6 has no list api, so source formatting is used (with trailing slash).
  if (api === LIST) {
    if (!site) return `${DA_ADMIN}/list/${org}`;
    return `${DA_ADMIN}/list/${org}/${site}${path}`;
  }

  // SOURCE
  if (hlx6) return `${AEM_API}/${org}/sites/${site}/source${path}`;
  return `${DA_ADMIN}/source/${org}/${site}${path}`;
}

// AEM-only endpoints. New API origin or legacy admin.hlx.page with ref=main.
async function getAemApiPath(api, org, site, path = '') {
  const hlx6 = await isHlx6(org, site);

  if (hlx6) {
    if (api === 'jobs') return `${AEM_API}/${org}/sites/${site}/jobs${path}`;
    if (api === 'snapshots') return `${AEM_API}/${org}/sites/${site}/snapshots${path}`;
    return `${AEM_API}/${org}/sites/${site}/${api}${path}`;
  }

  // Legacy: singular forms for jobs/snapshots, ref in path.
  if (api === 'jobs') return `${HLX_ADMIN}/job/${org}/${site}/${REF}${path}`;
  if (api === 'snapshots') return `${HLX_ADMIN}/snapshot/${org}/${site}/${REF}${path}`;
  return `${HLX_ADMIN}/${api}/${org}/${site}/${REF}${path}`;
}

// HOF: wraps a method body so it receives resolved args. The first arg
// can be either `{ org, site, path, ...extras }` or a `/org/site/file/path`
// string; `extras` (second positional) merges in when arg is a string.
// `org` is required; `site` is required by most methods but optional for a
// few (e.g., `source.list({ org })` lists at the org level, merging DA-legacy
// folders with hlx6 source-bus sites).
// Bad input is logged but still passed through — the resulting fetch
// fails naturally and callers handle non-ok responses as usual.
function withArgs(fn) {
  return (arg = {}, extras = {}) => {
    const args = typeof arg === 'string'
      ? { ...fromPath(arg), ...extras }
      : arg;
    if (!args.org) {
      // eslint-disable-next-line no-console
      console.error('api: invalid args - pass /org/site/... string or { org, site, path }', arg);
    }
    if (typeof args.path === 'string' && !args.path.startsWith('/')) {
      args.path = `/${args.path}`;
    }
    return fn(args);
  };
}

// Ensure a path (or each path in an array) starts with `/`. Non-strings
// pass through untouched so callers handling unusual inputs aren't surprised.
function normalizePath(path) {
  if (Array.isArray(path)) return path.map(normalizePath);
  if (typeof path !== 'string') return path;
  return path.startsWith('/') ? path : `/${path}`;
}

// Create a new response with a different JSON response body
function adaptJsonResponse(resp, obj) {
  const adapted = new Response(JSON.stringify(obj), resp);
  // new Response(body, init) copies status, statusText and headers only, so the
  // permissions daFetch attached to the original response are carried over here.
  adapted.permissions = resp.permissions;
  return adapted;
}

function hlx6ToDaVersions({ snapshots, entries }) {
  const byId = new Map(snapshots.map((entry) => [entry.version, entry]));
  const history = entries.map(({ users = [], ...entry }) => {
    const version = byId.get(entry.snapshot);
    return { ...version, ...entry, users: users.map((email) => ({ email })) };
  });
  const versionIds = new Set(history.map((entry) => entry.version));
  // Snapshots may predate audit logging or have no journal entry after a best-effort write.
  return [...history, ...snapshots.filter((entry) => !versionIds.has(entry.version))]
    .sort((a, b) => (
      (b.timestamp ?? Date.parse(b['version-date']))
      - (a.timestamp ?? Date.parse(a['version-date']))
    ));
}

function jsonOpts(method, payload) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
}

// Dispatcher for AEM ops that accept path as string or array.
// Array of length >= 2 sends { paths, delete? } to the bulk endpoint.
// `forceUpdate` is bulk-only (server ignores it on single-path).
async function callPath({
  api, org, site, path, method, includeDelete = false, forceUpdate,
}) {
  if (Array.isArray(path) && path.length >= 2) {
    const baseHref = await getAemApiPath(api, org, site);
    const url = `${baseHref}${baseHref.startsWith(`${AEM_API}/`) ? '/' : '/*'}`;
    const payload = { paths: path };
    if (includeDelete) payload.delete = true;
    if (forceUpdate) payload.forceUpdate = true;
    return daFetch({ url, opts: jsonOpts('POST', payload) });
  }
  const single = Array.isArray(path) ? path[0] : path;
  const url = await getAemApiPath(api, org, site, single);
  return daFetch({ url, opts: { method } });
}

function toHlx6DaItem(parentPath, item) {
  // Normalize folder
  const isFolder = item.name.endsWith('/');
  let name = isFolder ? item.name.slice(0, -1) : item.name;

  // Set the path before extension removal
  const path = `${parentPath}/${name}`;

  // Remove extension for display
  const nameSplit = name.split('.');
  name = nameSplit.length > 1 ? nameSplit[0] : name;

  // Scaffold out the basics
  const daItem = { name, path, contentType: item['content-type'] };

  const ext = nameSplit.length > 1 && nameSplit.pop();
  if (ext) daItem.ext = ext;

  const lastModified = item['last-modified'];
  if (lastModified) {
    const unixTime = Math.floor(new Date(lastModified).getTime());
    daItem.lastModified = unixTime;
  }

  return daItem;
}

function hlx6ToDaList(parentPath, items) {
  return items.map((item) => {
    // Legacy DA items (no content-type) are returned as-is; callers handle their edge cases.
    if (!item['content-type']) return item;
    // HLX6 items: filter out hidden or nameless entries, then normalize.
    if (!item.name || item.name.startsWith('.')) return null;
    return toHlx6DaItem(parentPath, item);
  }).filter(Boolean);
}

// Parses a (possibly failed) list Response into normalized items, or `[]`
// on non-ok / unparseable bodies. Used to merge org-level DA-legacy and
// hlx6 source-bus listings, where either side may 404 independently.
async function parseListItems(resp, parentPath) {
  if (!resp?.ok) return [];
  let raw;
  try {
    raw = await resp.json();
  } catch {
    return [];
  }
  return Array.isArray(raw) ? hlx6ToDaList(parentPath, raw) : [];
}

// Later occurrences of the same folder/file name are dropped.
function dedupeByName(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.name || seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  });
}
