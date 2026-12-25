import { workerDaFetch } from './fetch.js';
import { normalizePath } from '../parse-utils.js';
import { isLinkRow } from '../upload-links.js';
import { getSourceUrl } from '../../core/source-api.js';
import { canonicalizeMediaUrl } from '../../core/urls.js';
import { isUnavailable, rateLimitedError } from '../../core/errors.js';
import { IndexFiles, SheetNames } from '../../core/constants.js';

// The size after the # can differ between references to the same image
const MEDIA_SIZE_RE = /(\/media_[a-f0-9]{40,}\.[a-z0-9]+)[?#].*$/i;

const getChunkName = (_, i) => `${IndexFiles.MEDIA_INDEX_CHUNK_PREFIX}${String(i).padStart(3, '0')}.json`;

async function readIndexFile({ path, sourceOrigin, imsToken }) {
  const resp = await workerDaFetch(getSourceUrl({ sourceOrigin, path }), imsToken);
  if (isUnavailable(resp)) throw rateLimitedError(path);
  if (!resp.ok) return null;
  try {
    return await resp.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

// Adds the references that the saved index has for the given pages, as far as it's readable.
export async function keepIndexedReferences({
  index, pages, sitePath, org, repo, schemaVersion, sourceOrigin, imsToken,
}) {
  const readFile = (name) => readIndexFile({
    path: `${sitePath}/${IndexFiles.FOLDER}/${name}`, sourceOrigin, imsToken,
  });
  const meta = (await readFile(IndexFiles.MEDIA_INDEX_META))?.data?.[0];
  if (!meta || (meta.schemaVersion && meta.schemaVersion !== schemaVersion)) return;

  const assets = new Map();
  const getAsset = (entry) => {
    const url = canonicalizeMediaUrl(entry.url, org, repo).replace(MEDIA_SIZE_RE, '$1');
    if (!assets.has(url)) assets.set(url, { entry, docs: new Set() });
    return assets.get(url);
  };
  index.forEach((entry) => getAsset(entry).docs.add(normalizePath(entry.doc)));

  const names = meta.chunked
    ? Array.from({ length: meta.chunkCount }, getChunkName) : [IndexFiles.MEDIA_INDEX];
  for (const name of names) {
    // One file at a time, so that only the kept rows stay in memory
    // eslint-disable-next-line no-await-in-loop
    const rows = (await readFile(name))?.[SheetNames.MEDIA]?.data;
    if (Array.isArray(rows)) {
      rows.forEach((row) => {
        const doc = normalizePath(row?.doc);
        if (!pages.has(doc)) return;
        const { entry, docs } = getAsset(row);
        // A page can embed an image and also link to its file, which can be replaced later
        const reference = isLinkRow(row) ? `${row.hash}|${doc}` : doc;
        if (docs.has(reference)) return;
        docs.add(reference);
        const { originalPath, displayName, modifiedTimestamp } = entry;
        index.push({
          ...row, doc, originalPath, displayName, modifiedTimestamp,
        });
      });
    }
  }
}
