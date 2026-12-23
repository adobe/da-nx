import {
  normalizeOriginalPath,
  getDedupeKey,
  computeCanonicalModifiedTimestamp,
  createMedialogEntry,
  detectMediaType,
  computeCanonicalMetadata,
} from './parse.js';
import { normalizePath } from './parse-utils.js';
import { isLinkRow, isMediaBusUrl } from './upload-links.js';
import { canonicalizeMediaUrl } from '../core/urls.js';
import { isIndexedExternalMediaOperation } from '../core/media.js';
import { AEM_API_ORIGIN } from '../core/constants.js';
import {
  getOriginalPaths,
  mergeOriginalPaths,
  getOriginalDisplayName,
  getFileName,
} from '../core/files.js';

export function mergeSourceAliases({ index, medialogEntries, org, repo }) {
  const assets = new Map();
  const owners = new Map();
  index.forEach((entry) => {
    const key = getDedupeKey(entry.url);
    if (!assets.has(key)) assets.set(key, { entries: [], originalPath: '' });
    const asset = assets.get(key);
    asset.entries.push(entry);
    asset.originalPath = mergeOriginalPaths(asset.originalPath, entry.originalPath);
  });
  medialogEntries.forEach((media) => {
    if (!media.path || media.operation === 'unlink') return;
    const key = getDedupeKey(canonicalizeMediaUrl(media.path, org, repo));
    const originalPath = normalizeOriginalPath(media.originalPath || media.originalFilename);
    const asset = assets.get(key);
    if (asset) asset.originalPath = mergeOriginalPaths(asset.originalPath, originalPath);
    getOriginalPaths(originalPath).forEach((path) => {
      const previous = owners.get(path);
      if (!previous || media.timestamp > previous.timestamp) {
        owners.set(path, { key, timestamp: media.timestamp });
      }
    });
  });
  assets.forEach((asset, key) => {
    const paths = getOriginalPaths(asset.originalPath).filter(
      (path) => !owners.has(path) || owners.get(path).key === key,
    );
    const originalPath = mergeOriginalPaths(...paths);
    asset.entries.forEach((entry) => {
      const displayName = entry.originalPath && !originalPath
        ? getFileName(entry.url)
        : entry.displayName;
      entry.originalPath = originalPath;
      entry.displayName = getOriginalDisplayName({ originalPath, displayName });
    });
  });
}

/**
 * Copies canonical display/timestamp metadata from source to target.
 */
function copyCanonicalMetadataFields(target, source) {
  if (!source) return;
  target.displayName = source.displayName;
  target.modifiedTimestamp = source.modifiedTimestamp;
}

/**
 * Builds a map of canonical modified timestamps from medialog entries.
 * Groups entries by hash and computes the canonical timestamp for each asset.
 */
export function buildCanonicalTimestampMap(medialogEntries) {
  const entriesByHash = new Map();
  medialogEntries.forEach((entry) => {
    const hash = entry.mediaHash;
    if (!hash) return;
    if (!entriesByHash.has(hash)) {
      entriesByHash.set(hash, []);
    }
    entriesByHash.get(hash).push(entry);
  });

  const canonicalTimestamps = new Map();
  entriesByHash.forEach((entries, hash) => {
    const timestamp = computeCanonicalModifiedTimestamp(entries);
    canonicalTimestamps.set(hash, timestamp);
  });

  return canonicalTimestamps;
}

// Helix 6 logs editor uploads with neither a name nor a page
const isStandaloneUpload = (media, sourceOrigin) => !media.resourcePath
  && (media.originalFilename
    || (sourceOrigin === AEM_API_ORIGIN && media.operation === 'ingest' && media.mediaHash));

/**
 * Groups medialog entries by page path and separates standalone uploads.
 * Returns a map of page paths to their media entries, and a buffer of standalone uploads.
 */
export function buildPageMediaFromMedialog(
  medialogEntries,
  org,
  repo,
  existingIndex = new Map(),
  canonicalTimestamps = new Map(),
  { sourceOrigin } = {},
) {
  const pageMediaMap = new Map();
  const standaloneBuffer = [];

  medialogEntries.forEach((media) => {
    if (isStandaloneUpload(media, sourceOrigin)) {
      standaloneBuffer.push(media);
      return;
    }
    if (!media.resourcePath) {
      return;
    }

    const normPath = normalizePath(media.resourcePath);

    let mediaFilePath;
    try {
      const url = new URL(media.path);
      mediaFilePath = normalizePath(url.pathname);
    } catch {
      mediaFilePath = normalizePath(media.path);
    }

    if (mediaFilePath === normPath) {
      standaloneBuffer.push(media);
      return;
    }

    const dedupeKey = getDedupeKey(canonicalizeMediaUrl(media.path, org, repo));
    const existingMetadata = existingIndex.get(dedupeKey);
    const hash = media.mediaHash || dedupeKey;
    const canonicalModifiedTimestamp = canonicalTimestamps.get(hash);

    const entry = createMedialogEntry(media, {
      doc: normPath,
      existingMeta: existingMetadata,
      org,
      repo,
      canonicalModifiedTimestamp,
    });

    const existing = pageMediaMap.get(normPath);
    if (!existing) {
      pageMediaMap.set(normPath, { timestamp: media.timestamp, entries: [entry] });
    } else {
      existing.entries.push(entry);
      // Update to latest timestamp for the page
      if (media.timestamp > existing.timestamp) {
        existing.timestamp = media.timestamp;
      }
    }
  });

  return { pageMediaMap, standaloneBuffer };
}

/**
 * Merges medialog chunk into a media map for progressive display.
 * Flattens the aggregated map into individual index entries.
 */
export function mergeMedialogChunkIntoMap(
  entries,
  mediaMap,
  org,
  repo,
  contentPath = '',
  existingByDedupeKey = null,
) {
  let pathPrefix = null;
  if (contentPath && String(contentPath).trim()) {
    pathPrefix = contentPath.endsWith('/') ? contentPath : `${contentPath}/`;
  }
  const isUnderPath = (path) => (
    !pathPrefix || !path || path === contentPath || path.startsWith(pathPrefix)
  );

  entries.forEach((media) => {
    if (!media?.path) return;
    if (media.resourcePath && !isUnderPath(normalizePath(media.resourcePath))) return;

    const key = getDedupeKey(media.path);
    const doc = media.resourcePath ? normalizePath(media.resourcePath) : '';

    // Initialize entry if it doesn't exist
    if (!mediaMap.has(key)) {
      mediaMap.set(key, {
        hash: media.mediaHash || key,
        url: canonicalizeMediaUrl(media.path, org, repo),
        originalPath: normalizeOriginalPath(media.originalFilename),
        timestamp: media.timestamp ?? 0,
        user: media.user ?? '',
        operation: media.operation ?? '',
        type: detectMediaType(media),
        uniqueSources: new Set(),
        lastMedialog: media,
      });
    }

    const existing = mediaMap.get(key);

    // Collect all unique page references
    if (doc) {
      existing.uniqueSources.add(doc);
    }

    // Update timestamp, user, operation if this entry is newer
    if (media.timestamp > existing.timestamp) {
      existing.timestamp = media.timestamp;
      existing.user = media.user ?? existing.user;
      existing.operation = media.operation ?? existing.operation;
    }
    existing.originalPath = mergeOriginalPaths(
      existing.originalPath,
      normalizeOriginalPath(media.originalPath || media.originalFilename),
    );
    existing.lastMedialog = media;
  });

  // Canonical metadata on aggregates (progressive UI reads mediaMap values;
  // flatten reuses the same fields)
  mediaMap.forEach((media) => {
    const existingMeta = existingByDedupeKey?.get(getDedupeKey(media.url)) || null;
    const ml = media.lastMedialog || {
      path: media.url,
      timestamp: media.timestamp,
      operation: media.operation,
      user: media.user,
    };
    const canonical = computeCanonicalMetadata(ml, existingMeta);
    media.originalPath = mergeOriginalPaths(media.originalPath, existingMeta?.originalPath);
    media.displayName = getOriginalDisplayName({
      originalPath: media.originalPath,
      displayName: media.displayName || canonical.displayName,
    });
    media.modifiedTimestamp = canonical.modifiedTimestamp;
  });

  // Flatten: expand each media with uniqueSources into multiple rows (one per page)
  const flattened = [];
  mediaMap.forEach((media) => {
    if (media.uniqueSources.size > 0) {
      media.uniqueSources.forEach((doc) => {
        const row = {
          hash: media.hash,
          url: media.url,
          originalPath: media.originalPath || '',
          timestamp: media.timestamp,
          user: media.user,
          operation: media.operation,
          type: media.type,
          doc,
        };
        copyCanonicalMetadataFields(row, media);
        flattened.push(row);
      });
    } else {
      const row = {
        hash: media.hash,
        url: media.url,
        originalPath: media.originalPath || '',
        timestamp: media.timestamp,
        user: media.user,
        operation: media.operation,
        type: media.type,
        doc: '',
      };
      copyCanonicalMetadataFields(row, media);
      flattened.push(row);
    }
  });

  return flattened;
}

/**
 * Converts page media map to entry map for index building.
 * Returns entry map keyed by "dedupeKey|doc" and set of referenced hashes.
 */
export function pageMediaToEntryMap(pageMediaMap) {
  const entryMap = new Map();
  const referencedHashes = new Set();

  pageMediaMap.forEach(({ entries }, doc) => {
    entries.forEach((e) => {
      // Use dedupe key from URL, not mediaHash, to avoid collisions
      const mediaKey = getDedupeKey(e.url);
      const key = `${mediaKey}|${doc}`;
      const existing = entryMap.get(key);
      const originalPath = mergeOriginalPaths(existing?.originalPath, e.originalPath);
      if (!existing || e.timestamp > existing.timestamp) {
        entryMap.set(key, {
          hash: e.hash,
          url: e.url,
          originalPath,
          timestamp: e.timestamp,
          user: e.user,
          operation: e.operation,
          type: e.type,
          doc,
          displayName: getOriginalDisplayName({
            originalPath,
            displayName: existing?.displayName || e.displayName,
          }),
          modifiedTimestamp: e.modifiedTimestamp,
        });
        referencedHashes.add(e.hash);
      } else {
        existing.originalPath = originalPath;
        existing.displayName = getOriginalDisplayName(existing);
      }
    });
  });

  return { entryMap, referencedHashes };
}

/**
 * Removes page-media entry from index, orphaning to unused if no other references exist.
 * Returns 1 if an entry was removed, 0 otherwise.
 */
export function removeOrOrphanMedia(idx, entry, path) {
  const i = idx.findIndex((e) => e.hash === entry.hash && e.doc === path);
  if (i === -1) return 0;
  const { hash } = entry;
  idx.splice(i, 1);
  const stillHasEntry = idx.some((e) => e.hash === hash);
  const alreadyOrphan = idx.some((e) => e.hash === hash && !e.doc);
  if (!stillHasEntry && !alreadyOrphan) {
    const orphan = {
      hash,
      url: entry.url,
      originalPath: entry.originalPath || '',
      timestamp: entry.timestamp,
      user: entry.user,
      operation: entry.operation,
      type: entry.type,
      doc: '',
    };
    copyCanonicalMetadataFields(orphan, entry);
    idx.push(orphan);
  }
  return 1;
}

/**
 * Merges page-based medialog into index for incremental builds.
 * Adds entries per page; reference removals require verified page content.
 */
export function processPageMediaUpdates(
  updatedIndex,
  pagesByPath,
  medialogEntries,
  usageMap,
  onLog,
  org,
  repo,
  existingIndex = new Map(),
  canonicalTimestamps = new Map(),
) {
  const { pageMediaMap } = buildPageMediaFromMedialog(
    medialogEntries,
    org,
    repo,
    existingIndex,
    canonicalTimestamps,
  );
  const allPages = new Set([...pagesByPath.keys(), ...pageMediaMap.keys()]);
  let added = 0;

  allPages.forEach((normalizedPath) => {
    const oldHashes = usageMap.get(normalizedPath) || new Set();
    const pageData = pageMediaMap.get(normalizedPath);
    const newEntries = pageData ? pageData.entries : [];

    // Filter oldHashes to only include medialog-sourced entries for accurate comparison
    // External media (extlinks-parsed, markdown-parsed) should not be compared against medialog
    // because they're never in medialog - they come from markdown parsing
    const oldMedialogHashes = new Set();
    oldHashes.forEach((hash) => {
      const entry = updatedIndex.find((e) => e.hash === hash && e.doc === normalizedPath);
      if (entry) {
        const op = entry.operation || entry.source;
        const isFromMedialog = op !== 'extlinks-parsed' && op !== 'markdown-parsed' && op !== 'auditlog-parsed';
        if (isFromMedialog) {
          oldMedialogHashes.add(hash);
        }
      }
    });

    onLog(`--- Page: ${normalizedPath} ---`);
    onLog(`  Old (bypage): ${oldMedialogHashes.size}, New (page-based): ${newEntries.length}`);

    const newHashes = new Set(newEntries.map((e) => e.hash));
    const toAdd = [...newHashes].filter((h) => !oldMedialogHashes.has(h));

    if (toAdd.length) {
      onLog(`  Diff: add ${toAdd.length}`);
    }

    toAdd.forEach((hash) => {
      const entry = newEntries.find((e) => e.hash === hash);
      if (entry) {
        const row = {
          hash: entry.hash,
          url: entry.url,
          originalPath: entry.originalPath || '',
          timestamp: entry.timestamp,
          user: entry.user,
          operation: entry.operation,
          type: entry.type,
          doc: normalizedPath,
        };
        copyCanonicalMetadataFields(row, entry);
        updatedIndex.push(row);
        added += 1;
      }
    });

    newEntries.forEach((e) => {
      const idx = updatedIndex.findIndex((x) => x.hash === e.hash && x.doc === normalizedPath);
      if (idx !== -1) {
        updatedIndex[idx].timestamp = e.timestamp;
        updatedIndex[idx].displayName = e.displayName ?? updatedIndex[idx].displayName;
      }
    });
  });

  return { added, removed: 0 };
}

function toPageImageEntry({
  key, path, doc, event = {}, org, repo,
}) {
  return createMedialogEntry({
    path,
    mediaHash: key.slice('media_'.length, key.lastIndexOf('.')),
    operation: 'reuse',
    timestamp: event.timestamp,
    user: event.user,
  }, { doc, org, repo });
}

function getLatestPageEvents(pageEvents) {
  const latest = new Map();
  pageEvents.forEach((event) => {
    const doc = normalizePath(event.path);
    const previous = latest.get(doc);
    if (!previous || event.timestamp > previous.timestamp) latest.set(doc, event);
  });
  return latest;
}

export function reconcileMediaReferences({
  index, usageMap, pageEvents = [], sourceOrigin, org, repo,
}) {
  const assets = new Map();
  index.forEach((entry) => {
    if (entry.type !== 'image' || isIndexedExternalMediaOperation(entry)
      || entry.operation === 'auditlog-parsed' || entry.source === 'auditlog-parsed') return;
    const key = getDedupeKey(entry.url);
    if (!key.startsWith('media_')) return;
    if (!assets.has(key)) assets.set(key, { entries: [], pages: new Set() });
    assets.get(key).entries.push(entry);
  });

  const isHlx6 = sourceOrigin === AEM_API_ORIGIN;
  usageMap.images?.forEach((pages, path) => {
    const key = getDedupeKey(path).replace(/^\/(?=media_)/, '');
    const sitePages = usageMap.siteMedia?.get(path) ?? [];
    if (isHlx6 && sitePages.length && !/\.svg$/i.test(path) && !assets.has(key)) {
      assets.set(key, { entries: [], pages: new Set(), path });
    }
    const asset = assets.get(key);
    if (!asset) return;
    (isHlx6 ? sitePages : pages).forEach((page) => {
      const doc = normalizePath(page);
      if (usageMap.successfulPages.has(doc)) asset.pages.add(doc);
    });
  });

  let added = 0;
  let removed = 0;
  const latestEvents = getLatestPageEvents(pageEvents);
  assets.forEach(({ entries, pages, path }, key) => {
    const retainedDocs = new Set();
    entries.forEach((entry) => {
      if (!entry.doc) return;
      const doc = normalizePath(entry.doc);
      if (usageMap.successfulPages.has(doc) && !pages.has(doc)) {
        removed += removeOrOrphanMedia(index, entry, entry.doc);
      } else {
        retainedDocs.add(doc);
      }
    });
    pages.forEach((doc) => {
      if (!retainedDocs.has(doc)) {
        index.push(entries[0]
          ? { ...entries[0], doc }
          : toPageImageEntry({
            key, path, doc, event: latestEvents.get(doc), org, repo,
          }));
        retainedDocs.add(doc);
        added += 1;
      }
    });
  });
  return { added, removed };
}

export function removeWithdrawnNamedMedia({ index, files }) {
  const latest = new Map();
  files.forEach((event) => {
    if (event.status != null && (event.status < 200 || event.status >= 300)) return;
    const previous = latest.get(event.path);
    if (!previous || event.timestamp > previous.timestamp) latest.set(event.path, event);
  });
  let removed = 0;
  for (let i = index.length - 1; i >= 0; i -= 1) {
    const row = index[i];
    const path = isLinkRow(row) && row.hash?.startsWith('/') && isMediaBusUrl(row.url)
      ? row.hash : getDedupeKey(row.url);
    if (path.startsWith('/') && !path.startsWith('/media_')
      && latest.get(path)?.method === 'DELETE') {
      index.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Processes standalone uploads (media not linked to any page) from medialog.
 * Adds unused rows for uploads that aren't already referenced.
 */
export function processStandaloneUploads(
  updatedIndex,
  medialogEntries,
  referencedHashes,
  org,
  repo,
  { sourceOrigin } = {},
) {
  let added = 0;
  const standaloneUploads = medialogEntries.filter((m) => isStandaloneUpload(m, sourceOrigin)
    && !referencedHashes.has(m.mediaHash));

  if (standaloneUploads.length) {
    const rowsByKey = new Map();
    const unusedHashes = new Set();
    const track = (row) => {
      if (row.url) {
        const key = getDedupeKey(row.url);
        if (!rowsByKey.has(key)) rowsByKey.set(key, row);
      }
      if (!row.doc) unusedHashes.add(row.hash);
    };
    updatedIndex.forEach(track);

    standaloneUploads.forEach((media) => {
      if (unusedHashes.has(media.mediaHash)) return;
      const url = canonicalizeMediaUrl(media.path, org, repo);
      const existing = rowsByKey.get(getDedupeKey(url)) || null;
      const canonical = computeCanonicalMetadata(media, existing);
      const row = {
        hash: media.mediaHash,
        url,
        originalPath: normalizeOriginalPath(media.originalFilename),
        timestamp: media.timestamp,
        user: media.user,
        operation: media.operation,
        type: detectMediaType(media),
        doc: '',
      };
      copyCanonicalMetadataFields(row, canonical);
      updatedIndex.push(row);
      track(row);
      added += 1;
    });
  }

  mergeSourceAliases({ index: updatedIndex, medialogEntries, org, repo });
  return added;
}
