import { Domains, DA_ETC_ORIGIN } from './constants.js';
import {
  etcFetch, getLivePreviewUrl, isDeliveryStandaloneUrl, convertToAemPage, resolveMediaUrl,
} from './urls.js';
import { isImage } from './media.js';
import { ErrorCodes, logMediaLibraryError } from './errors.js';
import { getMessage } from './messages.js';
import {
  getCanonicalMediaTimestamp as _getCanonicalMediaTimestamp,
  sortMediaData as _sortMediaData,
} from '../indexing/parse-utils.js';

export function formatDateTime(isoString) {
  if (!isoString) return 'Unknown';

  try {
    const date = new Date(isoString);
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return 'Invalid Date';
  }
}

export function pluralize(singular, plural, count) {
  return count === 1 ? singular : plural;
}

export const getCanonicalMediaTimestamp = _getCanonicalMediaTimestamp;

export function getItemStatus(item) {
  if (!item) return 'unused';
  if (item.status) return item.status;
  return item.doc ? 'referenced' : 'unused';
}

export const sortMediaData = _sortMediaData;

export function deduplicateMediaByHash(mediaData) {
  if (!mediaData || mediaData.length === 0) return [];

  const hashMap = new Map();

  mediaData.forEach((entry) => {
    const { hash } = entry;
    if (!hash) return;

    const existing = hashMap.get(hash);

    if (!existing) {
      hashMap.set(hash, entry);
      return;
    }

    const hasDoc = entry.doc && entry.doc !== '';
    const existingHasDoc = existing.doc && existing.doc !== '';

    if (hasDoc && !existingHasDoc) {
      hashMap.set(hash, entry);
      return;
    }

    if (!hasDoc && existingHasDoc) {
      return;
    }

    const entryTs = getCanonicalMediaTimestamp(entry);
    const existingTs = getCanonicalMediaTimestamp(existing);

    if (entryTs > existingTs) {
      hashMap.set(hash, entry);
    }
  });

  return Array.from(hashMap.values());
}

function shouldDebugLog() {
  const params = new URLSearchParams(window.location.search);
  const debugValue = params.get('debug');
  return debugValue?.split(',').some((value) => value === 'auth' || value === 'perf')
    || localStorage.getItem('debug:perf') === '1';
}

export function debugLog(message, data) {
  if (shouldDebugLog()) {
    // eslint-disable-next-line no-console
    console.log(`[MediaLibrary:Auth] ${message}`, data);
  }
}

export async function checkSiteImageAccess(href) {
  const options = { method: 'HEAD', credentials: 'omit', cache: 'no-store' };
  let response;
  try {
    response = await fetch(href, options);
  } catch (error) {
    debugLog('Direct anonymous image check failed; trying proxy', { message: error.message });
    try {
      response = await etcFetch(href, 'cors', options);
      if (response.url && !response.url.startsWith(`${DA_ETC_ORIGIN}/cors?`)) {
        throw new Error('Proxy redirected away from the image endpoint');
      }
    } catch (proxyError) {
      debugLog('Anonymous image check failed', { message: proxyError.message });
      logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, { status: 0 });
      return { error: getMessage('NOTIFY_VERIFY_AUTH'), status: 0 };
    }
  }
  const { status } = response;
  debugLog('Anonymous image check response', { status });
  if (status === 401 || status === 403) return { requiresAuth: true, status };
  if (status === 404 || status === 410) return { missing: true, status };
  if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
    return { requiresAuth: false, status };
  }
  logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, { status });
  return { error: getMessage('NOTIFY_VERIFY_AUTH'), status };
}

async function requestPreviewLogin(owner, repo) {
  try {
    const { initIms } = await import('./ims-adapter.js');
    const imsDetails = await initIms();
    const { accessToken } = imsDetails || {};
    const url = `${getLivePreviewUrl(owner, repo)}/gimme_cookie`;

    debugLog('Requesting preview login', { owner, repo, tokenAvailable: !!accessToken?.token });

    const response = await fetch(url, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${accessToken?.token}` },
    });

    if (!response.ok) {
      debugLog('Preview.da.live login failed', { status: response.status });
      if (response.status === 401 || response.status === 403) {
        return { authFailed: true, status: response.status };
      }
      logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, {
        org: owner, repo, status: response.status,
      });
      return { error: getMessage('NOTIFY_VERIFY_AUTH'), status: response.status };
    }

    debugLog('Preview login request succeeded; cookie acceptance has not been verified', { status: response.status });
    return { ok: true, status: response.status };
  } catch (error) {
    debugLog('Preview.da.live login failed', error);
    logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, { org: owner, repo, status: 0 });
    return { error: getMessage('NOTIFY_VERIFY_AUTH'), status: 0 };
  }
}

export async function livePreviewLogin(owner, repo) {
  const result = await requestPreviewLogin(owner, repo);
  return !!result.ok;
}

export function getSitePreviewImageUrl(media, org, repo) {
  if (!isImage(media?.url)
    || !isDeliveryStandaloneUrl(convertToAemPage(media.url), org, repo)) return null;
  const url = new URL(resolveMediaUrl(media.url, org, repo));
  const siteHost = `main--${repo}--${org}`;
  if (![`${siteHost}${Domains.AEM_PAGE}`, `${siteHost}${Domains.AEM_LIVE}`].includes(url.hostname)) return null;
  url.hostname = `${siteHost}${Domains.AEM_PAGE}`;
  return url.href;
}

export async function checkPreviewImage(href) {
  try {
    const response = await fetch(href, { credentials: 'include', cache: 'no-store' });
    debugLog('Preview image access check', { status: response.status });
    if (response.status === 401 || response.status === 403) {
      return { authFailed: true, status: response.status };
    }
    if ((response.ok && !response.headers.get('content-type')?.includes('text/html'))
      || response.status === 404 || response.status === 410) {
      return { ok: response.ok, status: response.status };
    }
    logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, { status: response.status });
    return { error: getMessage('NOTIFY_VERIFY_AUTH'), status: response.status };
  } catch (error) {
    debugLog('Preview image access check failed', { message: error.message });
    logMediaLibraryError(ErrorCodes.AUTH_CHECK_FAILED, { status: 0 });
    return { error: getMessage('NOTIFY_VERIFY_AUTH'), status: 0 };
  }
}

export async function verifyPreviewImage(href, org, repo) {
  const siteResult = await checkSiteImageAccess(href);
  if (!siteResult.requiresAuth) return siteResult;
  const loginResult = await requestPreviewLogin(org, repo);
  if (!loginResult.ok) return loginResult;
  const result = await checkPreviewImage(href.replace(Domains.AEM_PAGE, Domains.PREVIEW_DA_LIVE));
  return { requiresAuth: true, ...result };
}

export function getMediaLibraryHostMode() {
  if (typeof window === 'undefined' || !window.location?.pathname) {
    return 'app';
  }
  return window.location.pathname.includes('/apps/media-library') ? 'app' : 'plugin';
}

export function isMediaLibraryPluginMode() {
  return getMediaLibraryHostMode() === 'plugin';
}

export function withTimeout(promise, ms, reason = 'timeout') {
  let timeoutId;
  const deadline = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(reason)), ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      clearTimeout(timeoutId);
    }),
    deadline,
  ]);
}
