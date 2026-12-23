import { MediaType } from '../core/constants.js';
import { getDedupeKey } from '../core/urls.js';
import { isIndexedExternalMediaOperation } from '../core/media.js';
import { getFileName, getOriginalDisplayName, getOriginalPaths } from '../core/files.js';

const RASTER_IMAGE_RE = /\.(jpg|jpeg|png|gif|webp|avif|bmp)$/i;

export const isRasterImage = (path) => RASTER_IMAGE_RE.test(path || '');

export const isLinkRow = ({ operation, source }) => [operation, source].includes('auditlog-parsed');

export const isMediaBusUrl = (url) => getDedupeKey(url).startsWith('media_');

export function decodePath(path) {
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
 * True for a linked image path that no upload matches yet, e.g. when the page was previewed
 * before the image. The index keeps the row for later builds; the UI hides it.
 */
export const isPendingImageLink = (row) => isLinkRow(row) && row.type === MediaType.IMAGE
  && !!row.hash?.startsWith('/') && isRasterImage(row.hash) && !isMediaBusUrl(row.url);

/**
 * Points rows for linked file paths at the media_ URL the path currently redirects to, so the
 * link counts as a reference to the upload. The row keeps the path as its hash: a file that is
 * replaced gets a new media_ URL while pages still link to the same path.
 */
export function resolveUploadLinks({ index, org, repo }) {
  const uploads = getUploadsByPath(index);
  for (let i = index.length - 1; i >= 0; i -= 1) {
    const row = index[i];
    const isImage = isRasterImage(row.hash);
    if (isLinkRow(row) && row.hash?.startsWith('/') && (row.type === MediaType.VIDEO || isImage)) {
      const upload = uploads.get(row.hash);
      if (!row.doc && (upload || row.type !== MediaType.FRAGMENT)) {
        // Unused files are listed by their upload row
        index.splice(i, 1);
      } else if (upload) {
        const { url, originalPath, modifiedTimestamp } = upload;
        index[i] = {
          ...row,
          url,
          originalPath,
          displayName: getOriginalDisplayName({
            originalPath, displayName: getFileName(row.hash),
          }),
          modifiedTimestamp,
          timestamp: row.timestamp || upload.timestamp,
          user: row.user || upload.user,
          type: isImage ? MediaType.IMAGE : row.type,
        };
      } else if (isMediaBusUrl(row.url)) {
        index[i] = {
          ...row,
          url: `https://main--${repo}--${org}.aem.page${row.hash}`,
          originalPath: '',
          displayName: getFileName(row.hash),
        };
      }
    }
  }
}
