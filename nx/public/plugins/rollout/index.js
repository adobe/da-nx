import { DA_ORIGIN } from '../../utils/constants.js';
import { createCopy, isSmartOverwriteEnabled } from '../../loc/copy.js';
import { DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { fromPath } from '../../../../nx2/utils/api.js';
import {
  checkSite, createCopyConfigLoader, getSource, sourceFetch,
} from '../../../blocks/loc/utils/source.js';

const DA_TRANSLATE = '/.da/translate.json';

// Helix 6 sites read from the source bus; legacy DA sites keep admin.da.live and the plugin token.
export async function loadSource(path, token) {
  const { org, site } = fromPath(path);
  if (await checkSite(org, site)) return getSource(path);
  return fetch(`${DA_ORIGIN}/source${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

// Same copy engine setup as the translation app: Helix 6 pages and versions go to the source bus.
export function createRolloutCopy(legacyFetch) {
  return createCopy({
    fetch: (url, opts) => sourceFetch(url, opts, { legacyFetch }),
    daOrigin: DA_ADMIN,
    loadConfig: createCopyConfigLoader({ legacyFetch }),
  });
}

async function fetchConf(org, repo, token) {
  try {
    const resp = await loadSource(`/${org}/${repo}${DA_TRANSLATE}`, token);
    return resp.json();
  } catch {
    // eslint-disable-next-line no-console
    console.log('Error fetching translation info.');
    return null;
  }
}

function getDestinationPath({ org, repo, currPrefix, destPrefix, sourcePath }) {
  const path = currPrefix === '/' ? `${destPrefix}${sourcePath}` : sourcePath.replace(currPrefix, destPrefix);
  return `/${org}/${repo}${path}`;
}

/**
 * Builds rollout targets for a comma-separated locale list.
 * @param {string} org - Org name.
 * @param {string} repo - Repo name.
 * @param {string} currPrefix - Prefix of the current page.
 * @param {string} [locales] - Comma-separated locale prefixes; empty or missing yields [].
 * @param {string} path - Current page path.
 * @returns {object[]} Target prefixes with source, destination and edit paths.
 */
function formatPrefixes(org, repo, currPrefix, locales, path) {
  const prefixes = locales ? locales.split(',') : [];

  return prefixes.map((prefix) => {
    const conf = {
      org,
      repo,
      currPrefix,
      destPrefix: prefix.replaceAll(' ', ''),
      sourcePath: path,
    };

    return {
      active: true,
      path: conf.destPrefix,
      source: `/${org}/${repo}${path}.html`,
      destination: `${getDestinationPath(conf)}.html`,
      edit: getDestinationPath(conf),
    };
  });
}

function getPrefixes(org, repo, path, json) {
  const { config, languages } = json;

  // Determine if path starts with a known language location
  const pathLang = languages.data.find((lang) => path.startsWith(`${lang.location}/`));
  if (pathLang) {
    return {
      currPrefix: pathLang.location,
      prefixes: formatPrefixes(org, repo, pathLang.location, pathLang.locales, path),
    };
  }

  // Determine if path starts with a known locale location
  const locales = languages.data.reduce((acc, lang) => {
    if (lang.locales) {
      const split = lang.locales.split(',').map((locale) => locale.trim());
      acc.push(...split);
    }
    return acc;
  }, []);
  const pathLocale = locales.find((locale) => path.startsWith(`${locale}/`));
  if (pathLocale) return { currPrefix: pathLocale, prefixes: [], isLocale: true };

  // Determine if there's a main source language
  const sourceLang = config.data.find((conf) => conf.key === 'source.language');
  if (!sourceLang) return { currPrefix: null, prefixes: [] };

  // Determine if there's a source language to rollout to from root
  const syncLang = languages.data.find((lang) => lang.name === sourceLang.value);
  if (!syncLang) return { currPrefix: null, prefixes: [] };

  const isSourceStore = syncLang.location !== '/';
  const targets = isSourceStore ? syncLang.location : syncLang.locales;
  return {
    currPrefix: '/',
    prefixes: formatPrefixes(org, repo, '/', targets, path),
    isSourceStore,
  };
}

/**
 * Resolves the current page's language and its rollout targets from the translate config.
 * @param {string} org - Org name.
 * @param {string} repo - Repo name.
 * @param {string} token - IMS access token.
 * @param {string} path - Current page path.
 * @returns {Promise<object|null>} Prefix details (isSourceStore: root targets the source
 *   language store; smartOverwrite: the site offers smart overwrite), or null if no translate
 *   config exists.
 */
export default async function getPrefixDetails(org, repo, token, path) {
  const json = await fetchConf(org, repo, token);
  if (!json) return null;
  return { ...getPrefixes(org, repo, path, json), smartOverwrite: !!isSmartOverwriteEnabled(json) };
}

const COPY_METHODS = {
  merge: 'mergeCopy',
  overwrite: 'overwriteCopy',
  'smart-overwrite': 'smartOverwriteCopy',
  'mark-in-sync': 'markInSync',
};
const RECORDS_BASELINE = new Set(['merge', 'overwrite']);

export async function rolloutPrefix({
  prefix, behavior, label, resolver, copy,
}) {
  prefix.status = 'none';
  prefix.root = prefix.path;
  delete prefix.skipped;
  delete prefix.removedUpstream;
  delete prefix.reordered;
  delete prefix.sync;
  delete prefix.outcome;
  const { error } = resolver ? await resolver.prepareSource(prefix) : {};
  prefix.error = error;
  if (error) {
    prefix.status = 'error';
    return;
  }
  const method = Object.hasOwn(COPY_METHODS, behavior) ? behavior : 'merge';
  if (method === 'mark-in-sync') {
    await copy.markInSync(prefix);
    if (prefix.status === 'success' && prefix.sync !== 'marked') prefix.status = 'none';
    return;
  }
  const options = RECORDS_BASELINE.has(method) ? { recordBaseline: true } : undefined;
  await copy[COPY_METHODS[method]](prefix, label, options);
}
