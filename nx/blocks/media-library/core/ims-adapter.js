/**
 * IMS adapter for media-library
 * Supports plugin mode token injection and falls back to nx2/utils/ims.js for app mode
 */

import { AEM_API_ORIGIN } from './constants.js';
import { createSitePacedFetch } from './rate-limit.js';

let cachedImsDetails;
let imsLoadPromise;
let isRedirectingToSignIn = false;

const aemApiFetch = createSitePacedFetch({ fetchFn: (url, opts) => fetch(url, opts) });

export function isSignInRedirectPending() {
  return isRedirectingToSignIn;
}

/**
 * Inject IMS token for plugin mode
 * @param {string} token - Bearer token from plugin host
 */
export function setImsDetails(token) {
  cachedImsDetails = { accessToken: { token } };
  imsLoadPromise = Promise.resolve(cachedImsDetails);
}

/**
 * Initialize IMS authentication
 * @returns {Promise<Object|null>} IMS details with accessToken
 */
export async function initIms() {
  if (cachedImsDetails && !cachedImsDetails.anonymous) {
    return cachedImsDetails;
  }
  if (imsLoadPromise) {
    return imsLoadPromise;
  }

  imsLoadPromise = (async () => {
    const { loadIms } = await import('../../../../nx2/utils/ims.js');
    try {
      const imsDetails = await loadIms();

      // Only cache authenticated sessions
      if (imsDetails && !imsDetails.anonymous) {
        cachedImsDetails = imsDetails;
      }
      return imsDetails;
    } catch (_) {
      // Fallback: if IMS timeout but token exists in window, use it
      if (window.adobeIMS?.getAccessToken) {
        const activeToken = window.adobeIMS.getAccessToken();
        if (activeToken) {
          const accessToken = typeof activeToken === 'string' ? { token: activeToken } : activeToken;
          const fallbackDetails = { accessToken, anonymous: false };
          cachedImsDetails = fallbackDetails;
          return fallbackDetails;
        }
      }

      imsLoadPromise = null;
      return null;
    }
  })();

  return imsLoadPromise;
}

/**
 * Authenticated fetch with IMS token
 * @param {string} url - URL to fetch
 * @param {Object} opts - Fetch options
 * @returns {Promise<Response>} Fetch response
 */
export const daFetch = async (url, opts = {}, pacing = {}) => {
  opts.headers ||= {};

  const isAemApi = url.startsWith(AEM_API_ORIGIN);

  // Add auth header if user is authenticated
  const hasAuthSession = !!localStorage.getItem('nx-ims');
  if (hasAuthSession || cachedImsDetails) {
    const imsDetails = await initIms();
    if (imsDetails && !imsDetails.anonymous && imsDetails.accessToken) {
      opts.headers.Authorization = `Bearer ${imsDetails.accessToken.token}`;
    }
  }

  let response;
  try {
    response = await (isAemApi ? aemApiFetch(url, opts, pacing) : fetch(url, opts));
  } catch (err) {
    // After the pacer's retries, an AEM API network error means the site is still rate limited.
    response = new Response(null, { status: isAemApi ? 429 : 500, statusText: err.message });
  }

  // Smart 401 handling: auto-redirect for anonymous users, show error for authenticated users
  if (response.status === 401) {
    const returningFromSignIn = new URLSearchParams(window.location.search).get('from_ims') === 'true'
      || window.location.hash.includes('from_ims=true');

    if (!returningFromSignIn) {
      const userHasAuthSession = !!localStorage.getItem('nx-ims');
      const hasActiveToken = !!window.adobeIMS?.getAccessToken?.();

      if (!userHasAuthSession && !hasActiveToken && !isRedirectingToSignIn) {
        // Anonymous user - auto-redirect to sign-in
        isRedirectingToSignIn = true;
        try {
          const { handleSignIn } = await import('../../../../nx2/utils/ims.js');
          handleSignIn();
        } catch (_) {
          // Silent fail in plugin mode where window.adobeIMS is not available
          // The 401 response will be handled by the calling code
          isRedirectingToSignIn = false;
        }
      }
    }
  }

  // Add DA permissions metadata
  response.permissions = response.headers.get('x-da-actions')?.split('=').pop().split(',');

  return response;
};
