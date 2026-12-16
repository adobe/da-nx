/**
 * Index Build Orchestrator - Manages index builds via workers
 *
 * This module orchestrates the index building process:
 * - Manages build locks (prevent concurrent builds)
 * - Spawns and communicates with web workers
 * - Handles full vs incremental build decisions
 * - Manages worker lifecycle and error handling
 *
 * Emits events consumed by core/indexing-adapter.js
 */

import {
  checkIndexLock,
  isFreshIndexLock,
  getIndexLockOwnerId,
  createIndexLock,
  startIndexLockHeartbeat,
  removeIndexLock,
} from './locks.js';
import { checkReindexEligibility } from './index-status.js';
import { getAemSiteToken, clearCachedAemSiteToken } from './admin-api.js';
import { sortMediaData } from '../core/utils.js';
import { ErrorCodes, MediaLibraryError } from '../core/errors.js';
import {
  AEM_API_ORIGIN,
  IndexConfig,
  resolveDaOrigin,
  resolveDaEtcOrigin,
  resolveAemOrigin,
} from '../core/constants.js';
import { isPerfEnabled } from '../core/params.js';
import { isHlx6 } from '../core/source.js';

/**
 * Run index build in web worker
 *
 * @param {string} mode - 'full' or 'incremental'
 * @param {string} sitePath - Site path
 * @param {string} org - Organization
 * @param {string} repo - Repository
 * @param {string} ref - Branch reference
 * @param {Function} onProgress - Progress callback
 * @param {Function} onProgressiveData - Progressive data callback
 * @returns {Promise<Array>} Media data
 */
async function runWorkerBuild(
  mode,
  sitePath,
  org,
  repo,
  ref,
  onProgress,
  onProgressiveData,
) {
  // Get runtime context
  const imsToken = window.adobeIMS?.getAccessToken?.()?.token;
  if (!imsToken) {
    throw new Error('No IMS token available');
  }

  // Get fresh site token using the same logic as main branch (with caching and expiry)
  // This ensures worker gets a valid token that won't immediately expire
  let siteToken = null;
  try {
    const tokenResult = await getAemSiteToken({ org, site: repo, ref });
    siteToken = tokenResult?.siteToken || null;
  } catch {
    // If we can't get a fresh token, fall back to localStorage (legacy behavior)
    siteToken = window.localStorage?.getItem?.(`site-token-${org}-${repo}`) || null;
  }

  // Resolve origins on main thread (has access to localStorage) and pass resolved values
  // Worker doesn't have localStorage access, so resolve here instead of in worker
  const sourceOrigin = (await isHlx6(org, repo))
    ? AEM_API_ORIGIN
    : resolveDaOrigin(window.location);
  const daEtcOrigin = resolveDaEtcOrigin(window.location);
  const aemOrigin = resolveAemOrigin();
  const perfEnabled = isPerfEnabled();

  // Create worker using blob URL to avoid CORS issues with ?nx=local
  // When running with ?nx=local, files load from localhost but page is on da.live
  // Workers must be same-origin, so we create a blob URL
  const workerUrl = new URL('./worker/worker.js', import.meta.url).href;
  // Add cache-busting to ensure fresh worker code is loaded
  const cacheBustedUrl = `${workerUrl}?t=${Date.now()}`;
  const response = await fetch(cacheBustedUrl, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Failed to fetch worker code: ${response.status}`);
  }

  let workerCode = await response.text();

  // Replace ALL relative imports with absolute URLs so worker can fetch them
  // This converts: import './foo.js' → import 'http://localhost:6456/.../foo.js?t=...'
  const baseUrl = new URL('./worker/', import.meta.url).href;
  const cacheBuster = Date.now();
  workerCode = workerCode.replace(
    /from\s+['"](\.\.[^'"]*|\.\/[^'"]*)['"]/g,
    (match, path) => {
      const absoluteUrl = new URL(path, baseUrl).href;
      return `from '${absoluteUrl}?t=${cacheBuster}'`;
    },
  );

  // Create blob URL from transformed code
  const blob = new Blob([workerCode], { type: 'application/javascript' });
  const workerBlobUrl = URL.createObjectURL(blob);

  const worker = new Worker(workerBlobUrl, { type: 'module' });

  // Set up watchdog timer to prevent hung workers from blocking indefinitely
  let watchdogTimer = null;
  const watchdogTimeout = IndexConfig.BUILD_MAX_DURATION_MS;

  // Set up result promise
  const resultPromise = new Promise((resolve, reject) => {
    // Helper to reset watchdog on activity (progress/progressive messages)
    const resetWatchdog = () => {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        reject(new Error(`Worker build exceeded timeout of ${watchdogTimeout / 1000}s`));
      }, watchdogTimeout);
    };

    // Start initial watchdog timer
    resetWatchdog();

    // Handle token refresh requests (async, but doesn't interfere with message ordering)
    const handleTokenRefresh = async (requestId, tokenType = 'site') => {
      try {
        let freshToken = null;

        if (tokenType === 'ims') {
          // Refresh IMS token for admin.hlx.page APIs
          const { initIms } = await import('../core/ims-adapter.js');
          const imsDetails = await initIms();
          freshToken = imsDetails?.accessToken?.token || null;
        } else {
          // Refresh site token for .aem.page content fetches
          clearCachedAemSiteToken(org, repo, ref);
          const tokenResult = await getAemSiteToken({ org, site: repo, ref });
          freshToken = tokenResult?.siteToken || null;
        }

        worker.postMessage({ type: 'token-refresh-response', requestId, token: freshToken });
      } catch (err) {
        worker.postMessage({ type: 'token-refresh-response', requestId, token: null, error: err.message });
      }
    };

    worker.onmessage = (event) => {
      const {
        type, data, error, message, requestId, tokenType,
      } = event.data;

      if (type === 'progress') {
        resetWatchdog(); // Reset timeout on activity
        onProgress?.(data);
      } else if (type === 'progressive') {
        resetWatchdog(); // Reset timeout on activity
        onProgressiveData?.(data);
      } else if (type === 'log') {
        if (perfEnabled) {
          // eslint-disable-next-line no-console
          console.log('[IndexWorker]', message);
        }
      } else if (type === 'token-refresh') {
        // Handle async token refresh without blocking message handler
        handleTokenRefresh(requestId, tokenType);
      } else if (type === 'success') {
        clearTimeout(watchdogTimer);
        resolve(data);
      } else if (type === 'error') {
        clearTimeout(watchdogTimer);
        const err = error.code === ErrorCodes.RATE_LIMITED
          ? new MediaLibraryError(error.code, error.message)
          : new Error(error.message || 'Worker error');
        err.code = error.code;
        err.status = error.status;
        reject(err);
      }
    };

    worker.onerror = (event) => {
      clearTimeout(watchdogTimer);
      // eslint-disable-next-line no-console
      console.error('[runWorkerBuild] Worker error event:', {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        error: event.error,
      });
      const errorDetails = event.filename
        ? `${event.message} at ${event.filename}:${event.lineno}:${event.colno}`
        : event.message;
      reject(new Error(`Worker error: ${errorDetails}`));
    };
  });

  // Send build parameters to worker
  worker.postMessage({
    mode,
    sitePath,
    org,
    repo,
    ref,
    imsToken,
    siteToken,
    sourceOrigin,
    daEtcOrigin,
    aemOrigin,
    isPerfEnabled: perfEnabled,
    IndexConfig,
  });

  try {
    const result = await resultPromise;
    return result;
  } finally {
    // Clean up
    worker.terminate();
    URL.revokeObjectURL(workerBlobUrl);
  }
}

async function readLockNotHeldByOther(sitePath, ownerId) {
  const lock = await checkIndexLock(sitePath);
  const ownsLock = lock.ownerId && lock.ownerId === ownerId;
  if (isFreshIndexLock(lock) && !ownsLock) {
    const heartbeat = lock.lastUpdated
      || lock.timestamp
      || lock.startedAt
      || Date.now();
    const lockAge = Date.now() - heartbeat;
    throw new MediaLibraryError(
      ErrorCodes.LOCK_HELD_BY_OTHER,
      `Index build already in progress. Lock updated ${Math.round(lockAge / 1000 / 60)} minutes ago.`,
      { lockAge, ownerId: lock.ownerId },
    );
  }
  return { lock, ownsLock };
}

// eslint-disable-next-line max-len -- function signature
export default async function buildMediaIndex(
  sitePath,
  org,
  repo,
  ref,
  onProgress,
  onProgressiveData,
  options = {},
) {
  const { forceFull = false } = options;
  const startTime = Date.now();

  const ownerId = getIndexLockOwnerId();
  await readLockNotHeldByOther(sitePath, ownerId);
  const reindexCheck = await checkReindexEligibility(sitePath, org, repo);
  const {
    lock: existingLock,
    ownsLock: ownsExistingLock,
  } = await readLockNotHeldByOther(sitePath, ownerId);
  if (
    existingLock.exists
    && existingLock.locked
    && !isFreshIndexLock(existingLock)
    && !ownsExistingLock
  ) {
    await removeIndexLock(sitePath);
  }

  await createIndexLock(sitePath);
  const heartbeatLockData = {
    startedAt: ownsExistingLock
      ? (existingLock.startedAt || existingLock.timestamp || Date.now())
      : Date.now(),
    timestamp: ownsExistingLock
      ? (existingLock.timestamp || existingLock.startedAt || Date.now())
      : Date.now(),
    ownerId,
    mode: forceFull ? 'full' : 'incremental',
  };
  const stopHeartbeat = startIndexLockHeartbeat({ sitePath, lockData: heartbeatLockData });

  try {
    const useIncremental = !forceFull && reindexCheck.shouldReindex;

    // Run build in worker (full or incremental)
    const buildMode = useIncremental ? 'incremental' : 'full';
    const mediaData = await runWorkerBuild(
      buildMode,
      sitePath,
      org,
      repo,
      ref,
      onProgress,
      onProgressiveData,
    );

    await stopHeartbeat();
    let lockRemoveFailed = false;
    try {
      await removeIndexLock(sitePath);
    } catch (lockErr) {
      if (lockErr.code === ErrorCodes.LOCK_REMOVE_FAILED) {
        lockRemoveFailed = true;
      } else {
        throw lockErr;
      }
    }

    const endTime = Date.now();
    const duration = ((endTime - startTime) / 1000).toFixed(1);
    const sortedData = sortMediaData(mediaData);
    return {
      duration: `${duration}s`,
      hasChanges: true,
      mediaData: sortedData,
      lockRemoveFailed,
    };
  } catch (error) {
    await stopHeartbeat();
    try {
      await removeIndexLock(sitePath);
    } catch { /* swallow */ }
    throw error;
  }
}
