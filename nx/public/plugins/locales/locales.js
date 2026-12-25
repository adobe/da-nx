import { html, LitElement } from 'da-lit';
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import getStyle from '../../utils/styles.js';
import { setContext, getLangsAndLocales, getPage, copyPage, publishPages } from './index.js';

// NX Base
const nx = `${new URL(import.meta.url).origin}/nx`;

// Styles
const sl = await getStyle(`${nx}/public/sl/styles.css`);
const styles = await getStyle(import.meta.url);

class NxLocales extends LitElement {
  static properties = {
    _langs: { state: true },
    _locales: { state: true },
    _message: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [sl, styles];
    this.setup();
  }

  async setup() {
    const { message, langs, locales } = await getLangsAndLocales();
    if (message) {
      this._message = message;
      return;
    }
    this._langs = langs;
    this._locales = locales;
  }

  findInLang(langs) {
    return langs.find((item) => this.path.startsWith(`${item.location}/`));
  }

  flattenLocaleLangs() {
    return this._locales.reduce((acc, locale) => {
      acc.push(...locale.langs);
      return acc;
    }, []);
  }

  findCurrentLang() {
    let found = this.findInLang(this._langs);
    if (!found) {
      const flatLocaleLangs = this.flattenLocaleLangs();
      found = this.findInLang(flatLocaleLangs);
    }
    return found;
  }

  async handleOpen(lang) {
    const found = this.findCurrentLang();
    if (!found) return;

    const copyFromLocation = found.globalLocation || found.location;
    const copyFromPath = this.path.replace(found.location, copyFromLocation);
    const newPath = this.path.replace(found.location, lang.location);
    const newFullPath = `/${this.org}/${this.site}${newPath}`;
    this._message = undefined;
    try {
      const exists = await getPage(newFullPath);
      if (!exists) await copyPage(`/${this.org}/${this.site}${copyFromPath}`, newFullPath);
      this.actions.setHash(newFullPath);
    } catch (e) {
      this._message = { text: e.message, type: 'error' };
    }
  }

  getPublishMessage(pages) {
    const failed = pages.filter(({ status, missing }) => status !== 200 && !missing);
    if (failed.length) {
      const list = failed.map(({ path, status }) => `${path} (${status})`).join(', ');
      return { text: `There was an error publishing ${list}.`, type: 'error' };
    }
    if (pages.some(({ status }) => status === 200)) return undefined;
    return { text: 'There was nothing to publish.', type: 'error' };
  }

  async handlePublish(items) {
    this._message = { text: 'Publishing banner' };
    const found = this.findCurrentLang();
    const publishLangs = items[0].langs ? this.flattenLocaleLangs(items) : items;
    const pageList = publishLangs.map((lang) => ({ path: `${this.path.replace(found.location, lang.location)}` }));
    try {
      await publishPages(pageList);
      this._message = this.getPublishMessage(pageList);
    } catch (e) {
      this._message = { text: e.message, type: 'error' };
    }
  }

  renderLocaleLangs(langs) {
    return html`<div class="locale-lang-list-container">
      <ul class="locale-lang-group-list">
        ${langs.map((lang) => html`
          <li>
            <p>${lang.name}</p>
            <button @click=${() => this.handleOpen(lang)}>Edit</button>
          </li>
        `)}
      </ul>
    </div>`;
  }

  renderGroup(title, items) {
    return html`
      <div class="lang-group">
        <div class="lang-group-header">
          <p>${title}</p>
          <button @click=${() => this.handlePublish(items)}>Publish all</button>
        </div>
        <ul class="lang-group-list">${items.map((item) => html`
          <li class="lang-top-list-item">
            <p>${item.name}</p>
            ${item.langs ? this.renderLocaleLangs(item.langs) : html`<div class="lang-button"><button @click=${() => this.handleOpen(item)}>Edit</button></div>`}
          </li>`)}
        </ul>
      </div>
    `;
  }

  renderMessage() {
    const { text, type } = this._message;
    return type === 'error'
      ? html`<p class="error-message" role="alert">${text}</p>`
      : html`<div class="message"><p>${text}</p></div>`;
  }

  renderAll() {
    return html`
      ${this.renderGroup('Global languages', this._langs)}
      ${this.renderGroup('Locales', this._locales)}
    `;
  }

  render() {
    return html`
      ${this._message && this.renderMessage()}
      ${this._langs && this.renderAll()}
    `;
  }
}

customElements.define('nx-locales', NxLocales);

(async function init() {
  const { context, token, actions } = await DA_SDK;
  setContext({ ...context, token, fetch: actions.daFetch });

  const nxLocales = document.createElement('nx-locales');
  nxLocales.org = context.org;
  nxLocales.site = context.repo;
  nxLocales.path = context.path;
  nxLocales.actions = actions;

  document.body.append(nxLocales);
}());
