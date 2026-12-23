/**
 * The one place that turns org / site / ref into a `{ref}--{site}--{org}.{domain}`
 * origin, and the one place that sends an IMS token to such a host.
 * Each part becomes a host label, so anything other than [a-z0-9_-] could
 * point the request (and the token) at another host.
 */

/**
 * @param {unknown} value
 * @returns {boolean} True when the value is safe as one host label component
 */
export const isValidSiteIdentifier = (value) => typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value);

/**
 * @param {Object} opts
 * @param {string} opts.org
 * @param {string} opts.site
 * @param {string} [opts.ref] - defaults to 'main'
 * @param {string} opts.domain - e.g. 'preview.da.live', 'aem.live', 'localhost:8000'
 * @returns {string} The origin, e.g. https://main--site--org.preview.da.live
 * @throws {Error} 'Invalid site context' when any part could change the host
 */
export function getSiteOrigin({ org, site, ref = 'main', domain }) {
  if (![org, site, ref].every(isValidSiteIdentifier)) throw new Error('Invalid site context');
  const protocol = domain.startsWith('localhost') ? 'http' : 'https';
  const host = `${ref}--${site}--${org}.${domain}`;
  // Defense in depth: the parsed host must be exactly the one we built.
  if (new URL(`${protocol}://${host}`).host !== host.toLowerCase()) throw new Error('Invalid site context');
  return `${protocol}://${host}`;
}

/**
 * Exchanges the IMS token for a preview session cookie via /gimme_cookie.
 * @param {Object} opts - getSiteOrigin options plus `token`
 * @param {string} opts.token
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<Response>} Rejects without sending the token if the origin is invalid
 */
export async function previewLogin({
  org, site, ref, domain, token, signal,
}) {
  return fetch(`${getSiteOrigin({ org, site, ref, domain })}/gimme_cookie`, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}
