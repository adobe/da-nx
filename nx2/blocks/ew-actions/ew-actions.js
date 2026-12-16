import { LitElement, html, nothing } from 'da-lit';

import { loadStyle, hashChange } from '../../utils/utils.js';
import {
  buildAemPathFromHashState,
  getAemBranch,
  getAemBranchHref,
  getAemHrefs,
  requestAemRole,
  runAemPreviewOrPublish,
} from '../../utils/aem-preview-publish.js';
import { versions, status as statusApi, isHlx6 } from '../../utils/api.js';
import { EDITOR, getEditorName } from '../../utils/editor-path.js';
import { AEM_STATUS_EVENT } from '../../utils/aem-status-events.js';
import { VERSION_EVENT } from '../../utils/version-events.js';
import { BRANCH_EVENT, requestCanvasBranch } from '../../utils/branch-events.js';
import { fetchDaConfigs, getFirstSheet } from '../../utils/daConfig.js';
import { PREFLIGHT_EVENT, newPreflightRequestId } from '../../utils/preflight-events.js';
import { sidekickCacheBust } from '../../utils/sidekick.js';
import { formatRelativeDateTime } from '../../utils/format.js';
import { getConfig } from '../../scripts/nx.js';
import '../shared/popover/popover.js';

const style = await loadStyle(import.meta.url);
const buttonStyle = await loadStyle(new URL('../../styles/buttons.css', import.meta.url).href);

const PREFLIGHT_TIMEOUT = 5 * 60 * 1000;

// Publish-gate dialog copy for a non-success Preflight result: [message, details].
// `undefined` = timed out / cancelled; `error` = checks could not run (cause in `message`).
function preflightGateError(result) {
  if (!result) return ['Preflight did not finish in time. Please run Preflight again before publishing.'];
  if (result.status === 'error') {
    return ['Preflight couldn\'t check this page. Please try again later or contact your administrator if the problem persists.', result.message];
  }
  return ['Preflight found issues. Resolve them in the Preflight panel, then publish again.'];
}

const { codeBase } = getConfig();
const NX_BASE = new URL('../../', import.meta.url).href.replace(/\/$/, '');
const SEND_ICON_HREF = `${codeBase}/img/icons/s2-icon-send-20-n.svg#icon`;
const MENU_ICON_HREF = `${codeBase}/img/icons/s2-icon-more-20-n.svg#icon`;
const COPY_ICON_HREF = `${codeBase}/img/icons/s2-icon-copy-20-n.svg#icon`;
const CHECK_ICON_HREF = `${codeBase}/img/icons/s2-icon-checkmarkcircle-20-n.svg#icon`;

const prepareModuleUrl = () => `${window.location.origin}/blocks/canvas/editor-utils/prepare-menu.js`;

/** @param {string} segment */
const withHtmlExt = (segment) => {
  if (!segment || segment.endsWith('/') || /\.(html|json)$/.test(segment)) return segment;
  return `${segment}.html`;
};

/**
 * Shape expected by da-prepare and its OOTB actions (matches da.live pathDetails).
 * @param {{ org?: string, site?: string, path?: string, fullpath?: string } | null} state
 */
function buildPrepareDetails(state) {
  const { org, site, path } = state || {};
  if (!org || !site || !path) return null;

  const docPath = path.startsWith('/') ? path : `/${path}`;
  const pathname = withHtmlExt(docPath);
  let fullpath = state.fullpath || `/${org}/${site}${pathname}`;
  if (!fullpath.startsWith('/')) fullpath = `/${fullpath}`;
  fullpath = withHtmlExt(fullpath);

  return {
    org,
    site,
    owner: org,
    repo: site,
    path: pathname,
    fullpath,
    view: 'edit',
  };
}

// On Helix 6, the form editor opens a path without an extension as the `.json` document.
// For such a path, the document is known only after a lookup.
const needsDocLookup = (state) => state?.view === EDITOR.FORM
  && Boolean(state.org && state.site && state.path) && !/\.(html|json)$/.test(state.path);

const docKey = ({ view, org, site, path }) => `${view}#/${org}/${site}/${path}`;

async function resolveDocState(state) {
  const { org, site, path, fullpath } = state;
  try {
    if (await isHlx6(org, site)
      && await getEditorName({ org, site, path: `${path}.json` }) === EDITOR.FORM) {
      return { ...state, path: `${path}.json`, fullpath: fullpath && `${fullpath}.json` };
    }
  } catch {
    // Without the site type, keep the path of the editor URL.
  }
  return state;
}

async function shouldHidePublish(hashState) {
  const { org, site } = hashState || {};
  const fullpath = buildPrepareDetails(hashState)?.fullpath;
  if (!org || !site || !fullpath) return false;

  try {
    const configs = await Promise.all(fetchDaConfigs({ org, site }));
    const configTab = configs.flatMap((config) => getFirstSheet(config) || []);
    const publishConfigs = configTab.filter((c) => c.key === 'editor.hidePublish' && c.value);
    return publishConfigs.some((c) => fullpath.startsWith(c.value));
  } catch {
    return false;
  }
}

class NXEwActions extends LitElement {
  static properties = {
    _busy: { state: true },
    _hasError: { state: true },
    _hashState: { state: true },
    _hidePublish: { state: true },
    _branch: { state: true },
    _prepareReady: { state: true },
    _enforcePreflight: { state: true },
    _preflightPassed: { state: true },
    // phase: 'error' | 'pending' | 'result'
    _dialog: { state: true },
    // AEM admin status ({ preview, live, ... }) for the current doc, drives the
    // deploy popover cards and the "unpublished changes" badge on the Send button.
    _status: { state: true },
    _statusLoading: { state: true },
    // Which environment the popover action targets: 'preview' | 'live'.
    _target: { state: true },
    // URL most recently copied ('preview' | 'live'), for copy-button feedback.
    _copied: { state: true },
    _aemHrefs: { state: true },
    // The resolved document for a path that needs a lookup ({ key, state }).
    _doc: { state: true },
  };

  get _prepareMenu() {
    return this.shadowRoot?.querySelector('prepare-menu');
  }

  get _prepareBtn() {
    return this.shadowRoot?.querySelector('.prepare-dropdown-btn');
  }

  get _popover() {
    return this.shadowRoot?.querySelector('nx-popover.deploy-popover');
  }

  get _sendBtn() {
    return this.shadowRoot?.querySelector('.send-btn');
  }

  get _prepareDetails() {
    // Stable ref per document: an unstable object makes <prepare-menu> reset() mid-run.
    const doc = this._docState;
    if (this._pdDocState !== doc) {
      this._pdDocState = doc;
      this._pdValue = buildPrepareDetails(doc);
    }
    return this._pdValue;
  }

  // The open document. It is `null` while the lookup for its path is not complete.
  get _docState() {
    const state = this._hashState;
    if (!needsDocLookup(state)) return state;
    return this._doc?.key === docKey(state) ? this._doc.state : null;
  }

  _resolveDoc(state) {
    if (!needsDocLookup(state)) return Promise.resolve(state);
    const key = docKey(state);
    if (this._docLookup?.key !== key) {
      const lookup = { key };
      lookup.promise = resolveDocState(state).then((doc) => {
        if (this._docLookup === lookup) {
          this._doc = { key, state: doc };
          this._loadStatus();
        }
        return doc;
      });
      this._docLookup = lookup;
    }
    return this._docLookup.promise;
  }

  connectedCallback() {
    super.connectedCallback();
    this._busy = false;
    this._target = 'preview';
    this.shadowRoot.adoptedStyleSheets = [style, buttonStyle];
    document.addEventListener(BRANCH_EVENT.STATE, this._onBranchState);
    document.addEventListener(AEM_STATUS_EVENT.CHANGED, this._onAemStatusChanged);
    this._unsubHash = hashChange.subscribe((state) => {
      const prevPath = this._prepareDetails?.fullpath;
      this._hashState = state;
      this._loadStatus();
      if (this._prepareDetails?.fullpath !== prevPath) {
        this._preflightPassed = false;
        this._checkEnforcePreflight();
      }
    });
    document.addEventListener(PREFLIGHT_EVENT.STATUS, this._onPreflightStatus);
    this._checkEnforcePreflight();
    this._loadPrepare();
  }

  _onPreflightStatus = (e) => {
    const { path, status } = e.detail || {};
    if (path !== this._prepareDetails?.fullpath) return;
    this._preflightPassed = status === 'success';
  };

  _onAemStatusChanged = ({ detail }) => {
    const path = this._prepareDetails?.fullpath.replace(/\.html$/, '').toLowerCase();
    if (path && detail?.path?.toLowerCase() === path) this._loadStatus({ force: true });
  };

  async _checkEnforcePreflight() {
    const { org, site } = this._hashState || {};
    if (!org || !site) {
      this._enforcePreflight = false;
      return;
    }
    try {
      const configs = await Promise.all(fetchDaConfigs({ org, site }));
      const rows = configs.filter(Boolean).flatMap((c) => getFirstSheet(c) || []);
      this._enforcePreflight = rows.some((r) => r.key === 'editor.enforcePreflight'
        && `${r.value}`.toLowerCase() === 'true');
    } catch (e) {
      // Opt-in gate: without config we can't know a site enabled it, so leave
      // publish ungated rather than block every site on a transient config error.
      this._enforcePreflight = false;
      // eslint-disable-next-line no-console
      console.warn('Preflight enforcement config unavailable; leaving publish ungated.', e);
    }
  }

  requestPreflight(fullpath) {
    const requestId = newPreflightRequestId();
    return new Promise((resolve) => {
      let timer;
      let onStatus;
      const finish = (status) => {
        document.removeEventListener(PREFLIGHT_EVENT.STATUS, onStatus);
        clearTimeout(timer);
        this._cancelPreflight = null;
        resolve(status);
      };
      this._cancelPreflight = finish;
      onStatus = (e) => {
        const { path, status, requestId: rid } = e.detail || {};
        if (rid === requestId && path === fullpath) finish({ status, message: e.detail.message });
      };
      timer = setTimeout(() => finish(undefined), PREFLIGHT_TIMEOUT);
      document.addEventListener(PREFLIGHT_EVENT.STATUS, onStatus);
      const detail = { paths: [fullpath], requestId };
      document.dispatchEvent(new CustomEvent(PREFLIGHT_EVENT.RUN, { detail }));
    });
  }

  async _loadPrepare() {
    if (this._prepareReady) return;
    try {
      await import(prepareModuleUrl());
      if (!this.isConnected) return;
      this._prepareReady = true;
    } catch {
      /* prepare menu unavailable (e.g. module load failure) */
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubHash?.();
    clearTimeout(this._copyTimer);
    document.removeEventListener(PREFLIGHT_EVENT.STATUS, this._onPreflightStatus);
    this._cancelPreflight?.(undefined);
    document.removeEventListener(BRANCH_EVENT.STATE, this._onBranchState);
    document.removeEventListener(AEM_STATUS_EVENT.CHANGED, this._onAemStatusChanged);
    this._branchAbort?.abort();
    this._branchPromise = undefined;
  }

  // Fetch AEM admin status for the current doc. Keyed on the doc path so hash
  // updates that don't change the doc don't refetch; `force` refreshes after a
  // preview/publish so the cards and badge reflect the new state.
  async _loadStatus({ force = false } = {}) {
    const aemPath = buildAemPathFromHashState(this._docState);
    if (!aemPath) {
      this._status = undefined;
      this._statusKey = null;
      this._statusRequest = null;
      this._statusLoading = false;
      return;
    }
    if (!force && aemPath === this._statusKey) return;
    const request = {};
    this._statusRequest = request;
    this._statusKey = aemPath;
    this._statusLoading = true;
    try {
      const resp = await statusApi.get(aemPath);
      const status = resp?.ok ? await resp.json() : undefined;
      if (this._statusRequest === request) this._status = status;
    } catch {
      if (this._statusRequest === request) this._status = undefined;
    } finally {
      if (this._statusRequest === request) this._statusLoading = false;
    }
  }

  _env(kind) {
    const env = this._status?.[kind];
    if (!env) return { ok: false, url: null, time: null };
    const aemPath = buildAemPathFromHashState(this._docState);
    const metaUrl = aemPath && this._resolveOpenUrl(kind === 'live' ? 'publish' : 'preview', aemPath);
    const { webPath } = this._status;
    const branchUrl = getAemBranchHref({
      aemPath,
      branch: this._branch,
      tier: kind,
      webPath,
    });
    const hostOrigin = this._aemHrefs?.[kind === 'live' ? 'prod' : 'preview']?.origin;
    const hostUrl = hostOrigin && webPath ? `${hostOrigin}${webPath}` : env.url;
    return {
      ok: env.status === 200,
      url: metaUrl || (this._branchPath && this._branch === undefined
        ? null : (env.url && (branchUrl || hostUrl)) || null),
      time: env.lastModified || null,
    };
  }

  get _previewInfo() { return this._env('preview'); }

  get _liveInfo() { return this._env('live'); }

  // True when there is previewed content that isn't (fully) on live yet — either
  // never published, or the preview is newer than the last publish. Drives the
  // "unpublished changes" badge (issue #1197's secondary indicator).
  get _hasUnpublished() {
    const preview = this._status?.preview;
    if (preview?.status !== 200) return false;
    const live = this._status?.live;
    if (live?.status !== 200) return true;
    const previewTime = Date.parse(preview.lastModified || '');
    const liveTime = Date.parse(live.lastModified || '');
    return Number.isFinite(previewTime) && Number.isFinite(liveTime) && previewTime > liveTime;
  }

  _toggleSend() {
    const popover = this._popover;
    if (!popover) return;
    if (popover.open) {
      popover.close();
      return;
    }
    this._target = 'preview';
    this._copied = null;
    popover.show({ anchor: this._sendBtn, placement: 'below-end' });
    this._loadStatus();
  }

  _selectTarget(target) {
    this._target = target;
    this._copied = null;
  }

  async _copyUrl(url, kind) {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this._copied = kind;
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => { this._copied = null; }, 1500);
    } catch { /* clipboard unavailable */ }
  }

  async _confirmAction() {
    if (this._busy) return;
    const action = this._target === 'live' && !this._hidePublish ? 'publish' : 'preview';
    await this._runAemAction(action);
    if (!this._hasError) this._popover?.close();
    await this._loadStatus({ force: true });
  }

  update(changed) {
    super.update(changed);
    if (changed.has('_hashState')) {
      this._updateHidePublish();
      this._updateBranch();
      this._updateAemHrefs();
      this._resolveDoc(this._hashState);
    }
  }

  _updateAemHrefs() {
    const { org, site } = this._hashState || {};
    const sitePath = org && site ? `/${org}/${site}`.toLowerCase() : null;
    if (sitePath !== this._aemHrefsPath) {
      this._aemHrefsPath = sitePath;
      this._aemHrefs = undefined;
      this._aemHrefsPromise = sitePath && getAemHrefs(sitePath)
        .catch(() => null)
        .then((hrefs) => {
          if (this._aemHrefsPath === sitePath) this._aemHrefs = hrefs;
        });
    }
    return this._aemHrefsPromise;
  }

  _updateBranch() {
    this._branchAbort?.abort();
    this._branch = undefined;
    this._branchRequestPath = this._branchPath;
    if (!this._branchRequestPath) {
      this._branchPromise = undefined;
      return;
    }
    this._branchAbort = new AbortController();
    const requestPath = this._branchRequestPath;
    const pending = requestCanvasBranch({
      path: requestPath,
      signal: this._branchAbort.signal,
      // Remove the Forms main fallback when https://github.com/adobe/da-live/issues/1445 is implemented.
      getLegacyBranch: () => (this._branchPath === requestPath
        ? this._readLegacyBranch() || (!this._hasBranchBridge
          && window.location.pathname.replace(/\/$/, '') === '/form' ? 'main' : undefined)
        : undefined),
    }).then((raw) => {
      const branch = getAemBranch(raw);
      if (this._branchPromise === pending && this._branchPath === requestPath) {
        this._branch = branch;
      }
      return branch;
    });
    this._branchPromise = pending;
    pending.catch(() => {
      // Handle early rejection; _runAemAction surfaces the error from the original promise.
    });
  }

  get _branchPath() {
    const { org, site, path } = this._hashState || {};
    return org && site && path ? `/${org}/${site}/${path.replace(/^\/+/, '')}` : null;
  }

  _readLegacyBranch() {
    // Compatibility with canvas releases predating the bridge. Only trust the
    // actual editor iframe for this document/site, never unrelated plugin frames.
    if (this._hasBranchBridge) return undefined;
    const { org, site, path } = this._hashState || {};
    const iframe = document.querySelector('ew-editor-wysiwyg')?.shadowRoot?.querySelector('iframe');
    if (!org || !site || !path || !iframe?.src) return undefined;
    try {
      const iframeUrl = new URL(iframe.src);
      const pathname = `/${path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;
      if (iframeUrl.protocol !== 'https:' || iframeUrl.pathname !== pathname) return undefined;
      const suffix = ['preview.da.live', 'stage-preview.da.live']
        .map((domain) => `--${site}--${org}.${domain}`.toLowerCase())
        .find((domain) => iframeUrl.hostname.endsWith(domain));
      const branch = suffix && iframeUrl.hostname.slice(0, -suffix.length);
      return branch && /^[a-z0-9-]+$/.test(branch) ? branch : undefined;
    } catch {
      return undefined;
    }
  }

  _onBranchState = ({ detail }) => {
    if (!detail || detail.path !== this._branchPath) return;
    this._hasBranchBridge = true;
    this._branch = detail.status === 'ready' && typeof detail.branch === 'string' && detail.branch
      ? getAemBranch(detail.branch) : undefined;
    this._branchPromise = this._branch === undefined ? undefined : Promise.resolve(this._branch);
  };

  async _updateHidePublish() {
    this._hidePublish = await shouldHidePublish(this._hashState);
  }

  _togglePrepareMenu(e) {
    e.preventDefault();
    const btn = this._prepareBtn;
    const menu = this._prepareMenu;
    if (!btn || !menu) return;
    if (btn.getAttribute('aria-expanded') === 'true') {
      menu.toggle(btn);
    } else {
      menu.toggle(btn);
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  _onPrepareMenuClose() {
    this._prepareBtn?.setAttribute('aria-expanded', 'false');
  }

  async _handleRoleRequest() {
    const { org, site } = this._hashState || {};
    const { action } = this._dialog?.error || {};
    this._dialog = { phase: 'pending' };
    try {
      const { message } = await requestAemRole(org, site, action);
      this._dialog = { phase: 'result', message };
    } catch {
      this._dialog = { phase: 'result', message: ['An error occurred.', 'Please try again.'] };
    }
  }

  async _showActionError(action, message, details) {
    await Promise.all([
      import('../shared/dialog/dialog.js'),
      import(`${NX_BASE}/public/sl/components.js`),
    ]);
    this._busy = false;
    this._hasError = true;
    this._dialog = { phase: 'error', error: { action, type: 'error', message, details } };
  }

  async _runAemAction(action) {
    const branchPath = this._branchPath;
    const doc = this._docState ?? await this._resolveDoc(this._hashState);
    const aemPath = buildAemPathFromHashState(doc);
    if (!aemPath || this._busy) return;
    const versionPath = buildPrepareDetails(doc)?.fullpath;
    const metaUrl = this._resolveOpenUrl(action, aemPath);

    this._dialog = undefined;
    this._busy = true;

    // Capture this document's branch before any save/preflight awaits or navigation.
    let branch;
    if (!metaUrl) {
      if (!this._branchPromise || this._branchRequestPath !== this._branchPath) {
        this._updateBranch();
      }
      try {
        branch = await this._branchPromise;
        if (branch === undefined) throw new Error('Canvas branch unavailable.');
      } catch (error) {
        if (error?.name === 'AbortError') {
          this._busy = false;
          return;
        }
        await this._showActionError(action, 'Unable to resolve the preview branch. Please retry or reload the editor.');
        return;
      }
    }
    if (!this.isConnected || this._branchPath !== branchPath) {
      this._busy = false;
      return;
    }

    // Flush pending collab updates to da-admin before AEM reads it,
    // otherwise the last ~2s of edits (held in da-collab's debounce) are missed.
    const editorDoc = document.querySelector('ew-editor-doc');
    if (editorDoc?.forceSave) {
      const flushResult = await editorDoc.forceSave();
      if (!flushResult?.ok) {
        await this._showActionError(action, flushResult?.error || 'Unable to confirm save. Please retry or reload the editor.');
        return;
      }
    }

    if (action === 'publish' && this._enforcePreflight) {
      const result = await this.requestPreflight(versionPath);
      if (result?.status !== 'success') {
        await this._showActionError(action, ...preflightGateError(result));
        return;
      }
    }

    const result = await runAemPreviewOrPublish({ aemPath, action, branch });
    if (!result.ok) {
      await Promise.all([
        import('../shared/dialog/dialog.js'),
        import(`${NX_BASE}/public/sl/components.js`),
      ]);
      this._busy = false;
      this._hasError = true;
      this._dialog = { phase: 'error', error: result.error };
      return;
    }

    this._hasError = false;
    const url = metaUrl || result.url;
    await sidekickCacheBust(url);
    window.open(url, url);
    this._saveVersion({ action, path: versionPath });
    this._busy = false;
  }

  async _saveVersion({ action, path }) {
    if (!path) return;
    const comment = action === 'publish' ? 'Published' : 'Previewed';
    try {
      const resp = await versions.create(path, { comment });
      if (resp.status !== 201) throw new Error(`Version creation failed (${resp.status}).`);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn(`Error creating auto version (${comment}).`, error);
      return;
    }
    this.dispatchEvent(new CustomEvent(VERSION_EVENT.CREATED, {
      detail: { path },
      bubbles: true,
      composed: true,
    }));
  }

  // A page can override the EDS delivery URL with `preview-url` / `live-url`
  // metas whose content is a template containing `${aemPath}`.
  // eslint-disable-next-line class-methods-use-this
  _resolveOpenUrl(action, aemPath, fallbackUrl) {
    const metaName = action === 'publish' ? 'live-url' : 'preview-url';
    const template = document.head.querySelector(`meta[name="${metaName}"]`)?.content;
    if (!template) return fallbackUrl;
    // eslint-disable-next-line no-template-curly-in-string
    const url = template.replace('${aemPath}', aemPath);
    // aemPath carries a leading slash, so a template like `.../preview/${aemPath}`
    // yields `preview//...`; collapse duplicate slashes but keep the `://` scheme.
    return url.replace(/([^:])\/{2,}/g, '$1/');
  }

  _renderDialog() {
    if (!this._dialog) return nothing;
    const { phase, error, message } = this._dialog;
    const close = () => { this._dialog = undefined; };
    const is403 = phase === 'error' && error?.status === 403;
    const actionLabel = error?.action === 'publish' ? 'Publish' : 'Preview';

    let title = 'Role request';
    if (phase === 'error') title = is403 ? 'Not authorized' : `${actionLabel} failed`;

    let body;
    if (phase === 'error') {
      body = html`<p>${error?.message}</p>${error?.details ? html`<p>${error.details}</p>` : nothing}`;
    } else if (phase === 'pending') {
      body = html`<p>Requesting permissions...</p>`;
    } else {
      body = html`<p>${message?.[0]}</p><p>${message?.[1]}</p>`;
    }

    return html`
      <nx-dialog title=${title} @close=${close}>
        <div class="role-request-body">${body}</div>
        ${phase === 'error' && is403 ? html`
          <sl-button slot="actions" @click=${this._handleRoleRequest}>Request access</sl-button>
        ` : nothing}
        ${phase === 'error' && !is403 ? html`
          <sl-button slot="actions" @click=${() => this.shadowRoot.querySelector('nx-dialog').close()}>Dismiss</sl-button>
        ` : nothing}
        ${phase !== 'error' ? html`
          <sl-button
            slot="actions"
            ?disabled=${phase === 'pending'}
            @click=${() => this.shadowRoot.querySelector('nx-dialog').close()}
          >OK</sl-button>
        ` : nothing}
      </nx-dialog>
    `;
  }

  _renderCard(kind) {
    const isPreview = kind === 'preview';
    const info = isPreview ? this._previewInfo : this._liveInfo;
    const selected = this._target === kind;
    // "Publish" is the end-user label for the live environment.
    const title = isPreview ? 'Preview' : 'Preview & Publish';
    const time = formatRelativeDateTime(info.time);
    let sub;
    if (this._statusLoading && !this._status) sub = 'Checking status…';
    else if (info.ok && time) sub = isPreview ? `Last updated ${time}` : `Last published ${time}`;
    else sub = isPreview ? 'Not previewed yet' : 'Not published yet';

    return html`
      <div class="deploy-card deploy-card-${kind}${selected ? ' is-selected' : ''}">
        <label class="deploy-card-main">
          <input
            type="radio"
            class="deploy-card-radio"
            name="deploy-target"
            value=${kind}
            .checked=${selected}
            @change=${() => this._selectTarget(kind)}
          />
          <span class="deploy-card-text">
            <span class="deploy-card-title">${title}</span>
            <span class="deploy-card-sub">${sub}</span>
          </span>
        </label>
        ${selected && info.ok && info.url ? html`
          <div class="deploy-url">
            <a
              class="deploy-url-text"
              href=${info.url}
              target="_blank"
              rel="noopener"
              title=${info.url}
            >${info.url}</a>
            <button
              type="button"
              class="deploy-copy"
              aria-label=${`Copy ${title} URL`}
              @click=${() => this._copyUrl(info.url, kind)}
            >
              <svg class="deploy-glyph" viewBox="0 0 20 20" aria-hidden="true"><use href=${this._copied === kind ? CHECK_ICON_HREF : COPY_ICON_HREF}></use></svg>
            </button>
          </div>
        ` : nothing}
      </div>
    `;
  }

  _renderDeployPopover() {
    // `editor.hidePublish` config removes the publish path entirely: no Publish
    // card, and the action can only ever be a preview "Update".
    const isPublish = this._target === 'live' && !this._hidePublish;
    return html`
      <nx-popover class="deploy-popover" placement="below-end" @close=${() => { this._copied = null; }}>
        <div class="deploy">
          <div class="deploy-cards" role="radiogroup" aria-label="Deploy target">
            ${this._renderCard('preview')}
            ${this._hidePublish ? nothing : this._renderCard('live')}
          </div>
          <button
            type="button"
            class="deploy-action nx-btn-accent${isPublish ? ' is-publish' : ''}"
            ?disabled=${this._busy}
            @click=${this._confirmAction}
          >
            ${this._busy
        ? html`<span class="preview-dropdown-spinner" aria-hidden="true"></span>`
        : html`<span>${isPublish ? 'Publish' : 'Update'}</span>`}
          </button>
        </div>
      </nx-popover>
    `;
  }

  render() {
    const hasDoc = Boolean(buildAemPathFromHashState(this._hashState));
    const disabled = !hasDoc || this._busy;
    const prepareDetails = this._prepareReady ? this._prepareDetails : null;
    // When publishing is hidden for this path, the unpublished-changes cue is moot.
    const unpublished = this._hasUnpublished && !this._hidePublish;
    const sendLabel = `Preview and publish${unpublished ? ' — unpublished changes' : ''}`;

    return html`
      <div class="ew-actions">
        <div class="right">
          <div class="preview-row">
            ${prepareDetails ? html`
              <button
                type="button"
                class="nx-action-btn-icon prepare-dropdown-btn"
                aria-label="Open prepare menu"
                aria-haspopup="menu"
                aria-expanded="false"
                @click=${this._togglePrepareMenu}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true"><use href=${MENU_ICON_HREF}></use></svg>
              </button>
              <prepare-menu .details=${prepareDetails} @close=${this._onPrepareMenuClose}></prepare-menu>
            ` : nothing}
            <button
              type="button"
              class="nx-btn-accent send-btn${this._hasError ? ' is-error' : ''}${this._busy ? ' is-busy' : ''}"
              aria-label=${sendLabel}
              aria-haspopup="dialog"
              ?disabled=${disabled}
              @click=${this._toggleSend}
            >
              ${this._busy
        ? html`<span class="preview-dropdown-spinner" aria-hidden="true"></span>`
        : html`<svg viewBox="0 0 20 20" aria-hidden="true"><use href=${SEND_ICON_HREF}></use></svg>`}
              <span>Send</span>
              ${unpublished ? html`<span class="send-badge" aria-hidden="true"></span>` : nothing}
            </button>
            ${this._renderDeployPopover()}
          </div>
        </div>
      </div>
      ${this._renderDialog()}
    `;
  }
}

customElements.define('nx-ew-actions', NXEwActions);
