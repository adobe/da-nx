import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../../../nx2/utils/utils.js';
import { formatLocalDate } from '../../../snapshot-admin/utils/utils.js';
import { fetchConfig, isSourceDetectEnabled } from '../../utils/utils.js';
import { VIEWS } from '../../utils/steps.js';
import { validateConfig, configErrorMessage } from '../../utils/validate-config.js';
import {
  getAllActions,
  formatLangs,
  formatConfig,
  finalizeOptions,
  getCustomOptions,
  filterLangsBySource,
  getProjectSource,
  restoreLangs,
  restoreOptions,
  restoreServiceOptions,
  normalizeFetchResult,
  clearDependents,
  orderStages,
} from './utils/utils.js';

const style = await loadStyle(import.meta.url);

class NxLocOptions extends LitElement {
  static properties = {
    project: { attribute: false },
    message: { attribute: false },
    _siteConfig: { state: true },
    _siteOptions: { state: true },
    _siteLangs: { state: true },
    _options: { state: true },
    _langs: { state: true },
    _actions: { state: true },
    _message: { state: true },
    _serviceOptions: { state: true },
    _detectedSource: { state: true },
    _configErrors: { state: true },
  };

  // Generation counter guarding loadConnectorServiceOptions against overlapping calls;
  // not a reactive property, since it's an internal race guard, not render state.
  _serviceOptionsGeneration = 0;

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._message = { text: 'Starting the project will lock sources, options, and languages.' };
    this.formatOptions();
  }

  update(props) {
    // Allow the parent to pass or clear a message
    if (props.has('message')) this._message = this.message;
    super.update();
  }

  async formatOptions() {
    const { org, site } = this.project;
    const sheets = await fetchConfig(org, site);
    const { errors } = await validateConfig(sheets);
    if (errors.length) {
      this._configErrors = errors;
      this._message = configErrorMessage(errors);
      return;
    }
    const { config, options } = formatConfig(sheets);

    // Config is all available configs available from the site
    this._siteConfig = config;

    this._siteLangs = formatLangs(sheets.languages.data.map((lang) => ({ ...lang })), config);

    this.detectSource({ options, enabled: isSourceDetectEnabled(config['source.language.detect']) });
    this._siteOptions = restoreOptions({ options, savedOptions: this.project.options, config });
    this._siteLangs = restoreLangs({ langs: this._siteLangs, savedLangs: this.project.langs });

    // Distill down available lang actions into a single list.
    this._actions = getAllActions(this._siteLangs);

    this.updateOptions();
    // Not awaited - service options fill in once the network round-trip resolves.
    this.loadConnectorServiceOptions({ savedService: this.project.options?.service });
  }

  detectSource({ options, enabled }) {
    const defaultSourceLang = options['source.language'];
    const { sourceLang, detected, error } = getProjectSource({
      project: this.project,
      enabled,
      langs: this._siteLangs,
      defaultSourceLang,
    });

    if (error) {
      this._message = { text: error, type: 'error' };
      return;
    }
    if (!detected) return;

    options['source.language'] = sourceLang;
    this._detectedSource = sourceLang;
    this._siteLangs = filterLangsBySource({
      langs: this._siteLangs,
      sourceLocation: sourceLang.location,
      defaultLocation: defaultSourceLang?.location,
    });
  }

  updateOptions() {
    const { urls, sourceLocations } = this.project;
    const {
      options,
      langs,
      message,
    } = finalizeOptions(
      this._siteConfig,
      this._siteOptions,
      this._siteLangs,
      urls,
      sourceLocations,
    );

    if (message) return { message };

    // The parts we will persist
    this._options = options;
    this._langs = langs;

    return { updates: { options, langs } };
  }

  /**
   * Handles prev/next. Back navigation always proceeds without showing errors,
   * saving current options only when they are valid.
   * @param {CustomEvent} e - Action event from nx-loc-actions.
   */
  handleAction(e) {
    if (this.serviceOptionsLoading) return;
    const { view } = e.detail;
    const isBack = view === VIEWS.options(this.project).prev.view;
    const hasConfigErrors = !!this._configErrors?.length;

    if (!isBack && hasConfigErrors) {
      this._message = configErrorMessage(this._configErrors);
      return;
    }

    const unsetOption = !isBack && this.unsetRequiredServiceOption;
    if (unsetOption) {
      this._message = { text: `Select a ${unsetOption.label.toLowerCase()} to continue.`, type: 'error' };
      return;
    }

    const { message, updates } = hasConfigErrors ? {} : this.updateOptions();
    if (message && !isBack) {
      this._message = message;
      return;
    }

    const data = { view, ...(message ? {} : updates) };
    const opts = { detail: { data }, bubbles: true, composed: true };
    this.dispatchEvent(new CustomEvent('action', opts));
  }

  handleChangeOption({ target }) {
    this._siteOptions[target.name] = target.value;
    this.updateOptions();
    if (target.name === 'translation.service.all.env') this.loadConnectorServiceOptions();
  }

  handleChangeServiceOption({ target }) {
    const { key } = target.dataset;
    const env = this._siteOptions['translation.service.all.env'];
    const envConfig = this._siteConfig.service.envs[env];
    envConfig[key] = target.value;
    const dependents = clearDependents({ options: this._serviceOptions ?? [], envConfig, key });
    this.updateOptions();
    // envConfig is mutated in place, so re-render for options whose `enabledWhen` reads it.
    this.requestUpdate();
    if (dependents.length) this.loadConnectorServiceOptions({ keys: dependents });
  }

  get serviceOptionsLoading() {
    return !!this._serviceOptions?.some((option) => option.items === undefined);
  }

  get unsetRequiredServiceOption() {
    const env = this._siteOptions?.['translation.service.all.env'];
    const envConfig = this._siteConfig?.service?.envs?.[env];
    return this._serviceOptions?.find((option) => option.required
      && (!option.enabledWhen || option.enabledWhen(envConfig))
      && !String(envConfig?.[option.key] ?? '').trim());
  }

  /**
   * Populates any dynamic service options the active connector exposes via its optional
   * `serviceOptions` export (see `ServiceOption` in `./utils/utils.js`), so values like a
   * GlobalLink `projectId` can be picked from a live-fetched list instead of hand-typed
   * into the config sheet. A no-op for connectors that don't export `serviceOptions`.
   * Options with `type: 'text' | 'textarea'` and no `fetch` render as free-text fields.
   * A full load runs on start and when the Environment changes. A partial load (`keys`)
   * runs when a service option changes, and refetches only the options that depend on it.
   * Options load in `dependsOn` order, so dependents are fetched with the seeded values.
   * A generation counter makes sure a slower, now-stale call never clobbers a newer one.
   * @param {{keys?: string[], savedService?: object}} [params] - Option keys to reload; omit
   *   for a full load. `savedService` seeds a full load with the project's saved choices.
   * @returns {Promise<void>}
   */
  async loadConnectorServiceOptions({ keys, savedService } = {}) {
    const generation = this._serviceOptionsGeneration + 1;
    this._serviceOptionsGeneration = generation;
    const isStale = () => this._serviceOptionsGeneration !== generation;

    const serviceName = this._siteConfig.service.name?.toLowerCase().replaceAll(' ', '-');
    const env = this._siteOptions['translation.service.all.env'];
    if (!serviceName) {
      this._serviceOptions = undefined;
      return;
    }
    // A service may have no per-env config of its own (e.g. Lilt, which has a single
    // fixed upstream and resolves its key server-side) - default to an empty object
    // rather than bailing, so its static `serviceOptions` can still render. Set on
    // `envs` directly (not a local default) so option values seeded below persist back
    // into `_siteConfig` for saving.
    this._siteConfig.service.envs[env] ??= {};
    const envConfig = this._siteConfig.service.envs[env];

    const partial = !!(keys && this._serviceOptions);
    let connector;
    let restored = {};
    if (!partial) {
      connector = await import(`../../connectors/${serviceName}/index.js`);
      if (isStale()) return;
      if (!connector.serviceOptions?.length) {
        this._serviceOptions = undefined;
        return;
      }
      this._serviceOptions = connector.serviceOptions.map((option) => ({ ...option }));
      restored = restoreServiceOptions({
        serviceOptions: this._serviceOptions,
        savedService,
        name: this._siteConfig.service.name,
        env,
      });
      Object.assign(envConfig, restored);
    }

    // Options left loading by a superseded partial load are picked up again here.
    const targets = this._serviceOptions.filter(
      (option) => !partial || keys.includes(option.key) || option.items === undefined,
    );
    const targetKeys = targets.map(({ key }) => key);
    const setItems = (getItems) => {
      this._serviceOptions = this._serviceOptions.map((option) => (
        targetKeys.includes(option.key) ? { ...option, items: getItems(option) } : option));
    };
    setItems(() => undefined);

    const { org, site } = this.project;
    const { name } = this._siteConfig.service;
    const buildService = () => ({ name, ...envConfig, org, site, env });
    const resolved = Object.fromEntries(
      targets.filter((option) => !option.fetch).map(({ key }) => [key, []]),
    );

    /**
     * Fetches one stage of options and seeds each unset or stale value to its first choice
     * (<sl-select> shows it without firing change). Incomplete listings can't prove a saved
     * value is gone, so it is kept as a choice instead.
     * @param {import('./utils/utils.js').ServiceOption[]} stage
     * @returns {Promise<boolean>} false if a newer call superseded this one
     */
    const loadStage = async (stage) => {
      const service = buildService();
      const results = await Promise.all(stage.map((option) => option.fetch(service)));
      if (isStale()) return false;

      stage.forEach((option, n) => {
        const { items, incomplete } = normalizeFetchResult(results[n]);
        const value = envConfig[option.key];
        const lower = String(value ?? '').toLowerCase();
        const match = items.find((item) => String(item.value).toLowerCase() === lower);
        const keepSaved = incomplete && value && !match;
        resolved[option.key] = keepSaved ? [{ value, label: value }, ...items] : items;
        if (match) {
          envConfig[option.key] = match.value;
          return;
        }
        if (keepSaved || !items.length) return;
        if (value && value === restored[option.key]) {
          this._message = { text: `The saved ${option.label.toLowerCase()} is no longer available. Check the service options.`, type: 'error' };
        }
        envConfig[option.key] = items[0].value;
        clearDependents({ options: this._serviceOptions, envConfig, key: option.key });
      });
      return true;
    };

    const loadStages = (stages) => stages.reduce(
      (prev, stage) => prev.then((ok) => ok && loadStage(stage)),
      Promise.resolve(true),
    );

    let loaded;
    try {
      loaded = partial || await connector.connect(buildService());
      if (isStale()) return;
      if (loaded) await loadStages(orderStages(targets.filter((option) => option.fetch)));
      if (isStale()) return;
    } catch {
      if (isStale()) return;
      loaded = false;
    }

    setItems(({ key }) => (loaded ? resolved[key] : []));
    if (loaded) this.updateOptions();
  }

  handleChangeDate({ target }) {
    if (!target) return;
    if (target.value) this._siteOptions[target.name] = new Date(target.value).toISOString();
    else delete this._siteOptions[target.name];
    this.updateOptions();
  }

  handleLocaleToggle(e, locale) {
    e.preventDefault();
    locale.active = !locale.active;
    this._siteLangs = [...this._siteLangs];
    this.updateOptions();
  }

  handleChangeAll(e) {
    const { value } = e.target;
    // Reset to empty as we don't want to imply
    // something if its been overridden below.
    e.target.value = '';

    for (const select of this._allSelects) {
      select.value = value;
      const event = new Event('change');
      select.dispatchEvent(event);
    }

    this.updateOptions();
  }

  handleChangeAction(value, lang) {
    if (value) {
      const { orderedActions } = lang;
      const found = orderedActions.find((action) => action.value === value);
      // If not found, default to skip
      lang.activeAction = found || orderedActions.find((action) => action.value === 'skip');
    }
    this._siteLangs = [...this._siteLangs];
    this.updateOptions();
  }

  getCommaValues(prop) {
    if (!prop) return [];
    return this._siteConfig[prop]?.split(',').map((value) => value.trim()) || [];
  }

  hasLocales() {
    return this._siteLangs.some((lang) => lang.locales);
  }

  get _allSelects() {
    return this.shadowRoot.querySelectorAll('.lang-group.single-lang sl-select');
  }

  get langCount() {
    return this._siteLangs.filter((lang) => lang.activeAction.value !== 'skip').length;
  }

  get localeCount() {
    return this._siteLangs.reduce((acc, lang) => {
      let count = acc;
      if (lang.activeAction.value !== 'skip') {
        const activeLocales = lang.locales?.filter((locale) => locale.active) || [];
        count += activeLocales.length;
      }
      return count;
    }, 0);
  }

  get translateCount() {
    return this._siteLangs.filter((lang) => lang.activeAction.value === 'translate').length;
  }

  get _project() {
    return {
      ...this.project,
      langs: this._langs,
      options: this._options,
    };
  }

  renderFieldgroup(label, property) {
    const values = this.getCommaValues(property);
    return html`
      <div class="nx-loc-fieldgroup">
        <p>${label}</p>
        <sl-select name="${property}" value="${this._siteOptions[property] ?? values[0]}" @change=${this.handleChangeOption}>
          ${values.map((value) => html`<option>${value}</option>`)}
        </sl-select>
      </div>`;
  }

  renderServiceOption(option) {
    const env = this._siteOptions['translation.service.all.env'];
    const envConfig = this._siteConfig.service.envs[env];
    const value = envConfig?.[option.key];

    if (option.enabledWhen && !option.enabledWhen(envConfig)) {
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${option.label}</p>
          <sl-select disabled><option>Not applicable</option></sl-select>
        </div>`;
    }

    if (option.type === 'textarea') {
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${option.label}</p>
          <sl-textarea data-key="${option.key}" value="${value || ''}" placeholder="${option.placeholder || ''}" @change=${this.handleChangeServiceOption}></sl-textarea>
        </div>`;
    }

    if (option.type === 'text') {
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${option.label}</p>
          <sl-input data-key="${option.key}" value="${value || ''}" placeholder="${option.placeholder || ''}" @change=${this.handleChangeServiceOption}></sl-input>
        </div>`;
    }

    if (option.items === undefined) {
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${option.label}</p>
          <sl-select disabled><option>Loading…</option></sl-select>
        </div>`;
    }

    if (!option.items.length) {
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${option.label}</p>
          <sl-select disabled><option>No options found</option></sl-select>
        </div>`;
    }

    return html`
      <div class="nx-loc-fieldgroup">
        <p>${option.label}</p>
        <sl-select data-key="${option.key}" value="${value ?? ''}" @change=${this.handleChangeServiceOption}>
          ${option.items.map((item) => html`<option value="${item.value}">${item.label}</option>`)}
        </sl-select>
      </div>`;
  }

  renderCustomOptions() {
    const custom = getCustomOptions(this._siteConfig);
    return Object.entries(custom).flatMap(([type, items]) => items.map(({ name, values }) => {
      const key = `translation.service.custom.${type}.${name}`;
      const current = this._siteOptions[key] ?? values[0].value;
      if (type === 'option') {
        return html`
          <div class="nx-loc-fieldgroup">
            <p>${name}</p>
            <sl-select name="${key}" value="${current}" @change=${this.handleChangeOption}>
              ${values.map(({ label, value }) => html`<option value="${value}">${label}</option>`)}
            </sl-select>
          </div>`;
      }
      if (type === 'boolean') {
        return html`
          <div class="nx-loc-fieldgroup">
            <p>${name}</p>
            <sl-checkbox name="${key}" ?checked=${current === 'true'} @change=${this.handleChangeOption}></sl-checkbox>
          </div>`;
      }
      if (type === 'textarea') {
        return html`
          <div class="nx-loc-fieldgroup">
            <p>${name}</p>
            <sl-textarea name="${key}" value="${current}" @change=${this.handleChangeOption}></sl-textarea>
          </div>`;
      }
      return html`
        <div class="nx-loc-fieldgroup">
          <p>${name}</p>
          <sl-input name="${key}" value="${current}" @change=${this.handleChangeOption}></sl-input>
        </div>`;
    }));
  }

  renderDateField(label, property) {
    return html`
      <div class="nx-loc-fieldgroup">
        <p>${label}</p>
        <sl-input type="datetime-local" name="${property}" value="${formatLocalDate(this._siteOptions[property])}" @change=${this.handleChangeDate}>
        </sl-input>
      </div>`;
  }

  renderLocales(lang) {
    if (!lang.locales) return nothing;

    return html`
      <div class="lang-locales">
        <p class="locale-heading">Locales</p>
        <ul class="locale-list">
          ${lang.locales.map((locale) => html`
            <li class="${locale.active ? 'active' : 'inactive'}">
              <button @click=${(e) => this.handleLocaleToggle(e, locale)}>
                <span>${locale.code.replace('/', '')}</span>
                ${locale.active ? html`<svg class="icon" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-close-20-n.svg#icon"/></svg>` : html`<svg class="icon" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-add-20-n.svg#icon"/></svg>`}
              </button>
            </li>
          `)}
        </ul>
      </div>
    `;
  }

  renderChangeAll() {
    return html`
      <sl-select @change=${this.handleChangeAll}>
        <option></option>
        ${this._actions.map((action) => html`
          <option value="${action.value}">${action.name}</option>
        `)}
      </sl-select>`;
  }

  renderLangList() {
    return html`
      <p class="nx-loc-options-header">Languages</p>
      <div class="nx-loc-options-panel nx-loc-options-panel-languages">
        <div class="lang-list">
          <div class="lang-group all-langs">
            <div class="lang-heading">
              <p>All languages${this.hasLocales() ? html` & locales` : nothing}</p>
              ${this.renderChangeAll()}
            </div>
          </div>
          ${this._siteLangs.map((lang) => html`
            <div class="lang-group single-lang ${lang.locales ? 'has-locales' : ''}">
              <div class="lang-heading">
                <p>${lang.name}</p>
                <sl-select name="lang-${lang.code}-action" value=${lang.activeAction.value} @change=${(e) => this.handleChangeAction(e.target.value, lang)}>
                  ${lang.orderedActions.map((action) => html`
                    <option value="${action.value}">${action.name}</option>
                  `)}
                </sl-select>
              </div>
              ${lang.locales ? this.renderLocales(lang) : nothing}
            </div>
        </div>
      </div>
      `)}
    `;
  }

  renderDetails() {
    return html`
      <div class="detail-cards">
        <div class="detail-card detail-card-sources">
          <p class="detail-card-heading">Sources</p>
          <p>${this.project.urls.length}</p>
        </div>
        ${this._detectedSource ? html`
          <div class="detail-card detail-card-source">
            <p class="detail-card-heading">Source</p>
            <p>${this._detectedSource.location}</p>
          </div>
        ` : nothing}
        <div class="detail-card detail-card-languages">
          <p class="detail-card-heading">Languages</p>
          <p>${this.langCount}</p>
        </div>
        ${this.localeCount > 0 ? html`
          <div class="detail-card detail-card-locales">
            <p class="detail-card-heading">Locales</p>
            <p>${this.localeCount}</p>
          </div>
        ` : nothing}
         ${this.translateCount > 0 ? html`
          <div class="detail-card detail-card-translate">
            <p class="detail-card-heading">Translate total</p>
            <p>${this.translateCount * this.project.urls.length}</p>
          </div>
        ` : nothing}
        ${this.localeCount > 0 ? html`
          <div class="detail-card detail-card-rollout">
            <p class="detail-card-heading">Rollout total</p>
            <p>${this.localeCount * this.project.urls.length}</p>
          </div>
        ` : nothing}
      </div>
    `;
  }

  /**
   * Renders the actions bar alone so config errors stay visible when the options can't load.
   * @returns {import('da-lit').TemplateResult} The actions template.
   */
  renderConfigErrors() {
    return html`
      <nx-loc-actions
        .project=${this._project}
        .message=${this._message}
        @action=${this.handleAction}>
      </nx-loc-actions>`;
  }

  render() {
    if (this._configErrors?.length) return this.renderConfigErrors();
    return html`
      ${this._siteConfig && html`
        <nx-loc-actions
          .project=${this._project}
          .message=${this._message}
          .nextDisabled=${this.serviceOptionsLoading}
          @action=${this.handleAction}>
        </nx-loc-actions>
        ${this.project.urls && this.renderDetails()}
        <p class="nx-loc-options-header">Options</p>
        <div class="nx-loc-options-panel">
          <div class="nx-loc-options-group">
            ${this.renderFieldgroup('Environment', 'translation.service.all.env')}
            ${this._serviceOptions?.map((option) => this.renderServiceOption(option)) ?? nothing}
            ${this._siteConfig['translation.service.supports.duedate'] ? this.renderDateField('Due date', 'project.due') : nothing}
            ${this.renderCustomOptions()}
          </div>
          <p class="nx-loc-options-panel-subhead">Conflict resolution</p>
          <div class="nx-loc-options-group">
            ${this.renderFieldgroup('On source sync', 'sync.conflict.behavior')}
            ${this.renderFieldgroup('On translation return', 'translate.conflict.behavior')}
            ${this.renderFieldgroup('On source copy', 'copy.conflict.behavior')}
            ${this.renderFieldgroup('On rollout', 'rollout.conflict.behavior')}
          </div>
        </div>
        ${this._siteLangs && this.renderLangList()}
      `}
    `;
  }
}

customElements.define('nx-loc-options', NxLocOptions);
