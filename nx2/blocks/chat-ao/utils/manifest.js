import { getManifestId as getConfiguredManifestId } from '../../../utils/ewFlags.js';
import { AO_MANIFEST_ID } from '../ao-constants.js';
import { aoContext } from './uploads.js';

const MANIFEST_QUERY_PARAM = 'nx-chat-ao-manifest';

const RESOLVED_MANIFEST_CACHE_PREFIX = 'da-chat-ao-resolved-manifest';

function getResolvedManifestCacheKey(tenantId, userId) {
  return tenantId && userId ? `${RESOLVED_MANIFEST_CACHE_PREFIX}--${tenantId}--${userId}` : null;
}

// See docs/chat-ao-component.md#manifest-override. A resolved null is
// cached as '', distinct from never having asked (no key at all).
export async function fetchResolvedManifestId() {
  try {
    const { base, headers, tenantId, userId } = await aoContext();
    const cacheKey = getResolvedManifestCacheKey(tenantId, userId);
    if (cacheKey) {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached !== null) return cached || null;
    }

    const resp = await fetch(`${base}/api/v1/overrides/user/resolved`, { headers });
    if (!resp.ok) return null;
    const { manifest_id: manifestId } = await resp.json();

    if (cacheKey) {
      try {
        sessionStorage.setItem(cacheKey, manifestId ?? '');
      } catch {
        // best-effort — sessionStorage can throw (quota, private mode); safe to ignore
      }
    }
    return manifestId ?? null;
  } catch {
    return null;
  }
}

// See docs/chat-ao-component.md#manifest-override. debugMode is true only
// for the two explicit override tiers, not AO's own resolution or the default.
// The two explicit override tiers only (query, then site config); null when neither is set.
export async function resolveExplicitManifestId({
  org, site, search = window.location.search,
} = {}) {
  const queryManifest = new URLSearchParams(search).get(MANIFEST_QUERY_PARAM);
  if (queryManifest) return { manifestId: queryManifest, debugMode: true };

  const configManifest = (org && site) ? await getConfiguredManifestId({ org, site }) : null;
  if (configManifest) return { manifestId: configManifest, debugMode: true };

  return null;
}

export const DEFAULT_MANIFEST = Object.freeze({ manifestId: AO_MANIFEST_ID, debugMode: false });

export async function resolveManifestId({ org, site, search = window.location.search } = {}) {
  const explicit = await resolveExplicitManifestId({ org, site, search });
  if (explicit) return explicit;

  const resolvedManifest = await fetchResolvedManifestId();
  if (resolvedManifest) return { manifestId: resolvedManifest, debugMode: false };

  return DEFAULT_MANIFEST;
}
