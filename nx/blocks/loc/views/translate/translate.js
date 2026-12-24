import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../../../nx2/scripts/nx.js';
import {
  setupConnector,
  getUrls,
  saveLangItemsToDa,
  reDownloadLang,
  copySourceLangs,
  checkWaitingLanguages,
  sendAllForTranslation,
  removeWaitingLanguagesFromConf,
} from './index.js';
import { getProjectSourceLocations } from '../../utils/utils.js';
import { validateService, configErrorMessage } from '../../utils/validate-config.js';

const style = await loadStyle(import.meta.url);
const spinnerStyle = await loadStyle(new URL('../../../../../nx2/styles/spinner.css', import.meta.url).href);

const MAX_LISTED_ERRORS = 5;

function limitErrorItems(items) {
  const listed = items.slice(0, MAX_LISTED_ERRORS);
  const more = items.length - MAX_LISTED_ERRORS;
  if (more > 0) listed.push(`…and ${more} more.`);
  return listed;
}

export function saveErrorsToError(errors) {
  if (errors.length === 1) return new Error(errors[0].text);
  const error = new Error(`${errors.length} items failed to save:`);
  error.items = limitErrorItems(errors.map(({ text }) => text));
  return error;
}

function errorMessage(error) {
  const message = { text: error.message, type: 'error' };
  if (error.items?.length) message.items = error.items;
  return message;
}

function combineMessages(primary, secondary) {
  if (!primary || primary === secondary) return secondary;
  if (!secondary) return primary;
  return {
    text: primary.text,
    type: primary.type === 'error' || secondary.type === 'error' ? 'error' : 'warning',
    items: [...(primary.items ?? []), secondary.text, ...(secondary.items ?? [])],
  };
}

function isProblemMessage(message) {
  return message?.type === 'error' || message?.type === 'warning';
}

class NxLocTranslate extends LitElement {
  static properties = {
    project: { attribute: false },
    path: { attribute: false },
    message: { attribute: false },
    _options: { state: true },
    _langs: { state: true },
    _urls: { state: true },
    _urlErrors: { state: true },
    _connected: { state: true },
    _configErrors: { state: true },
    _translateLangs: { state: true },
    _copyLangs: { state: true },
    _message: { state: true },
    _connectBusy: { state: true },
    _sendAllBusy: { state: true },
    _getStatusBusy: { state: true },
    _cancelAllBusy: { state: true },
    _copyAllBusy: { state: true },
    _cancelingLangs: { state: true },
    _reDownloadingLangs: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [spinnerStyle, style];
    this.setupService();
  }

  disconnectedCallback() {
    this._statusController?.abort();
    super.disconnectedCallback();
  }

  get supportsManagedStatus() {
    return this._service?.connector?.supportsManagedStatus === true;
  }

  get isBusy() {
    return this.supportsManagedStatus && Boolean(this._getStatusBusy || this._sendAllBusy);
  }

  update(props) {
    // Parent save progress (transient) or its clear must not wipe a local error.
    if (props.has('message')) {
      const incidental = !this.message || this.message.transient;
      if (this._message?.type !== 'error' || !incidental) this._message = this.message;
    }
    if (props.has('project')) this.setupProject();
    super.update();
  }

  /**
   * Sets up the connector for this project's translation service.
   *
   * Augments (does not copy) `this.project.options.service` so that
   * `this._service` stays the same object connectors mutate — e.g.
   * Smartling's `sendAllLanguages` sets `service.jobUid` after this runs.
   * A spread/copy here would leave `this._service` permanently stale for
   * any property a connector adds after initial setup, until the next
   * full page load rebuilds it from the freshly persisted project.
   * Skipped when no language uses Translate (e.g. copy-only projects).
   * Config errors block sending, but the connector still loads when it can so
   * in-flight projects keep Connect, Get status, and Cancel.
   * @returns {Promise<void>}
   */
  async setupService() {
    if (!this.project.langs?.some((lang) => lang.action === 'translate')) return;
    const { service } = this.project.options;
    const { errors } = await validateService(service);
    this._configErrors = errors.length ? errors : undefined;
    if (errors.length) this.handleMessage(configErrorMessage(errors));
    try {
      service.connector = await setupConnector(service);
      service.org = this.project.org;
      service.site = this.project.site;
      this._service = service;
      this._connected = await this._service.connector.isConnected(this._service);
    } catch (e) {
      if (!errors.length) throw e;
    }
  }

  setupProject() {
    this._urls = this.project.urls;
    this._options = this.project.options;
    this._langs = this.project.langs;
    this._translateLangs = this._langs.filter((lang) => lang.action === 'translate');
    this._copyLangs = this._langs.filter((lang) => lang.action === 'copy');
  }

  handleMessage(message) {
    this._message = message;
  }

  async handleSaveLangs(props, {
    waitForSave = false,
    path = this.supportsManagedStatus ? this.path : undefined,
  } = {}) {
    const data = props ? { langs: this._langs, ...props } : { langs: this._langs };
    // Connector urls carry per-language metadata; tell the host to merge.
    if (props?.urls) data.mergeUrls = true;
    const saves = [];
    const detail = { data };
    if (path !== undefined) detail.path = path;
    if (waitForSave) detail.waitUntil = (save) => saves.push(save);
    const opts = { detail, bubbles: true, composed: true };
    const event = new CustomEvent('action', opts);
    this.dispatchEvent(event);
    if (waitForSave) {
      if (!saves.length) throw new Error('No project save handler is available.');
      await Promise.all(saves);
    }
  }

  handleAction(e) {
    const { href, hash, view } = e.detail;
    const detail = { href, hash };
    if (view) detail.data = { view };

    const opts = { detail, bubbles: true, composed: true };
    const event = new CustomEvent('action', opts);
    this.dispatchEvent(event);
  }

  async handleConnect() {
    if (!this._service) return;
    this._connectBusy = true;
    try {
      const sendMessage = this.handleMessage.bind(this);
      this._connected = await this._service.connector.connect(this._service, sendMessage);
    } finally {
      this._connectBusy = false;
    }
  }

  async fetchUrls(service, fetchContent, langs) {
    const { org, site, snapshot } = this.project;

    // calculate the default source location
    const defSrcLocation = this._options['source.language']?.location || '/';
    const sourceLocations = getProjectSourceLocations(this.project);

    // Get the default source once for all langs that use the default location
    // TODO: In some rare cases (regional sites), it could be unneccessary
    // to always get the default URLs.
    const { urls } = await getUrls(
      org,
      site,
      service,
      defSrcLocation,
      defSrcLocation,
      this._urls,
      fetchContent,
      snapshot,
      sourceLocations,
    );

    // Check langs for custom source locations
    const langsWithUrls = await Promise.all(langs.map(async (lang) => {
      const langUrl = { ...lang };
      if (lang.source) {
        const customSources = await getUrls(
          org,
          site,
          service,
          defSrcLocation,
          lang.source,
          this._urls,
          fetchContent,
          snapshot,
          sourceLocations,
        );
        langUrl.urls = customSources.urls;
      } else {
        langUrl.urls = urls;
      }
      return langUrl;
    }));

    // Return the default source langs w/ urls
    return { langsWithUrls, urls };
  }

  async getBaseTranslationConf(fetchContent) {
    const managed = this.supportsManagedStatus;
    const signal = this._statusController?.signal;
    const { path } = this;
    const { org, site, title, options, snapshot } = this.project;
    const sourceLocations = getProjectSourceLocations(this.project);
    const { _service: service, _translateLangs: langs } = this;
    const actions = {
      saveState: managed
        ? (props, saveOptions) => this.handleSaveLangs(props, { ...saveOptions, path })
        : this.handleSaveLangs.bind(this),
      sendMessage: this.handleMessage.bind(this),
    };
    const { langsWithUrls, urls } = await this.fetchUrls(service, fetchContent, langs);
    return {
      org,
      site,
      snapshot,
      title,
      service,
      options,
      langs,
      urls,
      sourceLocations,
      langsWithUrls,
      ...(managed ? { signal } : {}),
      actions,
    };
  }

  async handleSendAll() {
    if (this._sendAllBusy || this.isBusy) return;
    if (this._configErrors?.length || !this._service) {
      this.handleMessage(this._configErrors?.length
        ? configErrorMessage(this._configErrors)
        : { text: 'Translation service is not configured.', type: 'error' });
      return;
    }
    const managed = this.supportsManagedStatus;
    this._sendAllBusy = true;
    this.handleMessage(undefined);
    if (managed) this.requestUpdate();
    try {
      const conf = await this.getBaseTranslationConf(true);
      const sendAll = await sendAllForTranslation(conf, this._service.connector);
      if (sendAll?.errors?.length) {
        this._urlErrors = sendAll.errors;
      }
      // Connectors report failures by calling `sendMessage({ type: 'error' })`
      // and returning early - nothing was actually sent in that case, so
      // skip checking for finished languages, which would otherwise
      // immediately overwrite the error message with "Checking for
      // languages to save" before the user ever sees it.
      if (this._message?.type !== 'error') await this.checkAndSaveLangs(conf);
    } catch (error) {
      this.handleMessage(errorMessage(error));
    } finally {
      this._sendAllBusy = false;
      if (managed) this.requestUpdate();
    }
  }

  /**
   * Saves finished languages to DA. Calls are serialized so overlapping runs
   * never re-fetch a language an earlier run is still saving.
   * @param {object} conf - Translation configuration.
   * @returns {Promise<void>}
   */
  checkAndSaveLangs(conf) {
    const prior = this._saveLangsChain ?? Promise.resolve();
    const run = prior.then(() => this.runCheckAndSaveLangs(conf));
    this._saveLangsChain = run.catch(() => {});
    return run;
  }

  /**
   * Saves translated or complete languages, then checks waiting languages.
   * @param {object} conf - Translation configuration.
   * @returns {Promise<void>}
   */
  async runCheckAndSaveLangs(conf) {
    this.handleMessage({ text: 'Checking for languages to save' });
    const messages = [];
    const sendMessage = (message) => {
      if (isProblemMessage(message)) messages.push(message);
      this.handleMessage(message);
    };

    const langsToSave = this._translateLangs.filter((lang) => lang.translation?.status === 'translated' || lang.translation?.status === 'complete');

    const saved = langsToSave.length ? await saveLangItemsToDa(
      this._options,
      { ...conf, langs: langsToSave },
      this._service.connector,
      sendMessage,
    ) : undefined;
    const waiting = await checkWaitingLanguages(
      { ...conf, actions: { ...conf.actions, sendMessage } },
      this._service.connector,
      this._urls,
      this._options['source.language']?.location,
    );

    const connectorMessage = messages.reduce(combineMessages, undefined);
    if (saved?.errors.length) {
      const error = saveErrorsToError(saved.errors);
      const message = combineMessages(errorMessage(error), connectorMessage);
      error.items = message.items;
      throw error;
    }
    if (waiting?.errors?.length) {
      const errors = waiting.errors.map(({ error }) => error);
      const message = {
        text: errors.length === 1 ? errors[0] : `${errors.length} source page errors are blocking dependent languages:`,
        type: 'error',
      };
      if (errors.length > 1) message.items = limitErrorItems(errors);
      this.handleMessage(combineMessages(connectorMessage, message));
      return;
    }

    this.handleMessage(connectorMessage);
  }

  /**
   * Polls connector status, saves translated items, then persists the project
   * and waits for the write. Failures are shown as an error message.
   * @returns {Promise<void>}
   */
  async handleGetStatus() {
    if (this.supportsManagedStatus) return this.handleManagedStatus();
    if (this._getStatusBusy) return undefined;
    this._getStatusBusy = true;
    let statusMessage;
    try {
      const conf = await this.getBaseTranslationConf(false);
      const previousMessage = this._message;
      await this._service.connector.getStatusAll(removeWaitingLanguagesFromConf(conf));
      statusMessage = this._message !== previousMessage && isProblemMessage(this._message)
        ? this._message : undefined;
      await this.checkAndSaveLangs(conf);
      this.handleMessage(combineMessages(
        statusMessage,
        isProblemMessage(this._message) ? this._message : undefined,
      ));
    } catch (error) {
      this.handleMessage(combineMessages(statusMessage, errorMessage(error)));
    }
    // Persist status changes even when saving a language failed.
    try {
      await this.handleSaveLangs(undefined, { waitForSave: true });
    } catch (error) {
      if (this._message?.type !== 'error') this.handleMessage(errorMessage(error));
    } finally {
      this._getStatusBusy = false;
    }
    return undefined;
  }

  async handleManagedStatus() {
    if (this._getStatusBusy || this._sendAllBusy) return;
    this._getStatusBusy = true;
    const controller = new AbortController();
    this._statusController = controller;
    this.requestUpdate();
    let statusMessage;
    try {
      const conf = await this.getBaseTranslationConf(false);
      const previousMessage = this._message;
      const result = await this._service.connector.getStatusAll(
        removeWaitingLanguagesFromConf(conf),
      );
      const reportedMessage = this._message !== previousMessage && isProblemMessage(this._message)
        ? this._message : undefined;
      statusMessage = combineMessages(result?.message, reportedMessage);
      await this.checkAndSaveLangs(conf);
      await conf.actions.saveState(undefined, { waitForSave: true });
      this.handleMessage(combineMessages(
        statusMessage,
        isProblemMessage(this._message) ? this._message : undefined,
      ));
    } catch (error) {
      if (!controller.signal.aborted) {
        this.handleMessage(combineMessages(statusMessage, errorMessage(error)));
      }
    } finally {
      this._getStatusBusy = false;
      this._statusController = undefined;
      this.requestUpdate();
    }
  }

  /**
   * Cancels one language, showing a transient 'cancelling' status while the
   * connector works and restoring the prior status if the cancel is rejected.
   * @param {Object} lang - The language to cancel.
   * @returns {Promise<boolean>} Whether a status refresh is warranted.
   */
  async cancelLang(lang) {
    const sendMessage = this.handleMessage.bind(this);
    const { cancelTranslation } = this._service.connector;

    const previousStatus = lang.translation.status;
    lang.translation.status = 'cancelling';
    this.requestUpdate();

    const result = await cancelTranslation({ service: this._service, lang, sendMessage });
    const pending = !!lang.translation?.cancelPending;

    if (result?.ok === false && !pending) lang.translation.status = previousStatus;
    this.requestUpdate();

    return result?.ok !== false || pending;
  }

  async handleCancelAll() {
    this._cancelAllBusy = true;
    try {
      const langs = this._translateLangs.filter((lang) => this.canCancelLang(lang));
      const results = await Promise.all(langs.map((lang) => this.cancelLang(lang)));

      // Refresh locales accepted by the connector; skip when every cancel was rejected.
      if (results.some(Boolean)) await this.handleGetStatus();
    } finally {
      this._cancelAllBusy = false;
    }
  }

  async handleCancelLang(lang) {
    this._cancelingLangs = new Set(this._cancelingLangs).add(lang.code);

    try {
      if (await this.cancelLang(lang)) await this.handleGetStatus();
    } finally {
      const next = new Set(this._cancelingLangs);
      next.delete(lang.code);
      this._cancelingLangs = next;
    }
  }

  /**
   * Saves a complete language again after the vendor redelivered corrections.
   * @param {Object} lang - The language to save again.
   * @returns {Promise<void>}
   */
  async handleReDownloadLang(lang) {
    const behavior = this._options['translate.conflict.behavior'];
    const action = behavior === 'overwrite' ? 'overwrite' : 'merge into';
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Download ${lang.name} again and ${action} the existing pages?`)) return;

    this._reDownloadingLangs = new Set(this._reDownloadingLangs).add(lang.code);

    try {
      const conf = await this.getBaseTranslationConf(false);
      const sendMessage = this.handleMessage.bind(this);
      await reDownloadLang({
        options: this._options,
        conf,
        connector: this._service.connector,
        lang,
        sendMessage,
      });
      this.handleMessage(undefined);
      this.handleSaveLangs();
    } finally {
      const next = new Set(this._reDownloadingLangs);
      next.delete(lang.code);
      this._reDownloadingLangs = next;
    }
  }

  async handleCopyAll() {
    this._copyAllBusy = true;
    try {
      const { _copyLangs: langs } = this;

      // langsWithUrls is an in-memory object that contains all URL fetches.
      const { langsWithUrls, urls } = await this.fetchUrls({}, true, langs);

      langsWithUrls.forEach((lang) => {
        const errors = lang.urls.filter((url) => url.error);
        if (errors.length) {
          // Create an errors array if it doesn't exist
          this._urlErrors ??= [];
          this._urlErrors.push(...errors);
        }
      });

      // Do not continue if any errors
      if (this._urlErrors?.length) return;

      const { org, site, title, options } = this.project;
      const sourceLocations = getProjectSourceLocations(this.project);

      await copySourceLangs(
        org,
        site,
        title,
        options,
        this._copyLangs,
        urls,
        langsWithUrls,
        sourceLocations,
      );
      this.handleSaveLangs();
      this.requestUpdate();
    } finally {
      this._copyAllBusy = false;
    }
  }

  get _project() {
    return {
      ...this.project,
      ...this._langs,
    };
  }

  // A lang must have actually been sent, and not already be complete or
  // cancelled, to have anything left to cancel - shared by the per-lang
  // Cancel button and the project-level counts below so they can't drift
  // out of sync with each other.
  canCancelLang(lang) {
    return !!lang.translation
      && lang.translation.status !== 'cancelled'
      && lang.translation.status !== 'cancelling'
      && lang.translation.status !== 'complete';
  }

  /**
   * Whether the language can be downloaded again.
   * @param {Object} lang - The language to check.
   * @returns {boolean} True if the connector supports redelivery and the language is complete.
   */
  canReDownloadLang(lang) {
    return !!this._service?.connector?.supportsReDownload
      && lang.translation?.status === 'complete';
  }

  get incompleteLangs() {
    return this._translateLangs.filter((lang) => this.canCancelLang(lang)).length;
  }

  // A cancel the connector is still finishing needs status checks to resolve.
  get canGetStatus() {
    return this.incompleteLangs > 0
      || this._translateLangs.some((lang) => lang.translation?.cancelPending);
  }

  get canCancel() {
    return !!(this._service?.connector?.cancelTranslation) && this.incompleteLangs;
  }

  get incompleteCopyLangs() {
    return this._copyLangs.filter((lang) => lang.copy?.status !== 'complete').length;
  }

  renderBehavior() {
    return html`<p><strong>Conflict behavior:</strong> ${this._options['translate.conflict.behavior']}</p>`;
  }

  renderSpinner() {
    return html`<span class="nx-loading-spinner" aria-hidden="true"></span>`;
  }

  renderTranslateAction() {
    if (this._connected === false) {
      return html`
        ${this.renderBehavior()}
        <sl-button @click=${this.handleConnect} class="accent" ?disabled=${this._connectBusy}>
          ${this._connectBusy ? this.renderSpinner() : nothing} Connect
        </sl-button>
      `;
    }

    if (this._connected) {
      // Only langs with a translation object have been sent.
      const sent = this._translateLangs.some((lang) => lang.translation);
      const cancelled = this._translateLangs.every((lang) => lang.translation?.status === 'cancelled');

      if (!cancelled) {
        if (sent) {
          return html`
            ${this.renderBehavior()}
            ${this.canCancel ? html`
              <sl-button @click=${this.handleCancelAll} class="primary outline" ?disabled=${this._cancelAllBusy || this.isBusy}>
                ${this._cancelAllBusy ? this.renderSpinner() : nothing} Cancel project
              </sl-button>
            ` : nothing}
            ${this.canGetStatus ? html`
              <sl-button @click=${this.handleGetStatus} class="accent" ?disabled=${this._getStatusBusy || this.isBusy}>
                ${this._getStatusBusy ? this.renderSpinner() : nothing} Get status
              </sl-button>
            ` : nothing}
          `;
        }

        return html`
          ${this.renderBehavior()}
          <sl-button @click=${this.handleSendAll} class="accent" ?disabled=${this._sendAllBusy || this.isBusy}>
            ${this._sendAllBusy ? this.renderSpinner() : nothing} Translate all
          </sl-button>
        `;
      }
    }

    return nothing;
  }

  renderLangStatus(lang, suppliedType) {
    const type = suppliedType || 'translation';
    const status = lang[type]?.status || 'not started';
    const statusStyle = `is-${status.replaceAll(' ', '-')}`;

    return html`
      <div class="lang-status ${statusStyle}" title="${status === 'waiting' ? `Waiting for ${lang.waitingFor?.name ?? ''}` : status}">
        ${status}
      </div>
    `;
  }

  renderCancelLang(lang) {
    const busy = this._cancelingLangs?.has(lang.code);
    if (!this.canCancel || !this._connected || (!busy && !this.canCancelLang(lang))) return nothing;
    return html`
      <sl-button @click=${() => this.handleCancelLang(lang)} class="primary outline" ?disabled=${busy || this.isBusy}>
        ${busy ? this.renderSpinner() : nothing} Cancel
      </sl-button>
    `;
  }

  /**
   * Renders the Re-download button for a complete language.
   * @param {Object} lang - The language row.
   * @returns {import('lit').TemplateResult|symbol} The button, or `nothing`.
   */
  renderReDownloadLang(lang) {
    const busy = this._reDownloadingLangs?.has(lang.code);
    if (!this._connected || (!busy && !this.canReDownloadLang(lang))) return nothing;
    return html`
      <sl-button @click=${() => this.handleReDownloadLang(lang)} class="primary outline" ?disabled=${busy}>
        ${busy ? this.renderSpinner() : nothing} Re-download
      </sl-button>
    `;
  }

  renderUrlErrors() {
    if (!this._urlErrors) return nothing;

    return html`
      <div class="nx-loc-list-actions">
        <p class="nx-loc-list-actions-header">Errors</p>
      </div>
      <div class="nx-loc-list-header"><p>Message</p></div>
      <ul class="error-list">
        ${this._urlErrors.map((url) => html`
          <li>
            <div class="inner">
              <p>${url.error}</p>
            </div>
          </li>
        `)}
      </ul>
    `;
  }

  renderServiceLink() {
    if (!this._options.service.link) return this._options.service.name;
    return html`<a href="${this._options.service.link}" target="_blank">${this._options.service.name}</a>`;
  }

  renderTranslate() {
    if (!this._translateLangs?.length) return nothing;
    const hasCancel = this.canCancel
      && this._translateLangs.some((lang) => this.canCancelLang(lang));
    const hasReDownload = this._translateLangs.some((lang) => this.canReDownloadLang(lang));
    const withCancel = this._connected && (hasCancel || hasReDownload) ? ' with-cancel' : '';

    return html`
      <div class="nx-loc-list-actions">
        <p class="nx-loc-list-actions-header">Translate (${this.renderServiceLink()})</p>
        <div class="actions">${this.renderTranslateAction()}</div>
      </div>
      <div class="nx-loc-list-header${withCancel}">
        <p>Language</p>
        <p class="lang-count">Sources</p>
        <p class="lang-count">Sent</p>
        <p class="lang-count">Translated</p>
        <p class="lang-count">Saved</p>
        <p class="status-label">Status</p>
      </div>
      <ul>
        ${this._translateLangs.map((lang) => html`
          <li>
            <div class="inner${withCancel}">
              <p>${lang.name}${lang['translate type'] ? ` - ${lang['translate type']}` : ''}</p>
              <p class="lang-count">${this._urls.length}</p>
              <p class="lang-count">${lang.translation?.sent || 0}</p>
              <p class="lang-count">${lang.translation?.translated || 0}</p>
              <p class="lang-count">${lang.translation?.saved || 0}</p>
              ${this.renderLangStatus(lang)}
              ${this.renderCancelLang(lang)}
              ${this.renderReDownloadLang(lang)}
            </div>
          </li>
        `)}
      </ul>
    `;
  }

  renderCopy() {
    if (!this._copyLangs?.length) return nothing;

    return html`
      <div class="nx-loc-list-actions">
        <p class="nx-loc-list-actions-header">Copy (${this._options['source.language'].name})</p>
        <div class="actions">
          <p><strong>Conflict behavior:</strong> ${this._options['copy.conflict.behavior']}</p>
          ${this.incompleteCopyLangs ? html`
          <sl-button @click=${this.handleCopyAll} class="accent" ?disabled=${this._copyAllBusy}>
            ${this._copyAllBusy ? this.renderSpinner() : nothing} Copy all
          </sl-button>
          ` : nothing}
        </div>
      </div>
      <div class="nx-loc-list-header">
        <p>Location</p>
        <p class="lang-count"></p>
        <p class="lang-count"></p>
        <p class="lang-count">Sources</p>
        <p class="lang-count">Saved</p>
        <p class="status-label">Status</p>
      </div>
      <ul>
        ${this._copyLangs.map((lang) => html`
          <li>
            <div class="inner">
              <p>${lang.name} - ${this._options['source.language'].name} copy</p>
              <p class="lang-count"></p>
              <p class="lang-count"></p>
              <p class="lang-count">${this._urls.length}</p>
              <p class="lang-count">${lang.copy?.saved || 0}</p>
              <div class="url-status">
                ${this.renderLangStatus(lang, 'copy')}
              </div>
            </div>
          </li>
        `)}
      </ul>
    `;
  }

  render() {
    return html`
      <nx-loc-actions
        .project=${this._project}
        .message=${this._message}
        @action=${this.handleAction}>
      </nx-loc-actions>
      ${this.renderUrlErrors()}
      ${this.renderTranslate()}
      ${this.renderCopy()}
    `;
  }
}

customElements.define('nx-loc-translate', NxLocTranslate);
