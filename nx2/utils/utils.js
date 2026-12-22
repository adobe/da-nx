import { env, loadStyle } from '../scripts/nx.js';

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
  local: 'http://localhost:8787',
  stage: 'https://stage-admin.da.live',
  prod: 'https://admin.da.live',
};

const DA_COLLAB_ENVS = {
  local: 'ws://localhost:4711',
  stage: 'wss://stage-collab.da.live',
  prod: 'wss://collab.da.live',
};

const DA_CONTENT_ENVS = {
  local: 'http://localhost:8788',
  stage: 'https://stage-content.da.live',
  prod: 'https://content.da.live',
};

const DA_LIVE_PREVIEW_ENVS = {
  local: 'https://localhost:8000',
  stage: 'https://stage-preview.da.live',
  prod: 'https://preview.da.live',
};

const DA_ETC_ENVS = {
  local: 'http://localhost:8787',
  prod: 'https://da-etc.adobeaem.workers.dev',
};

const DA_FEEDBACK_ENVS = {
  local: 'http://localhost:8787/feedback',
  stage: 'https://feedback.da.live/feedback',
  prod: 'https://feedback.da.live/feedback',
};

const DA_TRANSLATE_ENVS = {
  local: 'http://localhost:8788',
  stage: 'https://translate.da.live',
  prod: 'https://translate.da.live',
};

const PUBLISH_REQUESTS_ENVS = {
  local: 'http://localhost:8787',
  stage: 'https://publish-requests-ci.aem-poc-lab.workers.dev',
  prod: 'https://publish-requests.aem-poc-lab.workers.dev',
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
export const DA_FEEDBACK = getEnv('da-feedback', DA_FEEDBACK_ENVS);
export const DA_TRANSLATE = getEnv('da-translate', DA_TRANSLATE_ENVS);
export const PUBLISH_REQUESTS = getEnv('publish-requests', PUBLISH_REQUESTS_ENVS);

export const HLX_ADMIN = 'https://admin.hlx.page';
export const AEM_API = 'https://api.aem.live';

export const ALLOWED_TOKEN = [
  DA_ADMIN,
  DA_COLLAB,
  DA_CONTENT,
  DA_PREVIEW,
  DA_ETC,
  AEM_API,
  HLX_ADMIN,
  DA_TRANSLATE,
  PUBLISH_REQUESTS,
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

// Hosts whose tools work on the current site and take its path as hash (`#/org/site`).
const SITE_HASH_HOSTS = ['da.live', 'author.aem.live'];

const parseUrl = (href) => {
  try {
    return new URL(href, window.location.href);
  } catch {
    return undefined;
  }
};

// True for links on this site (incl. relative), da.live or author.aem.live.
export const acceptsSiteHash = (href) => {
  const url = parseUrl(href);
  if (!url) return false;
  return url.origin === window.location.origin || SITE_HASH_HOSTS.includes(url.hostname);
};

// Sets the site path (`fullpath` from hashChange, e.g. `/org/site`) as the url hash.
export const withSiteHash = ({ href, fullpath }) => {
  const url = parseUrl(href);
  if (!fullpath || !url) return href;
  url.hash = fullpath;
  return url.href;
};

export const loadPageStyle = (href) => new Promise((resolve) => {
  if (!document.querySelector(`head > link[href="${href}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  } else {
    resolve();
  }
});

export { loadStyle };
export { default as loadScript } from '../../nx/utils/script.js';

export const PRODUCT_NAME = 'Experience Workspace';

// Sets a dynamic title as `<name> | Experience Workspace`, or just the product name.
// Content-authored page titles should be maintained in the content instead.
export function setPageTitle(name) {
  document.title = name ? `${name} | ${PRODUCT_NAME}` : PRODUCT_NAME;
}

// Sheet-format JSON (as served by DA/AEM config stores) -> simple object,
// keyed by sheet name(s), values are each sheet's `data` array.
export function sheet2object(json) {
  if (!json || typeof json !== 'object') return json;

  if (json[':type'] === 'multi-sheet') {
    return (json[':names'] || []).reduce((acc, name) => {
      const sheet = json[name];
      acc[sheet?.[':sheetname'] || name] = sheet?.data;
      return acc;
    }, {});
  }

  if (json[':type'] === 'sheet') return { [json[':sheetname']]: json.data };

  return json;
}

// Primary data array of a sheet-format JSON response (first sheet of a multi-sheet).
export function getFirstSheet(json) {
  if (json?.[':type'] !== 'multi-sheet') return json?.data;
  return json[json[':names']?.[0]]?.data;
}

// Simple object (as returned by `sheet2object`) -> sheet-format JSON.
export function object2sheet(obj) {
  const names = Object.keys(obj);
  const toSheet = (data) => ({ total: data.length, limit: data.length, offset: 0, data });

  if (names.length === 1) {
    const [name] = names;
    return { ...toSheet(obj[name]), ':sheetname': name, ':type': 'sheet' };
  }

  return names.reduce((acc, name) => {
    acc[name] = toSheet(obj[name]);
    return acc;
  }, { ':type': 'multi-sheet', ':names': names });
}
