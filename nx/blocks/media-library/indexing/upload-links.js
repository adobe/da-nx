import { MediaType } from '../core/constants.js';
import { getDedupeKey } from '../core/urls.js';
import { isIndexedExternalMediaOperation } from '../core/media.js';
import { getFileName, getOriginalDisplayName, getOriginalPaths } from '../core/files.js';

const RASTER_IMAGE_RE = /\.(jpg|jpeg|png|gif|webp|avif|bmp)$/i;

export const isRasterImage = (path) => RASTER_IMAGE_RE.test(path || '');

const isLinkRow = ({ operation, source }) => [operation, source].includes('auditlog-parsed');

const isMediaBusUrl = (url) => getDedupeKey(url).startsWith('media_');

function decodePath(path) {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * Maps the file path of each uploaded image and video to its media_<hash> row.
 * Previewing such a file redirects its path to the media_ URL, so pages can link to either.
 */
export function getUploadsByPath(index) {
  const uploads = new Map();
  index.forEach((row) => {
    if (isLinkRow(row) || isIndexedExternalMediaOperation(row) || !isMediaBusUrl(row.url)) return;
    getOriginalPaths(row.originalPath).filter((path) => path.startsWith('/')).forEach((path) => {
      const key = decodePath(path);
      const previous = uploads.get(key);
      if (!previous || row.timestamp > previous.timestamp) uploads.set(key, row);
    });
  });
  return { get: (path) => uploads.get(decodePath(path)) };
}

/**
 * Points rows for linked file paths at the media_ URL the path currently redirects to, so the
 * link counts as a reference to the upload. The row keeps the path as its hash: a file that is
 * replaced gets a new media_ URL while pages still link to the same path.
 */
export function resolveUploadLinks({ index, org, repo }) {
  const uploads = getUploadsByPath(index);
  index.forEach((row, i) => {
    if (!isLinkRow(row) || !row.hash?.startsWith('/')) return;
    if (row.type !== MediaType.VIDEO && !isRasterImage(row.hash)) return;
    const upload = uploads.get(row.hash);
    if (upload) {
      const { url, originalPath, modifiedTimestamp } = upload;
      const displayName = getOriginalDisplayName({
        originalPath, displayName: getFileName(row.hash),
      });
      index[i] = {
        ...row,
        url,
        originalPath,
        displayName,
        modifiedTimestamp,
        timestamp: row.timestamp || upload.timestamp,
      };
    } else if (isMediaBusUrl(row.url)) {
      index[i] = {
        ...row,
        url: `https://main--${repo}--${org}.aem.page${row.hash}`,
        originalPath: '',
        displayName: getFileName(row.hash),
      };
    }
  });
}
