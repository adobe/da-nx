import { html, LitElement } from 'da-lit';
import { loadStyle, setPageTitle } from '../../../nx2/utils/utils.js';
import { loadMediaSheet, buildMediaIndexStructures, getUsageIndexKey } from './ui/data.js';
import { copyMediaToClipboard, exportToCsv } from './core/export.js';
import {
  validateSitePath, getBasePath, resolveAbsolutePath, normalizeSitePath, parseSitePathFromHash,
  parseRouteState, buildUrlWithState, getMediaLibraryAppHref,
} from './core/paths.js';
import { saveRecentSite, getLocalStorageItem, setLocalStorageItem } from './core/storage.js';
import { Storage } from './core/constants.js';
import {
  getCanonicalMediaTimestamp,
  getMediaLibraryHostMode,
  isMediaLibraryPluginMode,
  sortMediaData,
  deduplicateMediaByHash,
  getSitePreviewImageUrl,
  createPreviewVerifier,
} from './core/utils.js';
import {
  getDedupeKey, setMediaHashRuntimeHosts, clearMediaHashRuntimeHost, canonicalizeMediaUrl,
} from './core/urls.js';
import {
  isIndexedExternalMediaEntry,
  isIndexedExternalMediaOperation,
  isUiExcludedMediaItem,
} from './core/media.js';
import {
  processMediaData,
  parseColonSyntax,
  getFilterLabel,
  computeResultSummary,
  filterMedia,
  enrichMediaItemsWithUsage,
  initializeProcessedData,
} from './ui/filters.js';
import { loadPinnedFolders, savePinnedFolders } from './ui/pin.js';
import { sortMediaResults } from './ui/sort.js';
import {
  getAppState, updateAppState, onStateChange, showNotification, dismissNotification,
} from './core/state.js';
import { getMessage } from './core/messages.js';
import { isSignInRedirectPending } from './core/ims-adapter.js';
import { initService, disposeService, triggerBuild } from './indexing/coordinator.js';
import { handleIndexingEvent } from './core/indexing-adapter.js';
import { isPendingImageLink } from './indexing/upload-links.js';
import './ui/views/topbar/topbar.js';
import './ui/views/sidebar/sidebar.js';
import './ui/views/grid/grid.js';
import './ui/views/mediainfo/mediainfo.js';
import './ui/views/onboard/onboard.js';

const EL_NAME = 'nx-media-library';
const nx = `${new URL(import.meta.url).origin}/nx`;
const nx2 = `${new URL(import.meta.url).origin}/nx2`;
const sl = await loadStyle(`${nx2}/styles/styles.css`);
const slComponents = await loadStyle(`${nx2}/public/sl/components.css`);
const topbarStyles = await loadStyle(`${nx}/blocks/media-library/ui/views/topbar/topbar.css`);
const style = await loadStyle(import.meta.url);
const shellStyles = await loadStyle(new URL('./media-library-shell.css', import.meta.url).href);

let shellStylesInstalled = false;

function installMediaLibraryShellStyles() {
  if (shellStylesInstalled || typeof document === 'undefined' || !document.adoptedStyleSheets) {
    return;
  }
  shellStylesInstalled = true;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, shellStyles];
}

const VALID_FILTERS = new Set([
  'all', 'images', 'videos', 'documents', 'fragments',
  'icons', 'links', 'noReferences', 'multipleFileNames',
]);
const DEFAULT_FILTER = 'images';

const MEDIA_LIBRARY_STATE_KEYS = [
  'searchQuery',
  'selectedFilterType',
  'selectedFolder',
  'selectedDocument',
  'selectedMediaKey',
  'selectedMediaTab',
  'mediaData',
  'processedData',
  'progressiveMediaData',
  'progressiveTotalCount',
  'progressiveCountCapped',
  'isIndexing',
  'isBackgroundRefreshInProgress',
  'isValidating',
  'isLoadingData',
  'isProgressiveLoading',
  'sitePathValid',
  'validationError',
  'validationSuggestion',
  'indexLockedByOther',
  'indexMissing',
  'siteBusy',
  'persistentError',
  'notification',
  'usageIndex',
];
const MEDIA_LIBRARY_CACHE_KEYS = [
  'searchQuery',
  'selectedFilterType',
  'selectedFolder',
  'selectedDocument',
  'selectedMediaKey',
  'selectedMediaTab',
  'mediaData',
  'processedData',
  'progressiveMediaData',
  'progressiveTotalCount',
  'progressiveCountCapped',
  'isIndexing',
];

class NxMediaLibrary extends LitElement {
  static properties = {
    sitePath: { state: true },
    siteAuthInfo: { state: true },
    _previewChecking: { state: true },
    _appState: { state: true },
    _viewMode: { state: true },
    _listView: { state: true },
    _viewLoading: { state: true },
    _viewLoadFailed: { state: true },
    _sort: { state: true },
  };

  constructor() {
    super();
    this._appState = getAppState();
    this._filteredDataCache = null;
    this._displayDataCache = null;
    this._resultSummaryCache = null;
    this._unsubscribe = null;
    this._urlSyncDebounce = null;
    this._isApplyingUrlState = false;
    this._urlStateUnsubscribe = null;
    this._modalResolveUnsubscribe = null;
    this._hasHydrated = false;
    this._viewMode = getLocalStorageItem(Storage.MEDIA_VIEW) === 'list' ? 'list' : 'grid';
    this._sort = { key: 'updated', direction: 'desc' };
  }

  connectedCallback() {
    super.connectedCallback();
    installMediaLibraryShellStyles();
    this.shadowRoot.adoptedStyleSheets = [sl, slComponents, topbarStyles, style];
    if (this._viewMode === 'list') this.loadListView();

    this._unsubscribe = onStateChange(MEDIA_LIBRARY_STATE_KEYS, (state) => {
      if (state.progressiveMediaData?.length) {
        this.checkPreviewAccess(state.progressiveMediaData);
      }
      this._appState = state;
    });

    this._urlStateUnsubscribe = onStateChange([
      'searchQuery', 'selectedFilterType', 'selectedFolder',
      'selectedDocument', 'selectedMediaKey', 'selectedMediaTab',
    ], () => this._syncStateToUrl());

    this._modalResolveUnsubscribe = onStateChange(['mediaData', 'progressiveMediaData'], () => {
      const state = getAppState();
      if (state.selectedMediaKey) {
        this._attemptModalResolution({ referencesLoading: state.isLoadingData });
      }
    });

    document.querySelector('.nx-app')?.classList.add('has-media-library');
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._messageTimeout) {
      clearTimeout(this._messageTimeout);
    }

    if (this._unsubscribe) {
      this._unsubscribe();
    }
    if (this._urlStateUnsubscribe) {
      this._urlStateUnsubscribe();
    }
    if (this._modalResolveUnsubscribe) {
      this._modalResolveUnsubscribe();
    }
    if (this._urlSyncDebounce) {
      clearTimeout(this._urlSyncDebounce);
    }
    disposeService();

    document.querySelector('.nx-app')?.classList.remove('has-media-library');
  }

  willUpdate(changedProperties) {
    if (changedProperties.has('_appState')) {
      const oldState = changedProperties.get('_appState') || {};
      const didMediaViewChange = MEDIA_LIBRARY_CACHE_KEYS.some(
        (key) => oldState[key] !== this._appState[key],
      );

      if (didMediaViewChange) {
        this._filteredDataCache = null;
        this._displayDataCache = null;
        this._resultSummaryCache = null;
      } else if (['isProgressiveLoading', 'isLoadingData', 'isBackgroundRefreshInProgress']
        .some((key) => oldState[key] !== this._appState[key])) {
        this._displayDataCache = null;
      }
    }
  }

  update(changedProperties) {
    if (changedProperties.has('sitePath')) {
      clearMediaHashRuntimeHost();
      this._filteredDataCache = null;
      this._displayDataCache = null;
      this._resultSummaryCache = null;

      const prevSitePath = changedProperties.get('sitePath');
      if (prevSitePath !== this.sitePath) {
        this.shadowRoot.querySelector('nx-media-info')?.close?.();
        updateAppState({
          selectedMediaKey: null,
          selectedMediaTab: 'usage',
        });
      }

      if (this.sitePath) {
        updateAppState({
          mediaData: [],
          processedData: null,
          indexLockedByOther: false,
          isBackgroundRefreshInProgress: false,
        });
        this.resetSearchState();
      }
    }
    super.update(changedProperties);
  }

  updated(changedProperties) {
    if (changedProperties.has('sitePath') && this.sitePath) {
      this.initialize();
    }

    // Hydrate from URL after site validation and initial load complete
    if (!this._hasHydrated
      && (changedProperties.has('_appState') || changedProperties.has('_previewChecking'))) {
      const state = this._appState;
      // Trigger hydration when site validated and loading complete (even if empty)
      if (state.sitePathValid && !state.isLoadingData && !state.isValidating
        && !this._previewChecking
        && !this.siteAuthInfo?.error && !this.siteAuthInfo?.authFailed) {
        this._hasHydrated = true;
        this._hydrateStateFromUrl();
      }
    }
  }

  get org() {
    if (!this.sitePath) return null;
    const [org] = this.sitePath.split('/').slice(1, 3);
    return org;
  }

  async loadListView() {
    this._viewLoading = true;
    this._viewLoadFailed = false;
    try {
      this._listViewPromise ??= import('./ui/views/grid/list.js');
      this._listView = await this._listViewPromise;
      return true;
    } catch {
      this._listViewPromise = null;
      this._viewLoadFailed = true;
      showNotification(getMessage('NOTIFY_ERROR'), getMessage('UI_LIST_VIEW_FAILED'), 'danger');
      return false;
    } finally {
      this._viewLoading = false;
    }
  }

  async handleViewChange({ detail: { value } }) {
    if (value !== 'grid' && value !== 'list') throw new Error('Unsupported media view');
    if (value === 'list' && !this._listView && !await this.loadListView()) return;
    if (value === 'grid' && this.siteAuthInfo && !this._previewChecked) {
      const generation = this._previewGeneration;
      const allowed = await this.checkPreviewAccess(this.displayMediaData, { rasterOnly: false });
      if (!allowed || generation !== this._previewGeneration) return;
    }
    this._viewMode = value;
    if (!setLocalStorageItem(Storage.MEDIA_VIEW, value)) {
      showNotification(getMessage('NOTIFY_WARNING'), getMessage('UI_VIEW_PREFERENCE_FAILED'), 'warning');
    }
  }

  get repo() {
    if (!this.sitePath) return null;
    const [, repo] = this.sitePath.split('/').slice(1, 3);
    return repo;
  }

  get filteredMediaData() {
    if (this._filteredDataCache !== null) {
      return this._filteredDataCache;
    }

    if (!this._appState.mediaData || this._appState.mediaData.length === 0) {
      this._filteredDataCache = [];
      return this._filteredDataCache;
    }

    this._filteredDataCache = filterMedia(
      this._appState.mediaData,
      {
        searchQuery: this._appState.searchQuery,
        selectedDocument: this._appState.selectedDocument,
        selectedFolder: this._appState.selectedFolder,
        selectedFilterType: this._appState.selectedFilterType,
        processedData: this._appState.processedData,
        org: this._appState.org,
        repo: this._appState.repo,
      },
    );

    return this._filteredDataCache;
  }

  get displayMediaData() {
    if (this._displayDataCache !== null) {
      return this._displayDataCache;
    }

    const filteredData = this.filteredMediaData;
    const hasData = this._appState.mediaData?.length > 0;
    const hasProgressiveData = this._appState.progressiveMediaData?.length > 0;

    let displayData = filteredData;
    if (this._appState.isIndexing && hasProgressiveData && !hasData) {
      const progressiveData = this._appState.progressiveMediaData;
      const filteredProgressiveData = this.filterProgressiveData(progressiveData);
      const merged = this.mergeDataForDisplay(
        filteredData,
        filteredProgressiveData,
      );
      displayData = merged;
    } else if (filteredData?.length > 0) {
      if (this._appState.isProgressiveLoading) {
        displayData = filteredData;
      } else {
        displayData = sortMediaData(filteredData);
      }
    }

    // Deduplicate by hash when not viewing a specific document/folder
    // (preserves all usages when viewing document/folder-specific media)
    const { selectedDocument, selectedFolder } = this._appState;
    if (!selectedDocument && !selectedFolder && displayData?.length > 0) {
      displayData = deduplicateMediaByHash(displayData);
    }

    const loading = this._appState.isLoadingData || this._appState.isProgressiveLoading;
    if (!this.sortingDisabled || (hasData && !loading)) {
      displayData = sortMediaResults({
        mediaData: displayData, ...this._sort, org: this.org, repo: this.repo,
      });
    }
    this._displayDataCache = displayData;
    return this._displayDataCache;
  }

  get sortingDisabled() {
    return !!(this._appState.isIndexing || this._appState.isBackgroundRefreshInProgress
      || this._appState.isProgressiveLoading || this._appState.isLoadingData);
  }

  handleSortChange({ detail }) {
    if (this.sortingDisabled) return;
    this._sort = { key: detail.key, direction: detail.direction };
    this._displayDataCache = null;
  }

  get resultSummary() {
    if (this._resultSummaryCache !== null) {
      return this._resultSummaryCache;
    }

    const opts = {};
    if (this._appState.isIndexing && this._appState.progressiveMediaData?.length > 0) {
      const progressiveData = this._appState.progressiveMediaData;
      const filteredProgressiveData = this.filterProgressiveData(progressiveData);
      let merged = this.mergeDataForDisplay(
        this.filteredMediaData,
        filteredProgressiveData,
      );
      // Apply deduplication to count if not viewing specific document/folder
      const { selectedDocument, selectedFolder } = this._appState;
      if (!selectedDocument && !selectedFolder) {
        merged = deduplicateMediaByHash(merged);
      }
      opts.displayCount = merged.length;
      opts.displayCountCapped = !!this._appState.progressiveCountCapped;
    }

    // Get deduplicated filtered data for accurate count
    let countData = this.filteredMediaData;
    const { selectedDocument, selectedFolder } = this._appState;
    if (!selectedDocument && !selectedFolder && countData?.length > 0) {
      countData = deduplicateMediaByHash(countData);
    }

    this._resultSummaryCache = computeResultSummary(
      this._appState.mediaData,
      countData,
      this._appState.searchQuery,
      this._appState.selectedFilterType,
      opts,
    );

    return this._resultSummaryCache;
  }

  filterProgressiveData(progressiveData) {
    if (!progressiveData || progressiveData.length === 0) return progressiveData;

    // Apply the same filtering logic as filteredMediaData
    return filterMedia(progressiveData, {
      searchQuery: this._appState.searchQuery,
      selectedDocument: this._appState.selectedDocument,
      selectedFolder: this._appState.selectedFolder,
      selectedFilterType: this._appState.selectedFilterType,
      processedData: this._appState.processedData,
      org: this._appState.org,
      repo: this._appState.repo,
    });
  }

  mergeDataForDisplay(existingData, newItems) {
    if (!newItems || newItems.length === 0) return existingData;

    const result = [...existingData];
    const keyToIndex = new Map();
    existingData.forEach((item, i) => {
      keyToIndex.set(getDedupeKey(item.url), i);
    });

    newItems.forEach((newItem) => {
      const key = getDedupeKey(newItem.url);
      const existingIndex = keyToIndex.get(key);
      if (existingIndex !== undefined) {
        const existingTs = getCanonicalMediaTimestamp(result[existingIndex]);
        const newTs = getCanonicalMediaTimestamp(newItem);
        if (newTs >= existingTs) {
          result[existingIndex] = {
            ...result[existingIndex],
            ...newItem,
            usageCount: result[existingIndex].usageCount,
          };
        }
      } else {
        result.push(newItem);
        keyToIndex.set(key, result.length - 1);
      }
    });

    return result;
  }

  _hydrateStateFromUrl() {
    this._isApplyingUrlState = true;
    try {
      const { params } = parseRouteState();
      const targetState = {};

      // Parse filter param (may be overridden by doc/folder)
      const filter = params.get('filter');
      targetState.selectedFilterType = (filter && VALID_FILTERS.has(filter))
        ? filter : DEFAULT_FILTER;

      const doc = params.get('doc');
      const folder = params.get('folder');
      const q = params.get('q');

      // Apply precedence with derived filter semantics
      if (doc) {
        targetState.searchQuery = '';
        targetState.selectedFolder = null;
        targetState.selectedDocument = doc; // Already absolute from URL
        targetState.selectedFilterType = 'documentTotal'; // Derived semantic
      } else if (folder) {
        targetState.searchQuery = '';
        targetState.selectedFolder = folder; // Already absolute from URL
        targetState.selectedDocument = null;
        targetState.selectedFilterType = 'images'; // Derived semantic
      } else if (q) {
        targetState.searchQuery = q;
        targetState.selectedFolder = null;
        targetState.selectedDocument = null;
        // selectedFilterType uses filter param or default
      } else {
        // General browsing - clear navigation state
        targetState.searchQuery = '';
        targetState.selectedFolder = null;
        targetState.selectedDocument = null;
      }

      // Parse modal state
      const mediaKey = params.get('media');
      targetState.selectedMediaKey = mediaKey || null;

      const tab = params.get('tab');
      targetState.selectedMediaTab = (tab === 'metadata') ? 'metadata' : 'usage';

      // Batch update state
      updateAppState(targetState);

      // Open/close modal after state update
      if (mediaKey) {
        this._attemptModalResolution();
      } else {
        const modal = this.shadowRoot.querySelector('nx-media-info');
        if (modal?.media) modal.close();
      }
    } finally {
      this._isApplyingUrlState = false;
    }
  }

  async _attemptModalResolution({ mediaData, referencesLoading = false } = {}) {
    if (this.siteAuthInfo?.error || this.siteAuthInfo?.authFailed || this._previewChecking) return;
    const state = getAppState();
    if (state.isValidating) return;
    const params = !this._hasHydrated ? parseRouteState().params : null;
    const mediaKey = state.selectedMediaKey || params?.get('media');
    if (!mediaKey) return;

    let sourceData = mediaData || state.mediaData;

    if ((!sourceData || sourceData.length === 0) && state.progressiveMediaData?.length > 0) {
      sourceData = state.progressiveMediaData;
    }

    if (!sourceData || sourceData.length === 0) return;

    const matchedItem = sourceData.find((item) => {
      const key = getDedupeKey(item.url);
      return key === mediaKey;
    });

    if (matchedItem && isUiExcludedMediaItem(matchedItem)) {
      updateAppState({ selectedMediaKey: null });
      this.shadowRoot.querySelector('nx-media-info')?.close?.();
      return;
    }

    if (matchedItem) {
      if (this.siteAuthInfo && !this._previewChecked) {
        const generation = this._previewGeneration;
        const allowed = await this.checkPreviewAccess(sourceData, { rasterOnly: false });
        if (!allowed || generation !== this._previewGeneration) return;
        const currentKey = getAppState().selectedMediaKey
          || (!this._hasHydrated && parseRouteState().params.get('media'));
        if (currentKey !== mediaKey) return;
        await this.updateComplete;
      }
      const modal = this.shadowRoot.querySelector('nx-media-info');
      const usageData = referencesLoading
        ? undefined : state.usageIndex?.get(getUsageIndexKey(matchedItem)) || [];
      const initialTab = state.selectedMediaKey ? state.selectedMediaTab : params?.get('tab');
      const dialogEl = modal?.shadowRoot?.querySelector('dialog');
      const dialogOpen = dialogEl?.open === true;
      if (dialogOpen && modal?.media?.url) {
        const currentKey = getDedupeKey(modal.media.url);
        if (currentKey === mediaKey) {
          modal.usageData = usageData;
          modal.referencesLoading = referencesLoading;
          modal.isIndexing = state.isIndexing;
          return;
        }
      }
      modal.show({
        media: matchedItem,
        usageData,
        referencesLoading,
        org: state.org,
        repo: state.repo,
        usePreviewDaLive: this.siteAuthInfo?.requiresAuth || false,
        isIndexing: state.isIndexing,
        initialTab: initialTab === 'metadata' ? 'metadata' : 'usage',
      });
    }
  }

  _syncStateToUrl() {
    if (this._isApplyingUrlState) return;

    clearTimeout(this._urlSyncDebounce);
    this._urlSyncDebounce = setTimeout(() => {
      const state = getAppState();

      // Guard: don't write URL until sitePath is initialized AND hydration has completed
      if (!state.sitePath || !this._hasHydrated) return;

      const params = new URLSearchParams();

      // Doc/folder have implied filters - don't write filter param
      if (state.selectedDocument) {
        params.set('doc', state.selectedDocument);
        // Omit filter - doc implies documentTotal
      } else if (state.selectedFolder) {
        params.set('folder', state.selectedFolder);
        // Omit filter - folder implies images
      } else {
        // General browsing - write filter if not default
        if (state.selectedFilterType && state.selectedFilterType !== DEFAULT_FILTER) {
          params.set('filter', state.selectedFilterType);
        }
        if (state.searchQuery) {
          params.set('q', state.searchQuery);
        }
      }

      // Modal state
      if (state.selectedMediaKey) {
        params.set('media', state.selectedMediaKey); // URLSearchParams handles encoding
        if (state.selectedMediaTab !== 'usage') {
          params.set('tab', state.selectedMediaTab);
        }
      }

      const newUrl = buildUrlWithState(state.sitePath, params);
      const currentUrl = window.location.search + window.location.hash;
      if (currentUrl !== newUrl) {
        history.replaceState(null, '', newUrl);
      }
    }, 300);
  }

  async initialize() {
    if (!this.sitePath) return;

    disposeService();
    this.siteAuthInfo = undefined;
    this._previewChecking = true;
    this._previewChecked = false;
    this._previewCheckPromise = null;
    this._previewGeneration = (this._previewGeneration || 0) + 1;
    const generation = this._previewGeneration;

    // Reset hydration flag for new site
    this._hasHydrated = false;

    updateAppState({
      sitePath: this.sitePath,
      org: this.org,
      repo: this.repo,
      isIndexing: false,
      mediaData: [],
      processedData: null,
      usageIndex: new Map(),
      progressiveMediaData: [],
      isBackgroundRefreshInProgress: false,
      indexLockedByOther: false,
      isValidating: true,
      sitePathValid: false,
      validationError: null,
      validationSuggestion: null,
      persistentError: null,
      siteBusy: false,
    });

    try {
      const validation = await validateSitePath(this.sitePath);
      if (generation !== this._previewGeneration) return;

      if (!validation.valid) {
        if (isSignInRedirectPending()) return;
        this._previewChecking = false;
        updateAppState({
          isValidating: false,
          validationError: validation.error,
          validationSuggestion: validation.suggestion,
          sitePathValid: false,
        });
        return;
      }

      const org = validation.org || this.org;
      const repo = validation.repo || this.repo;

      setMediaHashRuntimeHosts({ org, repo });
      this.siteAuthInfo = {};

      updateAppState({
        sitePathValid: true,
        validationError: null,
        validationSuggestion: null,
        isValidating: false,
      });

      saveRecentSite(this.sitePath);

      // Callback when final media data is ready
      const onMediaDataUpdated = (mediaData) => this.setMediaData(mediaData);

      const mode = getMediaLibraryHostMode();

      // Event handler for indexing events
      const onEvent = (event) => {
        handleIndexingEvent(event, onMediaDataUpdated);

        // App policy: Auto-trigger builds when index is missing (app mode only)
        if (event.type === 'index-missing' && mode === 'app') {
          const [siteOrg, siteRepo] = this.sitePath.split('/').slice(1, 3);
          triggerBuild(this.sitePath, siteOrg, siteRepo);
        }
      };

      const hasMediaData = (getAppState().mediaData?.length || 0) > 0;

      // Start lock check in parallel with data loading to prevent UI flash
      // This ensures LOCK_DETECTED event arrives before or with setMediaData
      initService(this.sitePath, { onEvent, mode, hasMediaData });

      // Load media data (runs concurrently with lock check)
      await this.loadMediaData();
    } catch (error) {
      if (generation !== this._previewGeneration) return;
      this._previewChecking = false;
      updateAppState({
        isValidating: false,
        validationError: error.message,
        sitePathValid: false,
      });
    }
  }

  async loadMediaData() {
    const generation = this._previewGeneration;
    let accumulatedData = [];
    try {
      updateAppState({ isLoadingData: true });

      // Progressive chunk loading callback
      let chunk0Rendered = false;

      const onProgressiveChunk = (chunkData, chunkIndex, totalChunks) => {
        if (generation !== this._previewGeneration) return;
        // Accumulate data from each chunk
        accumulatedData = [...accumulatedData, ...chunkData];

        // Only render chunk 0 immediately for perceived performance
        // Skip deduplication for remaining chunks to avoid O(n²) behavior
        if (chunkIndex === 0 && !chunk0Rendered) {
          chunk0Rendered = true;
          // Set progressive loading flag to show spinner while remaining chunks load
          if (totalChunks > 1) {
            updateAppState({ isProgressiveLoading: true });
          }
          this.setMediaData(chunkData).catch((err) => {
            // eslint-disable-next-line no-console
            console.error('[MediaLibrary:progressive] Error updating UI with chunk 0:', err);
          });
        }
      };

      const { data, indexMissing } = await loadMediaSheet(
        this.sitePath,
        onProgressiveChunk,
      );
      if (generation !== this._previewGeneration) return;

      updateAppState({
        indexMissing: !!indexMissing,
      });

      const finalData = accumulatedData.length > 0 ? accumulatedData : data;
      this._attemptModalResolution({ mediaData: finalData, referencesLoading: true });
      await this.setMediaData(finalData);
      if (generation !== this._previewGeneration) return;
      updateAppState({ isLoadingData: false, isProgressiveLoading: false });
      this._attemptModalResolution();
    } catch (error) {
      if (generation !== this._previewGeneration) return;
      this._previewChecking = false;
      const modal = this.shadowRoot.querySelector('nx-media-info');
      if (modal?.referencesLoading) modal.referencesLoading = false;
      updateAppState({
        isLoadingData: false,
        isProgressiveLoading: false,
        isBackgroundRefreshInProgress: false,
      });

      const { MediaLibraryError, ErrorCodes } = await import('./core/errors.js');
      if (error.code === ErrorCodes.RATE_LIMITED) {
        const partial = accumulatedData.length > 0;
        updateAppState({
          siteBusy: !partial,
          sitePathValid: true,
          indexMissing: false,
          ...(partial ? { persistentError: { message: getMessage('SITE_BUSY_PARTIAL') } } : {}),
        });
        await this.setMediaData(accumulatedData);
      } else if (error instanceof MediaLibraryError) {
        const persistentCodes = [
          ErrorCodes.INDEX_PARSE_ERROR,
          ErrorCodes.DA_READ_DENIED,
        ];
        const isPersistent = persistentCodes.includes(error.code);
        updateAppState({
          persistentError: isPersistent ? { message: error.message } : null,
          sitePathValid: true,
          indexMissing: false,
        });
        await this.setMediaData([]);
        if (!isPersistent) {
          showNotification(getMessage('NOTIFY_ERROR'), error.message, 'danger');
        }
      } else {
        // eslint-disable-next-line no-console
        console.error('[MEDIA-LIB:loadMediaData]', error);
        updateAppState({
          validationError: getMessage('DATA_LOAD_FAILED'),
          sitePathValid: false,
        });
      }
    }
  }

  async setMediaData(rawData) {
    const generation = this._previewGeneration;
    const isEmpty = !rawData || rawData.length === 0;

    if (isEmpty) {
      if (!this._previewCheckPromise) this._previewChecking = false;
      updateAppState({
        mediaData: [],
        usageIndex: new Map(),
        processedData: initializeProcessedData(),
      });
      this._filteredDataCache = null;
      this._displayDataCache = null;
      this._resultSummaryCache = null;
      return;
    }

    updateAppState({ indexLockedByOther: false });
    const basePath = getBasePath();

    const sanitizedMediaData = rawData.map((item) => {
      const url = canonicalizeMediaUrl(item.url, this.org, this.repo);
      return url === item.url ? item : { ...item, url };
    }).filter((item) => (
      (!isIndexedExternalMediaOperation(item) || isIndexedExternalMediaEntry(item))
        && !isPendingImageLink(item)
    ));

    const filteredMediaData = basePath
      ? sanitizedMediaData.filter((item) => !item.doc || item.doc === '' || item.doc.startsWith(basePath))
      : sanitizedMediaData;

    const allowed = await this.checkPreviewAccess(filteredMediaData);
    if (!allowed || generation !== this._previewGeneration) return;

    const { uniqueItems, usageIndex } = buildMediaIndexStructures(filteredMediaData);

    const processedData = await processMediaData(
      filteredMediaData,
      null,
      this.org,
      this.repo,
    );
    if (generation !== this._previewGeneration) return;
    const enrichedMediaData = enrichMediaItemsWithUsage(uniqueItems, processedData);

    updateAppState({
      mediaData: enrichedMediaData,
      usageIndex,
      processedData,
    });

    this._filteredDataCache = null;
    this._displayDataCache = null;
    this._resultSummaryCache = null;
  }

  checkPreviewAccess(mediaData, { rasterOnly = this._viewMode === 'list' } = {}) {
    if (!this.siteAuthInfo) return Promise.resolve(false);
    if (this.siteAuthInfo.authFailed || this.siteAuthInfo.error) return Promise.resolve(false);
    if (this._previewChecked) return Promise.resolve(true);
    if (this._previewCheckPromise) {
      return this._previewCheckPromise.then((allowed) => {
        if (!allowed || this._previewChecked) return allowed;
        return this.checkPreviewAccess(mediaData, { rasterOnly });
      });
    }

    const hrefs = [...new Set(mediaData
      .map((item) => getSitePreviewImageUrl(item, this.org, this.repo, {
        rasterOnly,
      }))
      .filter(Boolean))];
    if (!hrefs.length) {
      this._previewChecking = false;
      return Promise.resolve(true);
    }

    const generation = this._previewGeneration;
    this._previewChecking = true;
    this._previewCheckPromise = (async () => {
      const verify = createPreviewVerifier(this.org, this.repo);
      for (const href of hrefs) {
        const result = await verify(href);
        if (generation !== this._previewGeneration) return false;
        if (result.authFailed || result.error) {
          this.siteAuthInfo = { ...result };
          this.shadowRoot.querySelector('nx-media-info')?.close?.();
          return false;
        }
        if (!result.missing && result.status !== 404 && result.status !== 410) {
          this.siteAuthInfo = { requiresAuth: result.requiresAuth };
          this._previewChecked = true;
          return true;
        }
      }
      return true;
    })().then((allowed) => {
      if (generation !== this._previewGeneration) return false;
      this._previewCheckPromise = null;
      this._previewChecking = false;
      return allowed;
    });
    return this._previewCheckPromise;
  }

  getPreviewAccessHint() {
    const { authFailed, status } = this.siteAuthInfo;
    if (authFailed) return getMessage('UI_PREVIEW_ACCESS_HINT');
    if (status >= 400) return getMessage('UI_PREVIEW_CHECK_ERROR_HINT', { status });
    return getMessage('UI_PREVIEW_CHECK_HINT');
  }

  render() {
    if (!this.sitePath) {
      return html`<nx-media-onboard @site-selected=${this.handleSiteSelected}></nx-media-onboard>`;
    }

    if (this._appState.isValidating || this._previewChecking) {
      return html`
        <div class="validation-state">
          <div class="validation-content indexing-state">
            <div class="indexing-spinner"></div>
            <p class="indexing-message">${isMediaLibraryPluginMode() ? getMessage('UI_LOADING') : getMessage('UI_LOADING_MEDIA')}</p>
          </div>
        </div>
      `;
    }

    if (!this._appState.sitePathValid && this._appState.validationError) {
      return this.renderErrorState();
    }

    if (this.siteAuthInfo?.error || this.siteAuthInfo?.authFailed) {
      return html`
        <div class="preview-auth-state">
          <section class="preview-auth-dialog" role="dialog" aria-labelledby="preview-auth-heading">
            <h2 id="preview-auth-heading">${getMessage(this.siteAuthInfo.authFailed ? 'UI_PREVIEW_ACCESS_DENIED' : 'UI_PREVIEW_CHECK_FAILED')}</h2>
            <p role="alert">${this.getPreviewAccessHint()}</p>
            <div class="preview-auth-actions">
              ${this.siteAuthInfo.authFailed ? html`
                <a class="view-btn" href="https://main--${this.repo}--${this.org}.aem.page/"
                  target="_blank" rel="noopener noreferrer">${getMessage('UI_OPEN_PREVIEW_SITE')}</a>
              ` : ''}
              <button class="view-btn" type="button" @click=${() => this.initialize()}>${getMessage('UI_REFRESH')}</button>
            </div>
          </section>
        </div>
      `;
    }

    return html`
      <div class="media-library">
        <h1 class="sr-only">Media Library</h1>
        <div class="sidebar">
          <nx-media-sidebar
            @filter=${this.handleFilter}
            @export-csv=${this.handleExportCsv}
          ></nx-media-sidebar>
        </div>

        <div class="top-bar">
          <nx-media-topbar
            .searchQuery=${this._appState.searchQuery}
            .resultSummary=${this.resultSummary}
            .selectedFolder=${this._appState.selectedFolder}
            .selectedDocument=${this._appState.selectedDocument}
            .selectedFilterType=${this._appState.selectedFilterType}
            .mediaData=${this._appState.mediaData}
            .processedData=${this._appState.processedData}
            .isIndexing=${this._appState.isIndexing}
            .isBackgroundRefreshInProgress=${this._appState.isBackgroundRefreshInProgress}
            .isProgressiveLoading=${this._appState.isProgressiveLoading}
            .org=${this._appState.org}
            .repo=${this._appState.repo}
            .viewMode=${this._viewMode}
            .viewLoading=${this._viewLoading}
            @view-change=${this.handleViewChange}
            @search=${this.handleSearch}
            @clear-search=${this.handleClearSearch}
            @pin-search=${this.handlePinFolder}
          ></nx-media-topbar>
        </div>

        <div class="content">
          ${this._appState.persistentError ? html`
            <div class="da-persistent-banner info">
              <div class="da-persistent-banner-header">
                <span class="da-persistent-banner-heading">${getMessage('NOTIFY_INFO')}</span>
                <button
                  type="button"
                  class="da-persistent-banner-close"
                  aria-label="${getMessage('UI_DISMISS')}"
                  @click=${this.handleDismissBanner}
                >
                  <span aria-hidden="true">&times;</span>
                </button>
              </div>
              <p class="da-persistent-banner-message">
                ${this._appState.persistentError.message}
                ${this._appState.persistentError.link ? html`
                  <a href="${this._appState.persistentError.link}" target="_blank" rel="noopener noreferrer">
                    ${this._appState.persistentError.linkText || this._appState.persistentError.link}
                  </a>
                ` : ''}
                ${this._appState.persistentError.suffix ? ` ${this._appState.persistentError.suffix}` : ''}
              </p>
            </div>
          ` : ''}
          ${this.renderCurrentView()}
        </div>

        <nx-media-info
          @modal-open=${(e) => {
            updateAppState({
              selectedMediaKey: getDedupeKey(e.detail.media.url),
              selectedMediaTab: e.detail.tab,
            });
          }}
          @tab-change=${(e) => {
            updateAppState({ selectedMediaTab: e.detail.tab });
          }}
          @modal-close=${() => {
            updateAppState({
              selectedMediaKey: null,
              selectedMediaTab: 'usage',
            });
          }}
        ></nx-media-info>

        ${this._appState.notification ? html`
          <div class="da-notification-status">
            <div class="toast-notification ${this._appState.notification.type || 'success'}">
              <div class="toast-notification-header">
                <p class="da-notification-status-title">${this._appState.notification.heading || getMessage('NOTIFY_INFO')}</p>
                <button
                  type="button"
                  class="toast-notification-close"
                  aria-label="${getMessage('UI_DISMISS')}"
                  @click=${this.handleDismissNotification}
                >
                  <span aria-hidden="true">&times;</span>
                </button>
              </div>
              <p class="da-notification-status-description">${this._appState.notification.message}</p>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  renderCurrentView() {
    if (this._viewMode === 'list' && !this._listView) {
      return html`
        <div class="indexing-state" role="status">
          <p>${getMessage(this._viewLoadFailed ? 'UI_LIST_VIEW_FAILED' : 'UI_LOADING_LIST_VIEW')}</p>
          ${this._viewLoadFailed ? html`
            <button type="button" class="view-btn" @click=${this.loadListView}>${getMessage('UI_REFRESH')}</button>
          ` : ''}
        </div>
      `;
    }
    const hasData = this._appState.mediaData?.length > 0;
    const filteredData = this.filteredMediaData;
    const hasFilteredData = filteredData?.length > 0;
    const hasProgressiveData = this._appState.progressiveMediaData?.length > 0;

    // Show loading state when initially loading data (before any chunks arrive)
    if (this._appState.isLoadingData && !hasData) {
      return this.renderIndexingState({ isLoading: true });
    }

    // Only show "Discovering..." full-screen state when truly no data exists
    // Keep cards visible during incremental builds - top bar spinner indicates progress
    // This ensures instant perceived performance when refreshing with existing data
    if (this._appState.isIndexing && !hasData && !hasProgressiveData) {
      return this.renderIndexingState();
    }

    // Show empty state only when not loading and no data exists
    if (!hasData && !this._appState.isIndexing && !this._appState.isLoadingData) {
      if (this._appState.indexLockedByOther) {
        return this.renderIndexLockedState();
      }
      return this.renderEmptyState();
    }

    if (hasData && !hasFilteredData && !this._appState.isIndexing) {
      return this.renderEmptyState();
    }

    const displayData = this.displayMediaData;

    const resultsBusy = !!(this._appState.isIndexing
      || this._appState.isBackgroundRefreshInProgress
      || this._appState.isProgressiveLoading
      || this._appState.isLoadingData);

    const pluginMode = isMediaLibraryPluginMode();
    return html`
      <nx-media-grid
        .mediaData=${displayData}
        .org=${this.org}
        .repo=${this.repo}
        .usePreviewDaLive=${this.siteAuthInfo?.requiresAuth || false}
        .resultsBusy=${resultsBusy}
        .pluginMode=${pluginMode}
        .viewMode=${this._viewMode}
        .listView=${this._listView}
        .sortKey=${this._sort.key}
        .sortDirection=${this._sort.direction}
        .sortDisabled=${this.sortingDisabled}
        @sort-change=${this.handleSortChange}
        @mediaClick=${this.handleMediaClick}
        @mediaCopy=${this.handleMediaCopy}
        @preview-access-error=${this.handlePreviewAccessError}
      ></nx-media-grid>
    `;
  }

  handlePreviewAccessError({ detail }) {
    if (this.siteAuthInfo?.authFailed || this.siteAuthInfo?.error) return;
    if (detail.recheckMedia) {
      this._previewChecked = false;
      this.checkPreviewAccess([detail.recheckMedia]);
      return;
    }
    this.siteAuthInfo = { ...this.siteAuthInfo, ...detail };
    this.shadowRoot.querySelector('nx-media-info')?.close?.();
  }

  renderErrorState() {
    return html`
      <div class="error-state">
        <div class="error-content">
          <p>${this._appState.validationError}</p>
          ${this._appState.validationSuggestion ? html`<p class="error-suggestion">${this._appState.validationSuggestion}</p>` : ''}
        </div>
      </div>
    `;
  }

  renderIndexingState({ isLoading = false } = {}) {
    const label = isMediaLibraryPluginMode()
      ? getMessage('UI_LOADING')
      : getMessage(isLoading ? 'UI_LOADING_MEDIA' : 'UI_DISCOVERING');
    return html`
      <div class="indexing-state">
        <div class="indexing-spinner"></div>
        <p class="indexing-message">${label}</p>
      </div>
    `;
  }

  renderIndexLockedState() {
    return html`
      <div class="indexing-state index-locked-state">
        <div class="indexing-spinner"></div>
        <p class="indexing-message">${getMessage('UI_DISCOVERY_IN_PROGRESS')}</p>
        <p class="indexing-hint">${getMessage('UI_DISCOVERY_HINT')}</p>
      </div>
    `;
  }

  renderEmptyState() {
    if (this._appState.siteBusy) {
      return html`
        <div class="empty-state">
          <h3>${getMessage('SITE_BUSY')}</h3>
          <p>${getMessage('SITE_BUSY_HINT')}</p>
        </div>
      `;
    }
    if (this._appState.indexMissing) {
      if (isMediaLibraryPluginMode()) {
        const appHref = getMediaLibraryAppHref(this.sitePath);
        return html`
          <div class="empty-state">
            <h3>${getMessage('INDEX_MISSING_PLUGIN')}</h3>
            <p>${getMessage('INDEX_MISSING_PLUGIN_HINT')}</p>
            ${appHref ? html`
              <p>
                <a
                  class="ml-open-app-link"
                  href=${appHref}
                  target="_blank"
                  rel="noopener noreferrer"
                >${getMessage('INDEX_MISSING_PLUGIN_OPEN')}</a>
              </p>
            ` : ''}
          </div>
        `;
      }
      return html`
        <div class="empty-state">
          <h3>${getMessage('INDEX_MISSING')}</h3>
          <p>${getMessage('INDEX_MISSING_HINT')}</p>
        </div>
      `;
    }
    const filterLabel = getFilterLabel(this._appState.selectedFilterType, 0);
    let message = getMessage('UI_NO_ITEMS_FOUND', { filterLabel });

    if (this._appState.searchQuery) {
      const colonSyntax = parseColonSyntax(this._appState.searchQuery);

      if (colonSyntax) {
        const { field, value } = colonSyntax;

        if (field === 'folder') {
          const folderPath = value || '/';
          message = getMessage('UI_NO_ITEMS_IN_PATH', { filterLabel, path: folderPath });
        } else if (field === 'doc') {
          const docPath = value.replace(/\.html$/, '');
          message = getMessage('UI_NO_ITEMS_IN_PATH', { filterLabel, path: docPath });
        } else {
          message = getMessage('UI_NO_ITEMS_MATCHING', { filterLabel, query: this._appState.searchQuery });
        }
      } else {
        message = getMessage('UI_NO_ITEMS_MATCHING', { filterLabel, query: this._appState.searchQuery });
      }
    }

    return html`
      <div class="empty-state">
        <h3>${message}</h3>
        <p>${getMessage('UI_TRY_DIFFERENT_SEARCH')}</p>
      </div>
    `;
  }

  handleSiteSelected(e) {
    const { sitePath } = e.detail;

    window.location.hash = sitePath;
  }

  handleDismissNotification() {
    dismissNotification();
  }

  handleDismissBanner() {
    updateAppState({ persistentError: null });
  }

  handleDocNavigation(path) {
    if (path) {
      updateAppState({
        selectedDocument: resolveAbsolutePath(path),
      });
    }
  }

  handleFolderNavigation(path) {
    if (path) {
      updateAppState({
        selectedFolder: resolveAbsolutePath(path, true),
      });
    }
  }

  handlePinFolder(e) {
    const { folder } = e.detail || {};
    if (!folder) return;

    const pinnedFolders = loadPinnedFolders(this.org, this.repo);

    const fullPath = `/${this.org}/${this.repo}${folder}`;
    const alreadyPinned = pinnedFolders.some((pf) => pf.path === fullPath);

    if (alreadyPinned) {
      showNotification(getMessage('NOTIFY_ALREADY_PINNED'), getMessage('NOTIFY_ALREADY_PINNED_MSG', { folder }), 'danger');
      return;
    }

    const pinnedFolder = { path: fullPath };

    const updatedPinnedFolders = [...pinnedFolders, pinnedFolder];
    savePinnedFolders(updatedPinnedFolders, this.org, this.repo);

    showNotification(getMessage('NOTIFY_FOLDER_PINNED'), getMessage('NOTIFY_FOLDER_PINNED_MSG', { folder }));
  }

  handleSearch(e) {
    const { query, type, path } = e.detail;

    if (!query || !query.trim()) {
      updateAppState({
        searchQuery: '',
        selectedDocument: null,
        selectedFolder: null,
      });
      return;
    }

    let searchType = type;
    let searchPath = path;

    if (!searchType || !searchPath) {
      const colonSyntax = parseColonSyntax(query);
      if (colonSyntax) {
        searchType = colonSyntax.field;
        searchPath = colonSyntax.value;
      }
    }

    const hasDocOrFolderPath = searchPath != null && String(searchPath).trim() !== '';

    if (searchType === 'doc' && hasDocOrFolderPath) {
      updateAppState({ searchQuery: '', selectedFolder: null });
      this.handleDocNavigation(String(searchPath).trim());
    } else if (searchType === 'folder' && hasDocOrFolderPath) {
      updateAppState({ searchQuery: '', selectedDocument: null });
      this.handleFolderNavigation(String(searchPath).trim());
    } else {
      updateAppState({
        searchQuery: query,
        selectedFolder: null,
        selectedDocument: null,
      });
    }
  }

  handleClearSearch() {
    this.resetSearchState();
  }

  handleFilter(e) {
    updateAppState({ selectedFilterType: e.detail.type });
  }

  resetSearchState() {
    updateAppState({
      searchQuery: '',
      selectedFolder: null,
      selectedDocument: null,
    });
  }

  async handleMediaClick(e) {
    const { media } = e.detail;
    if (!media) return;

    const groupingKey = getUsageIndexKey(media);
    const usageData = this._appState.usageIndex?.get(groupingKey) || [];

    const snapshot = [...this.displayMediaData];
    if (this.siteAuthInfo && !this._previewChecked) {
      const generation = this._previewGeneration;
      const allowed = await this.checkPreviewAccess([media, ...snapshot], { rasterOnly: false });
      if (!allowed || generation !== this._previewGeneration) return;
      await this.updateComplete;
    }
    let idx = snapshot.findIndex((m) => m === media);
    if (idx === -1) {
      idx = snapshot.findIndex((m) => m && media
        && getDedupeKey(m.url) === getDedupeKey(media.url)
        && (m.doc ?? '') === (media.doc ?? ''));
    }

    const payload = {
      media,
      usageData,
      org: this.org,
      repo: this.repo,
      usePreviewDaLive: this.siteAuthInfo?.requiresAuth || false,
      isIndexing: this._appState.isIndexing,
    };
    if (idx >= 0 && snapshot.length > 1) {
      payload.navigationItems = snapshot;
      payload.navigationIndex = idx;
    }

    const mediaInfo = this.shadowRoot.querySelector('nx-media-info');
    mediaInfo?.show(payload);
  }

  async handleMediaCopy(e) {
    const { media } = e.detail;
    if (!media) return;

    try {
      const usePreviewDaLive = this.siteAuthInfo?.requiresAuth || false;
      const result = await copyMediaToClipboard(media, this.org, this.repo, usePreviewDaLive);
      if (result.silent) return;
      const isError = result.heading === 'Error';
      showNotification(result.heading, result.message, isError ? 'danger' : 'success');
    } catch (_) {
      showNotification(getMessage('NOTIFY_ERROR'), getMessage('NOTIFY_COPY_ERROR'), 'danger');
    }
  }

  handleExportCsv = () => {
    const filteredData = this.filteredMediaData;
    let data = filteredData;
    if (this._appState.isIndexing && this._appState.progressiveMediaData?.length > 0) {
      const progressiveData = this._appState.progressiveMediaData;
      const filteredProgressiveData = this.filterProgressiveData(progressiveData);
      data = this.mergeDataForDisplay(
        filteredData,
        filteredProgressiveData,
      );
    } else if (data?.length > 0 && !this._appState.isProgressiveLoading) {
      data = sortMediaData(data);
    }
    if (!data || data.length === 0) {
      showNotification(getMessage('NOTIFY_INFO'), getMessage('NOTIFY_EXPORT_NO_DATA'), 'info');
      return;
    }
    try {
      exportToCsv(data, {
        org: this.org,
        repo: this.repo,
        filterName: this._appState.selectedFilterType,
      });
      showNotification(getMessage('NOTIFY_SUCCESS'), getMessage('NOTIFY_EXPORT_SUCCESS'), 'success');
    } catch (e) {
      showNotification(getMessage('NOTIFY_ERROR'), getMessage('NOTIFY_EXPORT_ERROR'), 'danger');
    }
  };
}

customElements.define(EL_NAME, NxMediaLibrary);

function setupMediaLibrary(el) {
  let cmp = document.querySelector(EL_NAME);
  if (!cmp) {
    cmp = document.createElement(EL_NAME);
    el.append(cmp);
  }

  const hash = parseSitePathFromHash(window.location.hash);
  cmp.sitePath = hash ? normalizeSitePath(hash) : '';
}

let hashChangeHandler = null;
let popstateHandler = null;

export default function init(el) {
  setPageTitle('Media Library');
  el.innerHTML = '';

  if (hashChangeHandler) {
    window.removeEventListener('hashchange', hashChangeHandler);
  }
  if (popstateHandler) {
    window.removeEventListener('popstate', popstateHandler);
  }

  hashChangeHandler = (e) => {
    const cmp = el.querySelector(EL_NAME);
    if (!cmp) {
      setupMediaLibrary(el, e);
      return;
    }

    const { sitePath: newSitePath } = parseRouteState();

    const normalizedNew = normalizeSitePath(newSitePath);
    const normalizedCurrent = normalizeSitePath(cmp.sitePath);

    if (normalizedNew !== normalizedCurrent) {
      setupMediaLibrary(el, e);
    } else {
      // eslint-disable-next-line no-underscore-dangle
      cmp._hydrateStateFromUrl();
    }
  };

  // Handle browser back/forward when only query params change (hash unchanged)
  popstateHandler = () => {
    const currentHash = window.location.hash;
    const cmp = el.querySelector(EL_NAME);

    if (cmp && currentHash === `#${cmp.sitePath}`) {
      // Only params changed, re-hydrate
      // eslint-disable-next-line no-underscore-dangle
      cmp._hydrateStateFromUrl();
    }
    // If hash changed, hashchange event will handle it
  };

  window.addEventListener('hashchange', hashChangeHandler);
  window.addEventListener('popstate', popstateHandler);
  setupMediaLibrary(el);
}
