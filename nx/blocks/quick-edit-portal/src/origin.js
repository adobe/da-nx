import { fetchSidekickHosts } from '../../../../nx2/utils/aem-preview-publish.js';
import { isValidSiteIdentifier } from '../../../../nx2/utils/site-origin.js';

/**
 * Origins that may send INIT to the quick-edit portal.
 * DA and Experience Workspace origins may open any site; a site's own hosts
 * (`{ref}--{site}--{org}.{domain}`, or the preview host in its sidekick config)
 * may only open that site.
 */

const LABEL = '[a-z0-9]+(?:-[a-z0-9]+)*';

const TRUSTED_ORIGINS = [
  'https://da.live',
  'https://da.page',
  'https://author.aem.live',
  'https://experience.adobe.com',
];

const DA_LIVE_BRANCH_ORIGIN = new RegExp(`^https://${LABEL}--da-live--adobe\\.aem\\.(?:live|page)$`);

const SITE_ORIGIN = new RegExp(
  `^https://${LABEL}--(${LABEL})--(${LABEL})\\.(?:aem\\.(?:page|live|network)|(?:stage-)?preview\\.da\\.live)$`,
);

const REVIEW_ORIGIN = new RegExp(`^https://${LABEL}--${LABEL}--(${LABEL})--(${LABEL})\\.aem\\.reviews$`);

const LOCAL_ORIGIN = /^https?:\/\/localhost(?::\d+)?$/;

const PROD_PORTAL_ORIGIN = 'https://da.live';

/**
 * @param {string} origin - The INIT message's origin
 * @param {string} [portalOrigin] - The portal's own origin
 * @returns {{ any: true } | { org: string, site: string } | null}
 *   `any` for DA origins, the host's org/site for site origins, null otherwise
 */
export function getOriginScope(origin, portalOrigin = window.location.origin) {
  if (typeof origin !== 'string') return null;
  if (TRUSTED_ORIGINS.includes(origin) || DA_LIVE_BRANCH_ORIGIN.test(origin)) return { any: true };
  // localhost is only trusted outside production da.live, for local development.
  if (LOCAL_ORIGIN.test(origin)) return portalOrigin === PROD_PORTAL_ORIGIN ? null : { any: true };
  const [, site, org] = origin.match(SITE_ORIGIN) ?? origin.match(REVIEW_ORIGIN) ?? [];
  return site ? { org, site } : null;
}

/**
 * @param {ReturnType<typeof getOriginScope>} scope
 * @param {string} org - The org INIT asks to open
 * @param {string} site - The site INIT asks to open
 * @returns {boolean}
 */
export function isSiteInScope(scope, org, site) {
  if (!scope) return false;
  if (scope.any) return true;
  return scope.org === org?.toLowerCase() && scope.site === site?.toLowerCase();
}

const previewOrigins = {};

const fetchPreviewOrigin = async ({ org, site }) => {
  const { previewHost } = await fetchSidekickHosts(org, site);
  return previewHost && `https://${previewHost.toLowerCase()}`;
};

/**
 * @param {Object} opts
 * @param {string} opts.origin - The INIT message's origin
 * @param {string} opts.org - The org INIT asks to open
 * @param {string} opts.site - The site INIT asks to open
 * @returns {Promise<boolean>} True when the site's sidekick config names the origin as preview host
 */
export async function isPreviewHost({ origin, org, site }) {
  if (![org, site].every(isValidSiteIdentifier)) return false;
  const key = `${org}/${site}`;
  previewOrigins[key] ??= fetchPreviewOrigin({ org, site });
  const previewOrigin = await previewOrigins[key].catch(() => undefined);
  if (!previewOrigin) delete previewOrigins[key];
  return previewOrigin === origin;
}
