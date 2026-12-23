/**
 * Indexing coordinator - Event-based architecture
 *
 * This module orchestrates indexing operations and emits neutral events.
 * It does NOT manage UI state, show notifications, or localize messages.
 * The display layer consumes events and handles all UI concerns.
 */

import buildMediaIndex from './build.js';
import {
  loadMediaIfUpdated,
  loadMediaSheet,
} from '../ui/data.js';
import {
  checkIndexLock,
  isFreshIndexLock,
  getIndexLockOwnerId,
} from './locks.js';
import { getMediaLibraryHostMode } from '../core/utils.js';
import { MediaLibraryError, ErrorCodes, logMediaLibraryError } from '../core/errors.js';
import { isFullRebuildRequested, isPerfEnabled } from '../core/params.js';
import { IndexConfig } from '../core/constants.js';
import {
  IndexingErrorCode,
  createBuildStartedEvent,
  createBuildProgressEvent,
  createBuildDataEvent,
  createBuildCompleteEvent,
  createBuildErrorEvent,
  createLockDetectedEvent,
  createIndexMissingEvent,
  createIndexLoadedEvent,
} from './events.js';

let inwardPollingInterval = null;
let outwardPollingInterval = null;
let lockCheckInterval = null;
let currentServiceKey = null;
let currentVisit = null;
let eventEmitter = null;

/**
 * Generate service key from sitePath and mode
 */
function getServiceKey(sitePath, mode) {
  return `${sitePath}:${mode}`;
}

/**
 * Emit an indexing event to the display layer
 */
function emit(event) {
  if (eventEmitter) {
    eventEmitter(event);
  }
}

/**
 * Ties async work to what getScope() returns now. Once that changes, isCurrent() is false and
 * emit() does nothing.
 */
function bindTo(getScope) {
  const scope = getScope();
  const isCurrent = () => getScope() === scope;
  return {
    isCurrent,
    emit: (event) => {
      if (isCurrent()) emit(event);
    },
  };
}

// A build that is still running when the user comes back to its site reports to the new visit.
const bindToSite = () => bindTo(() => currentServiceKey);

// Startup and polling run again on each visit, so an earlier visit's must stop, also for the
// same site.
const bindToVisit = () => bindTo(() => currentVisit);

const runningBuilds = new Map(); // sitePath -> visit that shows its progress
const runningPolls = new Set();

// On a busy site one tick can wait minutes, also past a pause and resume of its interval.
function skipWhileRunning(poll, tick) {
  return async () => {
    if (runningPolls.has(poll)) return;
    runningPolls.add(poll);
    try {
      await tick();
    } finally {
      runningPolls.delete(poll);
    }
  };
}

/**
 * Start checking for published index changes (runs every 60s)
 */
export async function startCheckingIndexChanges(sitePath, org, repo) {
  if (inwardPollingInterval || !sitePath) return;

  if (isPerfEnabled()) {
    // eslint-disable-next-line no-console
    console.log(`[perf] Starting checkIndex polling (60s interval) for ${sitePath}`);
  }

  const visit = bindToVisit();
  inwardPollingInterval = setInterval(skipWhileRunning(`index:${sitePath}`, async () => {
    try {
      const key = `${sitePath.replace(/\//g, '-')}-media-lastupdated`;
      const hadPreviousTimestamp = !!localStorage.getItem(key);

      const result = await loadMediaIfUpdated(sitePath, org, repo);
      const { hasChanged, mediaData, indexMissing } = result;

      if (isPerfEnabled() && (hasChanged || indexMissing)) {
        let message;
        if (indexMissing) {
          message = 'detected missing index';
        } else if (!hadPreviousTimestamp) {
          message = `loaded ${mediaData?.length || 0} items`;
        } else {
          message = `detected changes (${mediaData?.length || 0} items)`;
        }
        // eslint-disable-next-line no-console
        console.log(`[perf] checkIndex poll ${message}`);
      }

      if (indexMissing) {
        visit.emit(createIndexMissingEvent(sitePath));
      }

      if (hasChanged) {
        visit.emit(createIndexLoadedEvent(mediaData || []));
      }
    } catch (error) {
      const persistentCodes = [
        ErrorCodes.INDEX_PARSE_ERROR,
        ErrorCodes.DA_READ_DENIED,
      ];
      const isPersistent = persistentCodes.includes(error?.code);

      logMediaLibraryError(ErrorCodes.POLLING_FAILED, { error: error?.message });
      if (error?.code === ErrorCodes.RATE_LIMITED) return;
      visit.emit(createBuildErrorEvent(
        IndexingErrorCode.BUILD_FAILED,
        error?.message || 'Polling failed',
        { context: 'polling' },
        isPersistent,
      ));
    }
  }), IndexConfig.INDEX_POLLING_INTERVAL_MS);
}

/**
 * Pause checking for index changes (during builds)
 */
export function pauseCheckingIndexChanges() {
  if (inwardPollingInterval) {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log('[perf] Pausing checkIndex polling (build starting)');
    }
    clearInterval(inwardPollingInterval);
    inwardPollingInterval = null;
  }
}

/**
 * Resume checking for index changes (after builds)
 */
export function resumeCheckingIndexChanges(sitePath, org, repo) {
  if (!inwardPollingInterval && currentServiceKey && sitePath) {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log('[perf] Resuming checkIndex polling (build complete)');
    }
    startCheckingIndexChanges(sitePath, org, repo);
  }
}

/**
 * Start checking for content changes and trigger incremental builds (runs every 120s)
 */
export async function startCheckingChanges(sitePath, org, repo, ref = 'main') {
  if (outwardPollingInterval || !sitePath) return;

  if (isPerfEnabled()) {
    // eslint-disable-next-line no-console
    console.log(`[perf] Starting checkChanges polling (120s interval) for ${sitePath}`);
  }

  outwardPollingInterval = setInterval(async () => {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log('[perf] checkChanges poll: triggering incremental build check');
    }
    try {
      const [siteOrg, siteRepo] = sitePath.split('/').slice(1, 3);
      // eslint-disable-next-line no-use-before-define
      await triggerBuild(sitePath, siteOrg, siteRepo, ref);
    } catch (error) {
      logMediaLibraryError(ErrorCodes.POLLING_FAILED, { error: error?.message, context: 'outward' });
    }
  }, IndexConfig.LOGS_POLLING_INTERVAL_MS);
}

/**
 * Pause checking for content changes (during manual builds)
 */
export function pauseCheckingChanges() {
  if (outwardPollingInterval) {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log('[perf] Pausing checkChanges polling (build starting)');
    }
    clearInterval(outwardPollingInterval);
    outwardPollingInterval = null;
  }
}

/**
 * Resume checking for content changes (after manual builds)
 */
export function resumeCheckingChanges(sitePath, org, repo, ref = 'main') {
  if (!outwardPollingInterval && currentServiceKey && sitePath) {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log('[perf] Resuming checkChanges polling (build complete)');
    }
    startCheckingChanges(sitePath, org, repo, ref);
  }
}

/**
 * Stop lock check polling
 */
function stopLockCheckPolling() {
  if (lockCheckInterval) {
    clearInterval(lockCheckInterval);
    lockCheckInterval = null;
  }
}

/**
 * Start polling to check if another browser's build lock is released
 */
function startLockCheckPolling(sitePath, org, repo, hasMediaData) {
  stopLockCheckPolling();

  const visit = bindToVisit();
  lockCheckInterval = setInterval(skipWhileRunning(`lock:${sitePath}`, async () => {
    try {
      const lock = await checkIndexLock(sitePath);
      if (!visit.isCurrent()) return;

      if (!isFreshIndexLock(lock)) {
        stopLockCheckPolling();

        if (!hasMediaData) {
          const { data, indexMissing } = await loadMediaSheet(sitePath);

          if (indexMissing) {
            visit.emit(createIndexMissingEvent(sitePath));
            return;
          }
          visit.emit(createIndexLoadedEvent(data || []));
          return;
        }

        const {
          hasChanged,
          mediaData,
          indexMissing,
        } = await loadMediaIfUpdated(sitePath, org, repo);
        if (hasChanged) {
          visit.emit(createIndexLoadedEvent(mediaData || []));
        } else if (indexMissing) {
          visit.emit(createIndexMissingEvent(sitePath));
        }
      }
    } catch {
      // Intentionally swallow errors during lock polling
    }
  }), IndexConfig.LOCK_CHECK_INTERVAL_MS);
}

/**
 * Trigger a build (full or incremental)
 */
export async function triggerBuild(sitePath, org, repo, ref = 'main') {
  if (!sitePath || !(org && repo)) {
    return;
  }

  const service = bindToSite();
  const forceFull = isFullRebuildRequested();
  const buildMode = forceFull ? 'full' : 'incremental';

  // Two builds of a site in one tab own the same lock, so the lock can't keep them apart.
  if (runningBuilds.has(sitePath)) {
    if (runningBuilds.get(sitePath) !== currentVisit) {
      runningBuilds.set(sitePath, currentVisit);
      service.emit(createBuildStartedEvent(buildMode, forceFull));
    }
    return;
  }

  pauseCheckingIndexChanges();
  pauseCheckingChanges();
  service.emit(createBuildStartedEvent(buildMode, forceFull));

  runningBuilds.set(sitePath, currentVisit);
  try {
    // Progress callback - emit neutral progress events
    const onProgress = (progressInfo) => {
      service.emit(createBuildProgressEvent(
        progressInfo.stage,
        progressInfo.message || '',
      ));
    };

    // Progressive data callback - emit raw batches for display to handle
    const onProgressiveData = (mediaData) => {
      if (mediaData && Array.isArray(mediaData) && mediaData.length > 0) {
        service.emit(createBuildDataEvent(mediaData));
      }
    };

    const result = await buildMediaIndex(
      sitePath,
      org,
      repo,
      ref,
      onProgress,
      onProgressiveData,
      { forceFull },
    );

    const duration = parseFloat(result.duration) * 1000; // Convert "7.4s" to ms

    service.emit(createBuildCompleteEvent(
      result.mediaData || [],
      duration,
      result.hasChanges,
      result.lockRemoveFailed,
    ));
  } catch (error) {
    if (!service.isCurrent()) return;
    if (error?.code === ErrorCodes.LOCK_HELD_BY_OTHER) {
      // Another browser is building - start lock polling
      service.emit(createLockDetectedEvent(
        error.details?.ownerId || 'unknown',
        Date.now(),
        true,
      ));
      startLockCheckPolling(sitePath, org, repo, false);
    } else {
      const isMediaLibError = error instanceof MediaLibraryError;
      const persistentCodes = [
        ErrorCodes.DA_READ_DENIED,
        ErrorCodes.DA_WRITE_DENIED,
        ErrorCodes.DA_SAVE_FAILED,
        ErrorCodes.PARTIAL_SAVE,
        ErrorCodes.INDEX_PARSE_ERROR,
        ErrorCodes.LOCK_CREATE_FAILED,
        ErrorCodes.LOCK_REMOVE_FAILED,
      ];
      const isPersistent = isMediaLibError && persistentCodes.includes(error.code);

      // eslint-disable-next-line no-console
      console.error('[MediaIndexer] Build error caught:', error);

      if (!isMediaLibError) {
        logMediaLibraryError(ErrorCodes.BUILD_FAILED, { error: error?.message });
      }

      const errorCode = isMediaLibError ? error.code : IndexingErrorCode.BUILD_FAILED;
      service.emit(createBuildErrorEvent(
        errorCode,
        error.message || 'Build failed',
        { ...error.context },
        isPersistent,
      ));
    }
  } finally {
    runningBuilds.delete(sitePath);
    if (service.isCurrent()) {
      resumeCheckingIndexChanges(sitePath, org, repo);
      resumeCheckingChanges(sitePath, org, repo, ref);
    }
  }
}

/**
 * Initialize the indexing service
 *
 * @param {string} sitePath - Site path (e.g., '/org/repo')
 * @param {Object} options - Configuration options
 * @param {Function} options.onEvent - Event handler callback
 * @param {string} options.mode - 'app' or 'plugin'
 * @param {boolean} options.hasMediaData - Whether display already has data
 */
export async function initService(sitePath, options = {}) {
  const {
    onEvent,
    mode = getMediaLibraryHostMode(),
    hasMediaData = false,
  } = options;

  const serviceKey = getServiceKey(sitePath, mode);

  if (currentServiceKey === serviceKey) {
    eventEmitter = onEvent;
    return;
  }

  if (currentServiceKey) {
    // eslint-disable-next-line no-use-before-define
    disposeService();
  }

  currentServiceKey = serviceKey;
  currentVisit = {};
  eventEmitter = onEvent;

  if (!sitePath) return;

  const visit = bindToVisit();
  const [org, repo] = sitePath.split('/').slice(1, 3);

  // Plugin mode: Load data once, no polling
  if (mode === 'plugin') {
    if (isPerfEnabled()) {
      // eslint-disable-next-line no-console
      console.log(`[perf] Initializing indexing service in PLUGIN mode (no polling) for ${sitePath}`);
    }
    return;
  }

  if (isPerfEnabled()) {
    // eslint-disable-next-line no-console
    console.log(`[perf] Initializing indexing service in APP mode (checkIndex 60s + checkChanges 120s polling) for ${sitePath}`);
  }

  // App mode: Start both inward and outward polling + check lock state
  startCheckingIndexChanges(sitePath, org, repo);
  startCheckingChanges(sitePath, org, repo);

  try {
    const lock = await checkIndexLock(sitePath);
    if (!visit.isCurrent()) return;
    const ownerId = getIndexLockOwnerId();
    const ownsLock = lock.ownerId && lock.ownerId === ownerId;
    const freshLock = isFreshIndexLock(lock);

    if (freshLock && !ownsLock) {
      // Another browser is building
      visit.emit(createLockDetectedEvent(lock.ownerId, lock.timestamp, true));
      startLockCheckPolling(sitePath, org, repo, hasMediaData);
      return;
    }

    // Check if index is already known to be missing (from loadMediaData)
    // This handles the case where loadMediaData ran before initService
    if (!hasMediaData && !freshLock) {
      const { indexMissing } = await loadMediaSheet(sitePath);
      if (indexMissing) {
        visit.emit(createIndexMissingEvent(sitePath));
        return; // App layer will handle auto-trigger via index-missing event
      }
    }

    // Trigger initial incremental build on app open/refresh to ensure fresh data
    // This runs immediately instead of waiting for the 120s polling interval
    if (!freshLock) {
      if (isPerfEnabled()) {
        // eslint-disable-next-line no-console
        console.log('[perf] App mode: triggering initial incremental build on startup');
      }
      // Use setTimeout to avoid blocking initialization
      setTimeout(() => {
        if (visit.isCurrent()) triggerBuild(sitePath, org, repo);
      }, 100);
    }
  } catch (error) {
    // If check fails, continue with polling - don't block initialization
    // eslint-disable-next-line no-console
    console.error('[MediaIndexer] Error checking build status:', error);
  }
}

/**
 * Dispose the service (cleanup)
 */
export function disposeService() {
  pauseCheckingIndexChanges();
  pauseCheckingChanges();
  stopLockCheckPolling();
  currentServiceKey = null;
  currentVisit = null;
  eventEmitter = null;
}
