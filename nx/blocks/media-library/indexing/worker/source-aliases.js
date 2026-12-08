import { workerDaFetch } from './fetch.js';
import { processConcurrently } from '../parse-utils.js';
import { getDedupeKey } from '../../core/urls.js';
import {
  getOriginalPaths,
  mergeOriginalPaths,
  getOriginalDisplayName,
  getFileName,
} from '../../core/files.js';
import { IndexConfig } from '../../core/constants.js';
import { getListUrl, toListItems } from '../../core/source-api.js';

export async function reconcileSourceAliases({
  index, org, repo, sourceOrigin, imsToken, listings = new Map(),
}) {
  const entries = index.filter((entry) => getDedupeKey(entry.url).startsWith('media_'));
  const paths = new Set(entries.flatMap((entry) => getOriginalPaths(entry.originalPath))
    .filter((path) => path.startsWith('/')));
  const folders = [...new Set([...paths].map((path) => path.slice(0, path.lastIndexOf('/'))))];
  await processConcurrently(folders, async (folder) => {
    if (listings.has(folder)) return;
    const files = new Set();
    const tokens = new Set();
    let continuationToken;
    const listPath = `/${org}/${repo}${folder}`;
    const listUrl = getListUrl({ sourceOrigin, path: listPath });
    do {
      const response = await workerDaFetch(listUrl, imsToken, {
        headers: continuationToken ? { 'da-continuation-token': continuationToken } : {},
      });
      if (response.status === 404 && !continuationToken) break;
      if (!response.ok) {
        // eslint-disable-next-line no-console
        console.warn(`[MediaIndexer] Cannot verify source aliases in ${folder || '/'} (HTTP ${response.status}); preserving previous aliases.`);
        listings.set(folder, null);
        return;
      }
      const body = await response.json();
      const items = Array.isArray(body)
        ? toListItems({ sourceOrigin, path: listPath, body })
        : null;
      if (!items || items.some((item) => typeof item.path !== 'string')) {
        throw new Error(`Invalid source listing for ${folder || '/'}`);
      }
      items.forEach((item) => {
        const prefix = `/${org}/${repo}/`;
        if (item.ext && item.path.startsWith(prefix)) files.add(item.path.slice(prefix.length - 1));
      });
      continuationToken = response.headers.get('da-continuation-token');
      if (continuationToken && tokens.has(continuationToken)) {
        throw new Error(`Repeated source listing continuation token for ${folder || '/'}`);
      }
      if (continuationToken) tokens.add(continuationToken);
    } while (continuationToken);
    listings.set(folder, files);
  }, IndexConfig.MAX_CONCURRENT_FETCHES);

  let changed = 0;
  entries.forEach((entry) => {
    const originalPaths = getOriginalPaths(entry.originalPath);
    const retainedPaths = originalPaths.filter((path) => {
      if (!path.startsWith('/')) return true;
      const folder = path.slice(0, path.lastIndexOf('/'));
      return !listings.get(folder) || listings.get(folder).has(path);
    });
    const originalPath = mergeOriginalPaths(...retainedPaths);
    if (entry.originalPath === originalPath) return;
    const displayName = getOriginalDisplayName({
      originalPath,
      displayName: retainedPaths.length ? entry.displayName : getFileName(entry.url),
    });
    entry.originalPath = originalPath;
    entry.displayName = displayName;
    changed += 1;
  });
  return changed;
}
