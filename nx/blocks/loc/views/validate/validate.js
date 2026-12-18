import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../../../nx2/scripts/nx.js';
import { Queue } from '../../../../../nx2/public/utils/tree.js';

import {
  createSnapshotPrefix,
  fetchConfig,
  findDuplicateBasePaths,
  getProjectBasePath,
  getSourceLocations,
  isSourceDetectEnabled,
  resolveSourceLang,
} from '../../utils/utils.js';
import { getFragmentUrls, isRelativeHref } from './validate-utils.js';
import { MAX_CONCURRENT_READS } from '../../project/index.js';
import { getSource } from '../../utils/source.js';

const style = await loadStyle(import.meta.url);

const DA_LIVE = 'https://da.live';

class NxLocValidate extends LitElement {
  static properties = {
    project: { attribute: false },
    message: { attribute: false },
    _org: { state: true },
    _site: { state: true },
    _snapshot: { state: true },
    _urls: { state: true },
    _configSheet: { state: true },
    _message: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this.setupProject();
  }

  update(props) {
    // Allow the parent to pass or clear a message
    if (props.has('message')) this._message = this.message;
    super.update();
  }

  setupProject() {
    const { org, site, snapshot, urls } = this.project;

    this._org = org;
    this._site = site;
    this._snapshot = snapshot;
    this._urls = urls.map((url) => new URL(url.suppliedPath, this.origin));

    this.checkUrls();
  }

  async findConfigValue(key) {
    if (!this._configSheet) {
      const sheet = await fetchConfig(this._org, this._site);
      if (sheet.loadError) throw new Error(sheet.loadError);
      this._configSheet = sheet;
    }

    const foundRow = this._configSheet.config.data.find((row) => row.key === key);

    return foundRow?.value;
  }

  async getOriginMatches() {
    const value = await this.findConfigValue('source.fragment.hostnames');

    return value?.split(',').map((role) => `https://${role.trim()}`) || [];
  }

  checkDomain(href) {
    if (isRelativeHref(href)) return true;
    return [...this._originMatches, this.subOrigin].some((origin) => href?.startsWith(origin));
  }

  async findFragments(text, pageUrl) {
    const fragmentUrls = getFragmentUrls(text);

    const fragments = fragmentUrls.reduce((acc, href) => {
      const include = this.checkDomain(href);

      // Don't add any off-origin fragments
      if (!include) return acc;

      // Convert href to current project origin
      let url;
      try {
        const base = isRelativeHref(href) && pageUrl ? pageUrl.href : this.origin;
        const resolved = new URL(href.trim(), base);
        url = new URL(`${resolved.pathname}${resolved.search}${resolved.hash}`, this.origin);
      } catch (e) {
        return acc;
      }

      // Combine what already exists with what we're currently iterating through
      const currentUrls = [...this._urls, ...acc];

      // Check if its already in our URL list
      const found = currentUrls.some((existingUrl) => existingUrl.pathname === url.pathname);
      if (!found) acc.push(url);

      return acc;
    }, []);

    this._urls.push(...fragments);
  }

  async checkUrl(url) {
    let { pathname } = url;
    pathname = pathname.endsWith('/') ? `${pathname}index` : pathname;
    const isSheet = pathname.endsWith('.json');
    const extPath = isSheet ? pathname : `${pathname}.html`;
    const snapshotUrlFragment = createSnapshotPrefix(this._snapshot);
    const resp = await getSource(`/${this._org}/${this._site}${snapshotUrlFragment}${extPath}`)
      .catch((error) => ({ error }));
    if (resp.error) this._message = { type: 'error', text: resp.error.message };
    const ok = resp.status === 200;
    url.status = ok ? 'ready' : `error - ${resp.error ? 'no answer' : 'not found'}`;
    url.checked = ok;
    url.sheet = isSheet;
    url.extPath = extPath;
    url.fragment = url.pathname.includes('/fragments/');
    url.daEdit = `${DA_LIVE}/edit#/${this._org}/${this._site}${snapshotUrlFragment}${url.pathname}`;
    if (ok) await this.findFragments(await resp.text(), url);
    this.requestUpdate();
  }

  async checkUrls() {
    // See if there are any additional
    // origins to match fragments against
    try {
      this._originMatches = await this.getOriginMatches();
    } catch (error) {
      this._configError = {
        type: 'error',
        text: `${error.message}. Reload the page to try again.`,
      };
      this._message = this._configError;
      return;
    }

    const checkUrl = this.checkUrl.bind(this);

    const queue = new Queue(checkUrl, MAX_CONCURRENT_READS, (url, error) => {
      url.status = `error - ${error.message}`;
      url.checked = false;
      this.requestUpdate();
    });

    let notChecked;
    while (!notChecked || notChecked.length > 0) {
      notChecked = this._urls.filter((url) => !url.status);

      await Promise.all(notChecked.map((url) => queue.push(url)));

      notChecked = this._urls.filter((url) => !url.status);
    }

    await this.updateSourceMessage();
  }

  async detectSource() {
    const enabled = isSourceDetectEnabled(await this.findConfigValue('source.language.detect'));
    if (!enabled) return {};

    const langs = this._configSheet.languages?.data || [];
    const configured = await this.findConfigValue('source.language');
    const found = langs.find((row) => row.name === configured);
    const defaultSourceLang = found
      && { name: found.name, code: found.code, location: found.location };
    const urls = this._urls.filter((url) => url.checked).map((url) => url.pathname);

    return resolveSourceLang({ langs, urls, defaultSourceLang });
  }

  async updateSourceMessage() {
    const { error } = await this.detectSource();
    if (error) {
      this._sourceError = error;
      this._message = { type: 'error', text: error };
    } else if (this._sourceError) {
      if (this._message?.text === this._sourceError) this._message = undefined;
      this._sourceError = undefined;
    }
  }

  async getSourcePrefix(detected = {}) {
    if (detected.detected) return detected.sourceLang.location;

    const sourceLang = await this.findConfigValue('source.language');
    if (!sourceLang) return undefined;
    const foundLang = this._configSheet.languages.data.find((row) => row.name === sourceLang);
    if (!foundLang) return undefined;
    return foundLang.location;
  }

  async getUpdates() {
    if (this._configError) return { message: this._configError };
    const checked = this._urls.filter((url) => url.checked);
    if (checked.some((url) => (url.status === 'error'))) {
      return { message: { type: 'error', text: 'Uncheck error URLs below.' } };
    }
    if (checked.length < 1) {
      return { message: { type: 'error', text: 'Please select at least one URL.' } };
    }

    const detected = await this.detectSource();
    if (detected.error) return { message: { type: 'error', text: detected.error } };

    const defaultLocation = await this.getSourcePrefix(detected);
    const sourceLocations = getSourceLocations({
      options: { 'source.language': { location: defaultLocation } },
      langs: this._configSheet?.languages?.data,
    });
    const urls = checked.map((url) => {
      const aemBasePath = getProjectBasePath({
        path: url.pathname,
        defaultLocation,
        sourceLocations,
      });
      return {
        basePath: aemBasePath,
        suppliedPath: url.pathname,
        checked: url.checked,
      };
    });

    const duplicates = findDuplicateBasePaths({ urls });
    if (duplicates.length) {
      const conflicts = duplicates.map((paths) => paths.join(', ')).join('; ');
      return { message: { type: 'error', text: `Multiple URLs resolve to the same base path. Remove one: ${conflicts}` } };
    }

    const detectedSource = detected.detected ? detected.sourceLang : null;

    return { updates: { urls, sourceLocations, detectedSource } };
  }

  async handleAction(e) {
    const { view } = e.detail;
    const { message, updates } = await this.getUpdates();
    if (message) {
      this._message = message;
      return;
    }
    const data = { view, ...updates };
    const opts = { detail: { data }, bubbles: true, composed: true };
    const event = new CustomEvent('action', opts);
    this.dispatchEvent(event);
  }

  handleChanged(url) {
    if (!this._configSheet) return;
    url.checked = !url.checked;
    this._urls = [...this._urls];
    this.updateSourceMessage();
  }

  get notReady() {
    const checked = this._urls?.filter((url) => url.checked);
    if (!checked.length) return true;
    return checked.some((url) => url.status !== 'ready');
  }

  get originPrefix() {
    return `https://${this.project.snapshot ? `${this.project.snapshot}--` : ''}main`;
  }

  get origin() {
    return `${this.originPrefix}--${this.project.site}--${this.project.org}.aem.${this.project.snapshot ? 'reviews' : 'page'}`;
  }

  get subOrigin() {
    return `${this.originPrefix}--${this.project.site}--${this.project.org}`;
  }

  render() {
    if (!this._urls) return nothing;

    return html`
      <nx-loc-actions
        .project=${this.project}
        .message=${this._message}
        @action=${this.handleAction}>
      </nx-loc-actions>
      ${this._urls ? html`
        <div class="details">
          <div class="detail-card detail-card-pages">
            <p>Docs</p>
            <p>${this._urls.filter((url) => !url.fragment).length}</p>
          </div>
          <div class="detail-card detail-card-fragments">
            <p>Fragments</p>
            <p>${this._urls.filter((url) => url.fragment).length}</p>
          </div>
          <div class="detail-card detail-card-sheets">
            <p>Sheets</p>
            <p>${this._urls.filter((url) => url.sheet).length}</p>
          </div>
          <div class="detail-card detail-card-errors">
            <p>Errors</p>
            <p>${this._urls.filter((url) => url.status === 'error').length}</p>
          </div>
          <div class="detail-card detail-card-size">
            <p>Selected</p>
            <p>${this._urls.filter((url) => url.checked).length}</p>
          </div>
        </div>
      ` : nothing}
      <ul>
        ${this._urls ? this._urls.map((url) => html`
          <li>
            <div class="checkbox-wrapper">
              <input type="checkbox" .checked=${url.checked} ?disabled=${!this._configSheet} @change=${() => this.handleChanged(url)} />
            </div>
            <a href=${url.daEdit} class="path" target="_blank">${url.pathname}</a>
            <div class="status status-${url.status}">${url.status}</div>
          </li>
        `) : nothing}
      </ul>
    `;
  }
}

customElements.define('nx-loc-validate', NxLocValidate);
