import { LitElement, html, nothing } from 'da-lit';

import { getConfig } from '../../scripts/nx.js';
import { loadStyle } from '../../utils/utils.js';
import { fetchMarketplace } from '../marketplace/marketplace-utils.js';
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
const { codeBase } = getConfig();

const normalizeHref = (value) => toUrl(value)?.href.replace(/\/$/, '');

const decodeHash = (hash = '') => {
  try {
    return decodeURIComponent(hash.replace(/^#/, ''));
  } catch {
    return undefined;
  }
};

// Only Doc Urls listed in the marketplace sheet are rendered, never an arbitrary hash url.
export function findItemByHash({ items = [], hash }) {
  const href = normalizeHref(decodeHash(hash));
  if (!href) return undefined;
  return items.find(({ docHref }) => (
    normalizeHref(docHref) === href && getReadmeSource(docHref)));
}

// `/marketplace/details` -> `/marketplace`
const getParentPath = (pathname) => pathname.replace(/\/[^/]*\/?$/, '') || '/';

const CHEVRON = html`<svg class="back-icon" viewBox="0 0 20 20" aria-hidden="true">
  <path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

class NxMarketplaceDetails extends LitElement {
  static properties = {
    _item: { state: true },
    _readme: { state: true },
    _updated: { state: true },
    _heroFailed: { state: true },
    _error: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttonStyle, style];
    preloadReadmeRenderer().catch(() => {});
    this._onHashChange ??= () => this._load();
    window.addEventListener('hashchange', this._onHashChange);
    this._load();
  }

  disconnectedCallback() {
    window.removeEventListener('hashchange', this._onHashChange);
    super.disconnectedCallback();
  }

  async _load() {
    const { hash } = window.location;
    const isStale = () => hash !== window.location.hash;
    this._item = undefined;
    this._readme = undefined;
    this._updated = undefined;
    this._heroFailed = false;
    this._error = undefined;

    const result = await fetchMarketplace({ origin: window.location.origin });
    if (isStale()) return;
    if (result.error) {
      this._error = result.error;
      return;
    }

    const item = findItemByHash({ items: result.items, hash });
    this._item = item ?? null;
    if (!item) return;

    const source = getReadmeSource(item.docHref);
    this._loadUpdated({ item, source, isStale });
    await this._loadReadme({ source, isStale });
  }

  async _loadUpdated({ item, source, isStale }) {
    const { date } = await fetchLastCommitDate(source);
    if (isStale()) return;
    this._updated = formatDate(date) ?? formatDate(item.date) ?? null;
  }

  async _loadReadme({ source, isStale }) {
    const readme = await fetchReadme(source);
    if (isStale()) return;
    if (readme.error) {
      this._error = README_ERROR;
      return;
    }
    const fragment = await renderReadme({ text: readme.text, ...source }).catch(() => undefined);
    if (isStale()) return;
    if (!fragment) {
      this._error = README_ERROR;
      return;
    }
    this._readme = [...fragment.childNodes];
  }

  _renderBack() {
    return html`<a class="back" href=${getParentPath(window.location.pathname)}>${CHEVRON}Back</a>`;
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

  _renderHeader(item) {
    return html`
      <div class="header ${this._hasHero(item) ? '' : 'no-hero'}">
        ${this._hasHero(item) ? this._renderHero(item) : nothing}
        <div class="info">
          <h1>${item.title}</h1>
          ${item.status ? html`<p class="status">${item.status}</p>` : nothing}
          ${item.owner?.toLowerCase() === 'adobe' ? html`
            <p class="byline">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <use href="${codeBase}/img/icons/s2-icon-byadobe-20-n.svg#icon" width="100%" height="100%"></use>
              </svg>
              <span class="byline-text">By Adobe</span>
            </p>
          ` : nothing}
          ${item.description ? html`<p class="description">${item.description}</p>` : nothing}
          <div class="actions">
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
