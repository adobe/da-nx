import { listSource } from './source.js';
import {
  Paths, Domains, DA_LIVE_EDIT_BASE, AEM_API_ORIGIN,
} from './constants.js';
import { ErrorCodes, logMediaLibraryError } from './errors.js';
import { getMessage } from './messages.js';
import {
  normalizeSitePath as _normalizeSitePath,
  getContentPathFromSitePath as _getContentPathFromSitePath,
} from '../indexing/parse-utils.js';

function normalizeDocPath(docPath) {
  if (!docPath) return '';
  return docPath.replace(new RegExp(`${Paths.EXT_HTML.replace('.', '\\.')}$`), '')
    .replace(new RegExp(`${Paths.EXT_MD.replace('.', '\\.')}$`), '');
}

/**
 * Preview hosts resolve folder index pages at /path/, not /path/index.
 * Maps normalized doc paths like /locale/recipes/index → /locale/recipes/
 */
function previewPathFromNormalizedDoc(normalized) {
  if (!normalized) return '/';
  if (normalized === Paths.INDEX || normalized === 'index') return '/';
  if (normalized.endsWith('/index')) {
    const folder = normalized.slice(0, -'/index'.length);
    return folder ? `${folder}/` : '/';
  }
  return normalized;
}

// Shortens doc path for display (e.g. /docs/foo.html -> docs/foo).
export function formatDocPath(docPath) {
  const normalized = normalizeDocPath(docPath);
  return normalized === Paths.INDEX || normalized === 'index' ? '/' : (normalized || '/');
}

export function getEditUrl(org, repo, docPath) {
  const cleanPath = normalizeDocPath(docPath);
  return `${DA_LIVE_EDIT_BASE}${org}/${repo}${cleanPath}`;
}

export function getViewUrl(org, repo, docPath) {
  const normalized = normalizeDocPath(docPath);
  const cleanPath = previewPathFromNormalizedDoc(normalized);
  return `https://main--${repo}--${org}${Domains.AEM_PAGE}${cleanPath}`;
}

function tryDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Route segment from location.hash, without OAuth-style tails such as
 * #access_token=… that share the same URL fragment as the site path.
 * Also handles percent-encoded delimiters (e.g. …/repo%23access_token=…).
 * Strips query parameters (? or %3F) from the path.
 */
export function parseSitePathFromHash(hash) {
  if (!hash) return '';
  const withoutLeading = hash.startsWith('#') ? hash.slice(1) : hash;
  const decoded = tryDecodeURIComponent(withoutLeading);
  let path = (decoded.split('#')[0] ?? '').trim();
  if (path.includes('%23')) {
    path = (path.split('%23')[0] ?? '').trim();
  }
  // Remove query parameters (? or %3F)
  path = (path.split('?')[0] ?? '').trim();
  if (path.includes('%3F') || path.includes('%3f')) {
    path = path.replace(/(%3F|%3f).*/i, '').trim();
  }
  return path;
}

/**
 * Parses current URL into sitePath (from hash) and URLSearchParams (from regular query string).
 * Returns { sitePath: '/org/repo', params: URLSearchParams }
 */
export function parseRouteState() {
  // Read sitePath from hash (strip leading #)
  const sitePath = window.location.hash.slice(1) || '';

  // Read all params from regular query string
  const params = new URLSearchParams(window.location.search);

  return { sitePath, params };
}

/**
 * Builds full URL with regular query params + hash sitePath.
 * Preserves environment params (nx, debug, perf) and merges with app state params.
 * Returns URL like ?nx=local&filter=videos#/org/repo
 */
export function buildUrlWithState(sitePath, appParams, preserveEnvParams = true) {
  const merged = new URLSearchParams();

  // Preserve existing environment params if requested
  if (preserveEnvParams) {
    const current = new URLSearchParams(window.location.search);
    const envParams = ['nx', 'nxver', 'debug', 'perf']; // Environment param whitelist
    envParams.forEach((key) => {
      const val = current.get(key);
      if (val) merged.set(key, val);
    });
  }

  // Add app state params (omit empty values)
  for (const [key, value] of appParams.entries()) {
    if (value && value.trim()) {
      merged.set(key, value);
    }
  }

  const queryString = merged.toString();
  return queryString ? `?${queryString}#${sitePath}` : `#${sitePath}`;
}

export function getBasePath() {
  const hash = parseSitePathFromHash(window.location.hash);
  if (!hash) return null;
  const parts = hash.split('/').slice(3);
  return `/${parts.join('/')}`;
}

export const normalizeSitePath = _normalizeSitePath;

export function getMediaLibraryAppHref(sitePath) {
  const normalized = normalizeSitePath(sitePath);
  if (!normalized) return '';

  let base = 'https://da.live/apps/media-library';
  let queryParams = '';

  if (typeof window !== 'undefined' && window.location) {
    const { hostname, origin, search } = window.location;
    if (hostname === 'da.live' || hostname.endsWith('.da.live')) {
      base = `${origin}/apps/media-library`;
    }

    // Preserve environment-related query params for dev/stage workflows
    if (search) {
      const params = new URLSearchParams(search);
      const preserveParams = new URLSearchParams();

      // Preserve nx, da-admin, da-etc params (dev/stage environment switchers)
      ['nx', 'da-admin', 'da-etc'].forEach((key) => {
        const value = params.get(key);
        if (value) preserveParams.set(key, value);
      });

      const paramString = preserveParams.toString();
      if (paramString) queryParams = `?${paramString}`;
    }
  }

  return `${base}${queryParams}#${normalized}`;
}

export const getContentPathFromSitePath = _getContentPathFromSitePath;

export function resolveAbsolutePath(path, isFolder = false) {
  const basePath = getBasePath();
  if (!basePath || path.startsWith(basePath)) return path;
  if (isFolder && path === '/') return basePath;
  return `${basePath}${path}`;
}

function toFailedValidation(error) {
  return {
    valid: false,
    error: error.message,
    ...(error.code === ErrorCodes.RATE_LIMITED ? { suggestion: getMessage('SITE_BUSY_HINT') } : {}),
  };
}

// Validates sitePath exists via DA or the Helix 6 source bus; returns org, repo, or throws.
export async function validateSitePath(sitePath) {
  if (!sitePath) {
    logMediaLibraryError(ErrorCodes.VALIDATION_SITE_PATH_MISSING, {});
    return { valid: false, error: getMessage('VALIDATION_ENTER_SITE_URL') };
  }

  const parts = sitePath.split('/').filter(Boolean);

  if (parts.length < 2) {
    logMediaLibraryError(ErrorCodes.VALIDATION_SITE_PATH_MISSING, {});
    return {
      valid: false,
      error: getMessage('VALIDATION_ENTER_SITE_URL'),
    };
  }

  const [org, repo, ...restPath] = parts;

  if (restPath.length === 0) {
    try {
      const listing = await listSource(`/${org}/${repo}/`);

      if (listing.ok) {
        const { items, sourceOrigin } = listing;

        // DA lists a missing site as empty; an empty Helix 6 site is valid.
        if (sourceOrigin !== AEM_API_ORIGIN && !items?.length) {
          logMediaLibraryError(ErrorCodes.VALIDATION_SITE_NOT_FOUND, { path: `/${org}/${repo}`, status: 404 });
          return {
            valid: false,
            error: getMessage('VALIDATION_SITE_NOT_FOUND', { path: `/${org}/${repo}` }),
          };
        }

        return { valid: true, org, repo };
      }

      if (listing.status === 404) {
        logMediaLibraryError(ErrorCodes.VALIDATION_SITE_NOT_FOUND, { path: `/${org}/${repo}`, status: 404 });
        return { valid: false, error: getMessage('VALIDATION_SITE_NOT_FOUND', { path: `/${org}/${repo}` }) };
      }

      if (listing.status === 401 || listing.status === 403) {
        logMediaLibraryError(ErrorCodes.DA_READ_DENIED, { path: `/${org}/${repo}`, status: listing.status });
        return {
          valid: false,
          error: getMessage('VALIDATION_SITE_403'),
          suggestion: getMessage('VALIDATION_SITE_403_SUGGESTION'),
        };
      }

      if (listing.status === 429) {
        return {
          valid: false,
          error: getMessage('SITE_BUSY'),
          suggestion: getMessage('SITE_BUSY_HINT'),
        };
      }

      if (listing.status >= 500) {
        return { valid: false, error: getMessage('VALIDATION_SERVER_ERROR') };
      }

      return { valid: false, error: `Validation failed: ${listing.status}` };
    } catch (error) {
      return toFailedValidation(error);
    }
  }

  const lastSegment = restPath[restPath.length - 1];
  const parentParts = [org, repo, ...restPath.slice(0, -1)];
  const parentPath = `/${parentParts.join('/')}`;

  try {
    const listing = await listSource(parentPath);

    if (!listing.ok) {
      if (listing.status === 404) {
        logMediaLibraryError(ErrorCodes.VALIDATION_PATH_NOT_FOUND, {
          path: parentPath,
          status: 404,
        });
        return {
          valid: false,
          error: getMessage('VALIDATION_PATH_NOT_FOUND', { path: parentPath }),
        };
      }

      if (listing.status === 401 || listing.status === 403) {
        logMediaLibraryError(
          ErrorCodes.DA_READ_DENIED,
          { path: parentPath, status: listing.status },
        );
        return {
          valid: false,
          error: getMessage('VALIDATION_PATH_403'),
          suggestion: getMessage('VALIDATION_PATH_403_SUGGESTION'),
        };
      }

      if (listing.status === 429) {
        return {
          valid: false,
          error: getMessage('SITE_BUSY'),
          suggestion: getMessage('SITE_BUSY_HINT'),
        };
      }

      if (listing.status >= 500) {
        return { valid: false, error: getMessage('VALIDATION_SERVER_ERROR') };
      }

      return { valid: false, error: `Validation failed: ${listing.status}` };
    }

    const { items } = listing;

    if (!items || items.length === 0) {
      return {
        valid: false,
        error: getMessage('VALIDATION_PATH_EMPTY', { path: parentPath }),
      };
    }

    const targetEntry = items.find((child) => {
      const childName = child.path.split('/').pop();
      return childName === lastSegment;
    });

    if (!targetEntry) {
      logMediaLibraryError(ErrorCodes.VALIDATION_PATH_NOT_FOUND, { path: `${parentPath}/${lastSegment}`, status: 404 });
      return {
        valid: false,
        error: getMessage('VALIDATION_PATH_NOT_FOUND_CHILD', { path: `/${[org, repo, ...restPath].join('/')}` }),
        suggestion: getMessage('VALIDATION_PATH_NOT_FOUND_SUGGESTION', { segment: lastSegment, parentPath }),
      };
    }

    if (targetEntry.ext) {
      return {
        valid: false,
        error: getMessage('VALIDATION_SITE_PATH_FILE'),
        suggestion: parentPath,
        isFile: true,
        fileType: targetEntry.ext,
        fileName: lastSegment,
      };
    }

    return { valid: true, org, repo };
  } catch (error) {
    return toFailedValidation(error);
  }
}
