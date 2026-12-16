import { daFetch, status } from '../../../../../nx2/utils/api.js';
import { HLX_ADMIN } from '../../../../../nx2/utils/utils.js';
import { createLimiter, getSiteLimiter, withRetry } from '../../../../../nx2/utils/rate-limit.js';
import { checkSite } from '../../utils/source.js';
import { getHasExt, formatDate } from '../../utils/utils.js';

function getDate(suppliedDate) {
  const { date, time } = formatDate(suppliedDate);
  return `${date} ${time}`;
}

function splitPath(path) {
  const [, org, site, ...parts] = path.split('/');

  // Force a trailing slash if page name is index
  if (parts[parts.length - 1] === 'index') parts[parts.length - 1] = '';

  return [org, site, ...parts];
}

export function getEditPath(path) {
  const hasExt = getHasExt(path);
  const view = hasExt ? 'sheet' : 'edit';
  const indexedPath = path.endsWith('/') ? `${path}index` : path;
  const editPath = hasExt ? indexedPath.replace('.json', '') : indexedPath;
  return `https://da.live/${view}#${editPath}`;
}

export function getAemPaths(path) {
  const [org, site, ...parts] = splitPath(path);

  // Force a trailing slash if page name is index
  if (parts[parts.length - 1] === 'index') parts[parts.length - 1] = '';

  const pathname = `/${parts.join('/')}`;
  const getPath = (tld) => `https://main--${site}--${org}.aem.${tld}${pathname}`;

  return {
    preview: getPath('page'),
    publish: getPath('live'),
  };
}

const limiters = {};

function getLimiter(org, site) {
  const key = `/${org}/${site}`;
  limiters[key] ??= createLimiter();
  return limiters[key];
}

export async function getAemDetails({ path, signal }) {
  signal?.throwIfAborted();
  const [org, site, ...parts] = splitPath(path);
  const aemPath = `/${parts.join('/')}`;
  const hlx6 = await checkSite(org, site);
  const url = `${HLX_ADMIN}/status/${org}/${site}/main${aemPath}`;
  const request = hlx6
    ? () => status.get({
      org, site, path: aemPath, opts: { signal },
    })
    : () => daFetch({ url, opts: { method: 'GET', signal } });
  const limit = await getSiteLimiter({ org, site }) ?? getLimiter(org, site);

  let resp;
  try {
    resp = await withRetry(request, { limit, cost: 2, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  if (!resp?.ok) return { preview: 'Unknown', publish: 'Unknown' };
  const json = await resp.json();

  const { lastModified: previewDate } = json.preview;
  const { lastModified: publishDate } = json.live;

  return {
    preview: previewDate ? getDate(previewDate) : 'Never',
    publish: publishDate ? getDate(publishDate) : 'Never',
  };
}
