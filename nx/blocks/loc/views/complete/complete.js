import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, loadScript } from '../../../../../nx2/utils/utils.js';
import { getCompletedPages } from './pages.js';

const style = await loadStyle(import.meta.url);

let makeConfetti;

const ACTION_LABELS = {
  translate: 'Translated',
  copy: 'Copied',
  rollout: 'Rolled out',
};

class NxLocComplete extends LitElement {
  static properties = {
    project: { attribute: false },
    _openGroups: { state: true },
  };

  get _groups() {
    return getCompletedPages(this.project);
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this.loadConfetti();
  }

  async loadConfetti() {
    if (window.confetti) {
      makeConfetti();
      return;
    }
    await loadScript(`${import.meta.url.replace('complete.js', 'confetti.js')}`);
    makeConfetti = (await import('./index.js')).default;
    makeConfetti();
  }

  handleToggle(e, id) {
    const open = new Set(this._openGroups);
    if (e.target.open) open.add(id);
    else open.delete(id);
    this._openGroups = open;
  }

  handleClick() {
    window.location.hash = `/dashboard/${this.project.org}/${this.project.site}`;
  }

  renderPage(path) {
    const sitePrefix = `/${this.project.org}/${this.project.site}`;
    return html`
      <li class="page">
        <p class="page-path">${path.replace(sitePrefix, '')}</p>
        <nx-loc-url-details .path=${path}></nx-loc-url-details>
      </li>`;
  }

  renderGroup(group) {
    const {
      id, name, location, action, saved, pages,
    } = group;
    const isOpen = this._openGroups?.has(id);
    const count = saved !== undefined && saved < pages.length
      ? `${saved} of ${pages.length} saved`
      : `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`;
    return html`
      <details class="page-group" @toggle=${(e) => this.handleToggle(e, id)}>
        <summary>
          <span class="group-name">${name}</span>
          <span class="group-location">${location}</span>
          <span class="group-action">${ACTION_LABELS[action]}</span>
          <span class="group-count">${count}</span>
        </summary>
        ${isOpen ? html`<ul>${pages.map((path) => this.renderPage(path))}</ul>` : nothing}
      </details>`;
  }

  renderPages() {
    const groups = this._groups;
    if (!groups.length) return nothing;
    return html`
      <section class="pages">
        <h2>Pages</h2>
        ${groups.map((group) => this.renderGroup(group))}
      </section>`;
  }

  render() {
    return html`
      <div class="inner">
        <svg viewBox="0 0 20 20"><use href="/img/icons/s2-icon-emoji-20-n.svg#icon" /></svg>
        <h1>You're all done!</h1>
        <sl-button @click=${this.handleClick} class="accent">Go to dashboard</sl-button>
      </div>
      ${this.renderPages()}
    `;
  }
}

customElements.define('nx-loc-complete', NxLocComplete);
