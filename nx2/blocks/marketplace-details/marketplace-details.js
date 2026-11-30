import { LitElement, html, nothing } from 'da-lit';

import { loadStyle } from '../../utils/utils.js';
import { fetchMarketplace } from '../marketplace/marketplace-utils.js';
import {
  getReadmeSource, fetchReadme, renderReadme, preloadReadmeRenderer,
} from '../marketplace/marketplace-readme.js';

const [buttonStyle, style] = await Promise.all([
  loadStyle(new URL('../../styles/buttons.css', import.meta.url).href),
  loadStyle(import.meta.url),
]);

const NEW_TAB = '(opens in a new tab)';

const normalizeHref = (value) => {
  try {
    return new URL(value).href.replace(/\/$/, '');
  } catch {
    return undefined;
  }
};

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

class NxMarketplaceDetails extends LitElement {
  static properties = {
    _item: { state: true },
    _readme: { state: true },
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
    this._error = undefined;
    this._iconFailed = false;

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
    const readme = await fetchReadme(source);
    if (isStale()) return;
    if (readme.error) {
      this._error = 'Could not load the README.';
      return;
    }
    const fragment = await renderReadme({ text: readme.text, ...source }).catch(() => undefined);
    if (isStale()) return;
    if (!fragment) {
      this._error = 'Could not load the README.';
      return;
    }
    this._readme = [...fragment.childNodes];
  }

  _onIconError() {
    this._iconFailed = true;
    this.requestUpdate();
  }

  _renderIcon({ iconHref }) {
    if (iconHref && !this._iconFailed) {
      return html`<img class="item-icon" src=${iconHref} alt="" @error=${this._onIconError} />`;
    }
    return html`<span class="item-icon placeholder" aria-hidden="true"></span>`;
  }

  _renderBack() {
    return html`<a class="back" href=${getParentPath(window.location.pathname)}>Back to Marketplace</a>`;
  }

  _renderHeader(item) {
    return html`
      <header class="header">
        ${this._renderIcon(item)}
        <div class="content">
          <h1>${item.title}</h1>
          ${item.description ? html`<p>${item.description}</p>` : nothing}
        </div>
        <div class="header-actions">
          ${item.tryHref ? html`<a
            class="item-action nx-btn-primary"
            href=${item.tryHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Try out: ${item.title} ${NEW_TAB}"
          >Try out</a>` : nothing}
          <a
            class="item-action nx-btn-primary"
            href=${item.docHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View ${item.title} on GitHub ${NEW_TAB}"
          >View on GitHub</a>
        </div>
      </header>
    `;
  }

  _renderSkeleton() {
    return html`
      <div class="header skeleton" aria-hidden="true">
        <span class="item-icon"></span>
        <div class="content">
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
