import { daFetch, isHlx6, source } from '../../../../nx2/utils/api.js';
import { AEM_API, DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { isValidSiteIdentifier } from '../../../../nx2/utils/site-origin.js';

export async function checkSite(org, site) {
  try {
    return await isHlx6(org, site);
  } catch {
    return false;
  }
}

export function getOrgSite(mountpoint) {
  let url;
  try {
    url = new URL(mountpoint);
  } catch {
    return {};
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const [org, sites, site, store] = segments;
  if (segments.length === 4 && sites === 'sites' && store === 'source') return { org, site };
  return { org, site: sites };
}

export async function getInitSite(config) {
  const { mountpoint, owner, repo } = config ?? {};
  if (mountpoint) {
    const { org, site } = getOrgSite(mountpoint);
    return [org, site].every(isValidSiteIdentifier) ? { org, site } : {};
  }
  const hlx6 = [owner, repo].every(isValidSiteIdentifier) && await checkSite(owner, repo);
  return hlx6 ? { org: owner, site: repo } : {};
}

/**
 * @param {unknown} pathname
 * @returns {boolean} True for a page path as `window.location.pathname` reports it
 */
export function isPagePath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return false;
  if (/%(?:25|2e|2f|5c)/i.test(pathname)) return false;
  return new URL(`https://localhost${pathname}`).pathname === pathname;
}

const getDocPath = (pathname) => (pathname.endsWith('/') ? `${pathname}index.html` : `${pathname}.html`);

export async function loadDocSource({ org, site, pathname }) {
  const path = getDocPath(pathname);
  const sourceUrl = await checkSite(org, site)
    ? `${AEM_API}/${org}/sites/${site}/source${path}`
    : `${DA_ADMIN}/source/${org}/${site}${path}`;
  const resp = await daFetch({ url: sourceUrl, opts: { method: 'HEAD' } });
  if (!resp.ok) return {};
  return { sourceUrl, permissions: resp.permissions ?? ['read', 'write'] };
}

export async function uploadImage({ org, site, path, body }) {
  if (await checkSite(org, site)) return source.uploadMedia({ org, site, path, body });
  const formData = new FormData();
  formData.append('data', body);
  return daFetch({ url: `${DA_ADMIN}/source/${org}/${site}${path}`, opts: { method: 'POST', body: formData } });
}
