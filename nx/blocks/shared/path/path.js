import { html, LitElement, nothing } from 'da-lit';
import { loadStyle } from '../../../../nx2/utils/utils.js';

const style = await loadStyle(import.meta.url);

const DEFAULT_ERROR = 'Not a valid path. Please use /org/site.';

class NxPath extends LitElement {
  static properties = {
    label: { type: String },
    suggestions: { attribute: false },
    _path: { state: true },
    _error: { state: true },
    _suggestionsOpen: { state: true },
    _filterSuggestions: { state: true },
    _activeSuggestion: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];

    // Get the initial path
    this.getDetails();

    // Capture hash changes
    const getDetails = this.getDetails.bind(this);
    window.addEventListener('hashchange', getDetails);
  }

  handleDetails(details) {
    const opts = { detail: details, bubbles: true, composed: true };
    const event = new CustomEvent('details', opts);
    this.dispatchEvent(event);
  }

  getDetails() {
    const path = window.location.hash?.replace('#', '');
    this._path = path;

    if (!path.startsWith('/')) {
      // There's something, but malformed
      if (path) this._error = DEFAULT_ERROR;
      this.handleDetails({});
      return;
    }

    // Clear any existing error
    this._error = undefined;

    const [org, site] = path.substring(1).split('/');
    this.handleDetails({ org, site });
  }

  setPath(e) {
    e.preventDefault();

    const formData = new FormData(e.target.closest('form'));
    const { path } = Object.fromEntries(formData.entries());
    const org = path?.split('/')[1];
    if (!org) {
      this._error = DEFAULT_ERROR;
      return;
    }
    window.location.hash = path;
  }

  handlePathInput({ target }) {
    this._path = target.value;
    this._error = undefined;
    this._filterSuggestions = true;
    this._activeSuggestion = -1;
    this._suggestionsOpen = true;
    this.dispatchPathChange();
  }

  dispatchPathChange() {
    this.dispatchEvent(new CustomEvent('path-change', {
      detail: { value: this._path },
      bubbles: true,
      composed: true,
    }));
  }

  selectSuggestion(suggestion) {
    this._path = suggestion;
    this._suggestionsOpen = false;
    this._filterSuggestions = false;
    this._activeSuggestion = -1;
    this._error = undefined;
    this.dispatchPathChange();
  }

  get filteredSuggestions() {
    const suggestions = this.suggestions ?? [];
    if (!this._filterSuggestions) return suggestions;
    const query = this._path?.trim().toLowerCase();
    return query
      ? suggestions.filter((suggestion) => suggestion.toLowerCase().includes(query))
      : suggestions;
  }

  handlePathFocus() {
    this._filterSuggestions = false;
    this._activeSuggestion = -1;
    this._suggestionsOpen = true;
  }

  handlePathBlur() {
    this._suggestionsOpen = false;
    this._activeSuggestion = -1;
  }

  handlePathKeydown(event) {
    const options = this.filteredSuggestions;
    if (event.key === 'Escape') {
      this._suggestionsOpen = false;
      this._activeSuggestion = -1;
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!options.length) return;
      event.preventDefault();
      this._suggestionsOpen = true;
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const current = this._activeSuggestion ?? -1;
      if (current < 0) this._activeSuggestion = direction > 0 ? 0 : options.length - 1;
      else this._activeSuggestion = (current + direction + options.length) % options.length;
      return;
    }
    if (event.key === 'Enter' && this._suggestionsOpen && this._activeSuggestion >= 0) {
      event.preventDefault();
      this.selectSuggestion(options[this._activeSuggestion]);
    }
  }

  render() {
    return html`
      <form class="nx-path-form" @submit=${this.setPath}>
        ${this.suggestions?.length ? html`
          <div class="nx-path-input-wrapper">
            <input
              class="nx-path-input ${this._error ? 'has-error' : ''}"
              type="text"
              name="path"
              placeholder="/geometrixx/outdoors"
              .value=${this._path || ''}
              @input=${this.handlePathInput}
              @focus=${this.handlePathFocus}
              @blur=${this.handlePathBlur}
              @keydown=${this.handlePathKeydown}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded=${this._suggestionsOpen && this.filteredSuggestions.length ? 'true' : 'false'}
              aria-controls="nx-path-suggestions"
              aria-activedescendant=${this._activeSuggestion >= 0 ? `nx-path-option-${this._activeSuggestion}` : nothing}
              aria-invalid=${this._error ? 'true' : 'false'}
              aria-describedby=${this._error ? 'nx-path-error' : nothing}>
            ${this._suggestionsOpen && this.filteredSuggestions.length ? html`
              <div class="nx-path-suggestions">
                <p class="nx-path-suggestions-heading">Recent sites</p>
                <ul id="nx-path-suggestions" role="listbox">
                  ${this.filteredSuggestions.map((suggestion, index) => html`
                    <li role="presentation">
                      <button
                        id="nx-path-option-${index}"
                        type="button"
                        role="option"
                        aria-selected=${this._activeSuggestion === index ? 'true' : 'false'}
                        @mousedown=${(event) => event.preventDefault()}
                        @mouseenter=${() => { this._activeSuggestion = index; }}
                        @click=${() => this.selectSuggestion(suggestion)}>
                        ${suggestion}
                      </button>
                    </li>
                  `)}
                </ul>
              </div>
            ` : nothing}
            ${this._error ? html`<p id="nx-path-error" class="nx-path-error" role="alert">${this._error}</p>` : nothing}
          </div>
        ` : html`<sl-input
            type="text"
            name="path"
            placeholder="/geometrixx/outdoors"
            .value="${this._path || ''}"
            @input=${this.handlePathInput}
            error=${this._error || nothing}>
          </sl-input>`}
        <sl-button class="primary outline" @click=${this.setPath}>${this.label}</sl-button>
      </form>
    `;
  }
}

customElements.define('nx-path', NxPath);
