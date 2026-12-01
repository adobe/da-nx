import { LitElement, html, nothing } from 'da-lit';

import { hashChange, loadStyle } from '../../utils/utils.js';
import { fetchMarketplace, getInstallTarget } from '../marketplace/marketplace-utils.js';
import {
  isInstalled, addInstallRow, getInstallRow, loadInstallState, saveInstall,
} from '../marketplace/marketplace-install.js';
import {
  getReadmeSource,
  fetchReadme,
  renderReadme,
  preloadReadmeRenderer,
  fetchLastCommitDate,
  formatDate,
  toUrl,
} from '../marketplace/marketplace-readme.js';

const [buttonStyle, style] = await Promise.all([
  loadStyle(new URL('../../styles/buttons.css', import.meta.url).href),
  loadStyle(import.meta.url),
]);

const README_ERROR = 'Could not load the README.';

const normalizeHref = (value) => toUrl(value)?.href.replace(/\/$/, '');

const decode = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
};

// `?ext=<Doc Url>` (the hash holds the site); old links carried the Doc Url as hash.
export function getDocHref({ search, hash }) {
  const ext = new URLSearchParams(search).get('ext');
  if (ext) return ext;
  const legacy = hash?.replace(/^#/, '');
  return legacy && !legacy.startsWith('/') ? decode(legacy) : undefined;
}

// Only Doc Urls listed in the marketplace sheet are rendered, never an arbitrary url.
export function findItem({ items = [], docHref }) {
  const href = normalizeHref(docHref);
  if (!href) return undefined;
  return items.find((item) => (
    normalizeHref(item.docHref) === href && getReadmeSource(item.docHref)));
}

// `/marketplace/details` -> `/marketplace`
const getParentPath = (pathname) => pathname.replace(/\/[^/]*\/?$/, '') || '/';

const CHEVRON = html`<svg class="back-icon" viewBox="0 0 20 20" aria-hidden="true">
  <path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

const CHECK = html`<svg class="installed-icon" viewBox="0 0 20 20" aria-hidden="true">
  <path d="M4.5 10.5 8 14l7.5-8" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

class NxMarketplaceDetails extends LitElement {
  static properties = {
    _item: { state: true },
    _readme: { state: true },
    _updated: { state: true },
    _heroFailed: { state: true },
    _error: { state: true },
    _site: { state: true },
    _install: { state: true },
    _installing: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttonStyle, style];
    preloadReadmeRenderer().catch(() => {});
    this._ready = this._load();
    // The hash is the site (`#/org/site`); switching sites only changes the install state.
    this._unsubscribeHash = hashChange.subscribe((state) => {
      this._site = state?.org && state?.site ? state : undefined;
      this._loadInstall();
    });
  }

  disconnectedCallback() {
    this._unsubscribeHash?.();
    super.disconnectedCallback();
  }

  async _load() {
    const result = await fetchMarketplace({ origin: window.location.origin });
    if (result.error) {
      this._error = result.error;
      return;
    }

    const item = findItem({ items: result.items, docHref: getDocHref(window.location) });
    this._item = item ?? null;
    if (!item) return;

    const source = getReadmeSource(item.docHref);
    this._loadUpdated({ item, source });
    await this._loadReadme({ source });
  }

  // `_install` stays undefined (nothing shown) without a site or an install url.
  async _loadInstall() {
    this._install = undefined;
    await this._ready;
    const site = this._site;
    const target = this._item && getInstallTarget(this._item);
    if (!site || !target) return;
    const state = await loadInstallState(site);
    if (site !== this._site || state.error) return;
    this._install = { ...state, ...target, installed: isInstalled({ ...state, ...target }) };
  }

  async _onInstall() {
    const site = this._site;
    const { json, sheet } = this._install;
    const row = getInstallRow({ item: this._item, sheet });
    const updated = addInstallRow({ json, sheet, row });
    this._installing = true;
    const result = await saveInstall({ ...site, json: updated });
    this._installing = false;
    if (site !== this._site) return;
    const { showToast, VARIANT_ERROR } = await import('../shared/toast/toast.js');
    if (result.error) {
      showToast({ text: result.error, variant: VARIANT_ERROR });
      return;
    }
    // Trust what was just saved rather than re-reading a config that may not be updated yet.
    this._install = { ...this._install, json: updated, installed: true };
    showToast({ text: `${this._item.title} was installed on ${site.site}.` });
  }

  async _loadUpdated({ item, source }) {
    const { date } = await fetchLastCommitDate(source);
    this._updated = formatDate(date) ?? formatDate(item.date) ?? null;
  }

  async _loadReadme({ source }) {
    const readme = await fetchReadme(source);
    if (readme.error) {
      this._error = README_ERROR;
      return;
    }
    const fragment = await renderReadme({ text: readme.text, ...source }).catch(() => undefined);
    if (!fragment) {
      this._error = README_ERROR;
      return;
    }
    this._readme = [...fragment.childNodes];
  }

  _renderBack() {
    const href = `${getParentPath(window.location.pathname)}${this._site ? `#${this._site.fullpath}` : ''}`;
    return html`<a class="back" href=${href}>${CHEVRON}Back</a>`;
  }

  _hasHero({ imageHref }) {
    return Boolean(imageHref) && !this._heroFailed;
  }

  _renderHero({ imageHref }) {
    return html`<img
      class="hero"
      src=${imageHref}
      alt=""
      @error=${() => { this._heroFailed = true; }}
    />`;
  }

  _renderMeta(item) {
    const rows = [
      ['Created by', getReadmeSource(item.docHref)?.owner],
      ['Category', item.category],
      ['Updated', this._updated],
    ].filter(([, value]) => value);
    return html`
      <dl class="meta">
        ${rows.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}
      </dl>
    `;
  }

  _renderInstall() {
    const { installed, canWrite } = this._install ?? {};
    if (!canWrite || installed) return nothing;
    return html`<button
      type="button"
      class="nx-btn-accent"
      ?disabled=${this._installing}
      @click=${this._onInstall}
    >Install</button>`;
  }

  _renderHeader(item) {
    return html`
      <div class="header ${this._hasHero(item) ? '' : 'no-hero'}">
        ${this._hasHero(item) ? this._renderHero(item) : nothing}
        <div class="info">
          <h1>${item.title}</h1>
          ${this._install?.installed ? html`<p class="installed">${CHECK}Installed</p>` : nothing}
          ${item.status ? html`<p class="status">${item.status}</p>` : nothing}
          ${item.description ? html`<p class="description">${item.description}</p>` : nothing}
          <div class="actions">
            ${this._renderInstall()}
            <a
              class="action nx-btn-outline"
              href=${item.docHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="View ${item.title} on GitHub (opens in a new tab)"
            >View on GitHub</a>
          </div>
          ${this._renderMeta(item)}
        </div>
      </div>
    `;
  }

  _renderSkeleton() {
    return html`
      <div class="header skeleton" aria-hidden="true">
        <span class="hero"></span>
        <div class="info">
          <span class="skeleton-bar"></span>
          <span class="skeleton-bar"></span>
        </div>
      </div>
      ${this._renderReadmeSkeleton()}
    `;
  }

  _renderReadmeSkeleton() {
    return html`
      <div class="readme-skeleton" aria-busy="true">
        ${[0, 1, 2, 3].map(() => html`<span class="skeleton-bar"></span>`)}
      </div>
    `;
  }

  _renderBody() {
    if (this._item === null) return html`<p class="error">Extension not found.</p>`;
    if (this._item === undefined) {
      return this._error ? html`<p class="error">${this._error}</p>` : this._renderSkeleton();
    }
    return html`
      ${this._renderHeader(this._item)}
      ${this._error ? html`<p class="error">${this._error}</p>` : nothing}
      ${this._readme ? html`<article class="readme">${this._readme}</article>` : nothing}
      ${!this._readme && !this._error ? this._renderReadmeSkeleton() : nothing}
    `;
  }

  render() {
    return html`${this._renderBack()}${this._renderBody()}`;
  }
}

customElements.define('nx-marketplace-details', NxMarketplaceDetails);

export default function init(el) {
  el.style.display = 'contents';
  el.replaceChildren(document.createElement('nx-marketplace-details'));
}
