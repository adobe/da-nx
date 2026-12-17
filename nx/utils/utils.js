import { env } from '../scripts/nexter.js';
import { getSiteOrigin, previewLogin } from '../../nx2/utils/site-origin.js';

export const SUPPORTED_FILES = {
  html: 'text/html',
  jpeg: 'image/jpeg',
  json: 'application/json',
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

// Default dev to use stage servers
const DA_DEFAULT_ENV = env === 'dev' ? 'stage' : env;

const DA_ADMIN_ENVS = {
  dev: 'http://localhost:8787',
  stage: 'https://stage-admin.da.live',
  prod: 'https://admin.da.live',
};

const DA_COLLAB_ENVS = {
  dev: 'ws://localhost:4711',
  stage: 'wss://stage-collab.da.live',
  prod: 'wss://collab.da.live',
};

const DA_CONTENT_ENVS = {
  dev: 'http://localhost:8788',
  stage: 'https://stage-content.da.live',
  prod: 'https://content.da.live',
};

const DA_LIVE_PREVIEW_ENVS = {
  dev: 'https://localhost:8000',
  stage: 'https://stage-preview.da.live',
  prod: 'https://preview.da.live',
};

const DA_ETC_ENVS = {
  dev: 'http://localhost:8787',
  prod: 'https://da-etc.adobeaem.workers.dev',
};

function getEnv(key, envs) {
  const params = new URLSearchParams(window.location.search);
  const query = params.get(key);
  if (query === 'reset') {
    localStorage.removeItem(key);
  } else if (query) {
    localStorage.setItem(key, query);
  }
  const override = localStorage.getItem(key);
  return envs[override] || envs[DA_DEFAULT_ENV];
}

export const DA_ADMIN = getEnv('da-admin', DA_ADMIN_ENVS);
export const DA_COLLAB = getEnv('da-collab', DA_COLLAB_ENVS);
export const DA_CONTENT = getEnv('da-content', DA_CONTENT_ENVS);
export const DA_PREVIEW = getEnv('da-preview', DA_LIVE_PREVIEW_ENVS);
export const DA_ETC = getEnv('da-etc', DA_ETC_ENVS);

export const HLX_ADMIN = 'https://admin.hlx.page';
export const AEM_API = 'https://api.aem.live';

/** Env-aware live-preview domain, e.g. preview.da.live (stage, da.page and local aware). */
export function getLivePreviewDomain() {
  const domain = DA_PREVIEW.replace(/^https?:\/\//, '');
  return window.location.origin === 'https://da.page' ? domain.replace('.live', '.page') : domain;
}

/**
 * Builds a live-preview URL for a site, e.g.
 * https://main--repo--org.preview.da.live. Uses the env-aware DA_PREVIEW origin
 * (respecting ?da-preview= / localStorage overrides) and swaps to .page hosts
 * when running on da.page.
 * @param {string} org - Organization name
 * @param {string} repo - Repository name
 * @param {string} [ref] - Branch/ref (defaults to 'main')
 * @returns {string} The live-preview origin
 */
export function getLivePreviewUrl(org, repo, ref = 'main') {
  return getSiteOrigin({
    org, site: repo, ref, domain: getLivePreviewDomain(),
  });
}

/**
 * Sets the live-preview session cookie by exchanging the IMS token via
 * /gimme_cookie. Enables loading auth-gated content from preview.da.live.
 * @param {string} org - Organization name
 * @param {string} repo - Repository name
 * @param {string} [ref] - Branch/ref (defaults to 'main')
 * @param {Object} [imsDetails] - Reuse the host's initialized identity
 * @returns {Promise<boolean>} True if the cookie was set, false when anonymous or on failure
 */
export async function livePreviewLogin(org, repo, ref, imsDetails) {
  try {
    const ims = imsDetails || await (await import('./ims.js')).loadIms();
    if (ims.anonymous || !ims.accessToken?.token) return false;
    const resp = await previewLogin({
      org, site: repo, ref, domain: getLivePreviewDomain(), token: ims.accessToken.token,
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export const ALLOWED_TOKEN = [
  DA_ADMIN,
  DA_COLLAB,
  DA_CONTENT,
  DA_PREVIEW,
  DA_ETC,
  AEM_API,
  HLX_ADMIN,
];

const IMS_HASH_KEYS = ['access_token', 'old_hash', 'ld_hash'];

const stripImsHash = (hash) => {
  const parts = hash.split('#');
  const filtered = parts.filter((part, i) => {
    if (i === 0) return true;
    return !IMS_HASH_KEYS.some((key) => part.startsWith(`${key}=`));
  });
  return filtered.join('#');
};

const parseWindowPath = () => {
  const pathView = window.location.pathname.slice(1);
  const view = pathView === '' ? 'browse' : pathView;

  if (location.hash.endsWith('/index')) {
    const clean = location.hash.slice(0, -5);
    history.replaceState(null, '', clean);
  }

  const cleanHash = stripImsHash(location.hash);
  if (cleanHash !== location.hash) {
    history.replaceState(null, '', `${location.pathname}${location.search}${cleanHash}`);
  }

  let fullpath = cleanHash.slice(1);
  if (!fullpath || !fullpath.startsWith('/')) return null;

  if (view !== 'config' && fullpath.endsWith('/')) {
    fullpath = fullpath.slice(0, -1);
    history.replaceState(null, '', `${location.pathname}${location.search}#${fullpath}`);
  }

  const [org, site, ...parts] = fullpath.slice(1).split('/');
  if (!org || (parts.length && !site)) return null;

  const path = parts.join('/') || null;

  return { view, org, site: site || null, path, fullpath };
};

export const hashChange = (() => {
  const listeners = new Set();

  window.addEventListener('hashchange', () => {
    const pathDetails = parseWindowPath();
    listeners.forEach((fn) => fn(pathDetails));
  });

  return {
    subscribe(fn) {
      listeners.add(fn);
      fn(parseWindowPath());
      return () => listeners.delete(fn);
    },
  };
})();

export const loadStyle = (() => {
  const cache = {};

  return (supplied) => {
    // Convenience replacement for WCs
    const path = supplied.replace('.js', '.css');

    cache[path] ??= new Promise((resolve) => {
      (async () => {
        const resp = await fetch(path);
        const text = await resp.text();
        const sheet = new CSSStyleSheet();
        sheet.path = path;
        sheet.replaceSync(text);
        resolve(sheet);
      })();
    });

    return cache[path];
  };
})();
