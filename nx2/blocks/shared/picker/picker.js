import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../utils/utils.js';
import { getConfig } from '../../../scripts/nx.js';
import '../popover/popover.js';
import { listKeydown } from '../utils/list-nav.js';

const styles = await loadStyle(import.meta.url);
const { codeBase } = getConfig();
const CHEVRON_HREF = `${codeBase}/img/icons/s2-icon-chevronleft-10-n.svg#icon`;

// todo: replace with s2 icon once tools PR is merged
const CHECKMARK = html`<svg class="picker-check" viewBox="0 0 20 20" fill="none" aria-hidden="true">
  <path d="M4 10l4.5 4.5L16 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

class NxPicker extends LitElement {
  static properties = {
    items: { attribute: false },
    value: {},
    multiple: { type: Boolean, reflect: true },
    values: { attribute: false },
    /**
     * Non-empty string shown on the trigger instead of the label from `items` for `value`.
     * Set to '' to use the normal label lookup again.
     */
    labelOverride: { type: String },
    placeholder: { type: String },
    _active: { state: true },
    ignoreFocus: { attribute: true },
    size: { type: String, reflect: true },
    variant: { type: String, reflect: true },
    checkPosition: { type: String, attribute: 'check-position', reflect: true },
  };

  constructor() {
    super();
    this.size = 's';
  }

  get _popover() { return this.shadowRoot.querySelector('nx-popover'); }

  get _button() { return this.shadowRoot.querySelector('.picker-trigger'); }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
  }

  updated(changed) {
    if (changed.has('variant') && this.variant !== 'field') this._popover.style.width = '';
  }

  get open() { return this._popover?.open ?? false; }

  _isSelected(item) {
    return this.multiple ? !!this.values?.includes(item.value) : item.value === this.value;
  }

  get _selectedItems() {
    return this.items?.filter((i) => !i.divider && !i.section && this._isSelected(i)) ?? [];
  }

  get _selectedItem() {
    return this._selectedItems[0];
  }

  get _triggerLabel() {
    const o = this.labelOverride;
    if (typeof o === 'string' && o.length > 0) return o;
    if (this.multiple) {
      const labels = this._selectedItems.map((i) => i.label).filter(Boolean);
      return labels.length ? labels.join(', ') : (this.placeholder ?? '');
    }
    if (this._selectedItem) return this._selectedItem.label ?? '';
    return this.placeholder ?? '';
  }

  _syncPopoverWidth() {
    const width = getComputedStyle(this).getPropertyValue('--nx-picker-menu-width').trim();
    this._popover.style.width = width || (this.variant === 'field'
      ? `${this._button.getBoundingClientRect().width}px`
      : '');
  }

  focus(options) { this._button?.focus(options); }

  show() {
    this._syncPopoverWidth();
    this._popover?.show({
      anchor: this._button,
      placement: this.getAttribute('placement') ?? 'below',
    });
    this._button?.setAttribute('aria-expanded', 'true');
  }

  close() { this._popover?.close(); }

  _toggle() {
    if (this.open) {
      this.close();
      return;
    }
    this.show();
  }

  _onClose(e) {
    e.stopPropagation();
    if (this._popover?.contains(this.shadowRoot.activeElement)) this._button?.focus();
    this._button?.toggleAttribute('data-active', false);
    this._button?.setAttribute('aria-expanded', 'false');
  }

  _onPopoverToggle(e) {
    if (e.newState !== 'open') return;
    const selectable = this.items?.filter((i) => !i.divider && !i.section) ?? [];
    const first = this.multiple
      ? selectable.find((i) => this._isSelected(i))
      : selectable.find((i) => i.value === this.value);
    this._active = first ? first.value : (selectable[0]?.value ?? this.value);
    this.updateComplete.then(() => requestAnimationFrame(() => {
      if (!this.open || !this.isConnected) return;
      const key = String(this._active ?? '');
      const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key.replace(/"/g, '\\"');
      if (!this.ignoreFocus) this.shadowRoot.querySelector(`[data-value="${esc}"]`)?.focus();
    }));
  }

  _select(item) {
    this.value = item.value;
    this.close();
    this.dispatchEvent(new CustomEvent('change', { detail: { value: item.value }, bubbles: true, composed: true }));
  }

  _toggleValue(item) {
    const current = this.values ?? [];
    this.values = current.includes(item.value)
      ? current.filter((v) => v !== item.value)
      : [...current, item.value];
    this.dispatchEvent(new CustomEvent('change', {
      detail: {
        value: item.value,
        values: this.values,
        selected: this.values.includes(item.value),
      },
      bubbles: true,
      composed: true,
    }));
  }

  handleKey(key) {
    return listKeydown(key, {
      items: this.items,
      active: this._active,
      itemKey: 'value',
      shadowRoot: this.shadowRoot,
      setActive: (val) => { this._active = val; },
      onSelect: (item) => this._handleItemActivated(item),
      onClose: () => this.close(),
      focusActiveItem: !this.ignoreFocus,
    });
  }

  _handleItemActivated(item) {
    if (!item) return;
    if (item.action) {
      this.close();
      this.dispatchEvent(new CustomEvent('change', { detail: { value: item.value }, bubbles: true, composed: true }));
      return;
    }
    if (this.multiple) {
      this._toggleValue(item);
      return;
    }
    this._select(item);
  }

  _onTriggerKeydown(e) {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !this.open) {
      e.preventDefault();
      this.show();
    }
  }

  _onKeydown(e) {
    const handled = this.handleKey(e.key);
    if (handled) e.preventDefault();
  }

  _renderSwatch(swatch) {
    if (!swatch) return nothing;
    return html`<span class="picker-swatch" style="background:${swatch}" aria-hidden="true"></span>`;
  }

  _renderItem(item) {
    if (item.section) {
      return html`<li class="picker-section" role="presentation"><span>${item.section}</span></li>`;
    }
    if (item.divider) return html`<li role="separator"><hr class="picker-divider"></li>`;
    if (!item.label || item.value === undefined) return nothing;

    const selected = this._isSelected(item);
    const active = item.value === this._active;

    return html`
      <li role="none">
        <button
          role="option"
          aria-selected=${selected}
          data-value=${item.value}
          class="picker-item ${active ? 'picker-item-active' : ''}"
          type="button"
          aria-label=${item.ariaLabel ?? (item.description ? `${item.label}, ${item.description}` : item.label)}
          @click=${() => this._handleItemActivated(item)}
          @mouseenter=${() => { this._active = item.value; }}
          @focus=${() => { this._active = item.value; }}
        >
          ${this.checkPosition === 'start' && !item.action ? html`
            <span class="picker-check-slot" aria-hidden="true">${selected ? CHECKMARK : nothing}</span>` : nothing}
          ${this._renderSwatch(item.swatch)}
          <span class="picker-item-label">
            ${item.label}
            ${item.description ? html`<span class="picker-item-description">${item.description}</span>` : nothing}
          </span>
          ${item.trailingIcon ? html`
            <svg class="picker-open-in-icon" viewBox="0 0 20 20" aria-hidden="true">
              <use href="${item.trailingIcon}#icon"></use>
            </svg>` : nothing}
          ${selected && this.checkPosition !== 'start' ? CHECKMARK : nothing}
        </button>
      </li>
    `;
  }

  render() {
    return html`
      <button
        class="picker-trigger"
        type="button"
        aria-haspopup="listbox"
        aria-expanded="false"
        @click=${this._toggle}
        @keydown=${this._onTriggerKeydown}
      >
        <span class="picker-trigger-content">
          ${this.multiple ? nothing : this._renderSwatch(this._selectedItem?.swatch)}
          <span class="picker-trigger-label" part="label">${this._triggerLabel}</span>
        </span>
        <svg class="picker-chevron" viewBox="0 0 10 10" aria-hidden="true"><use href=${CHEVRON_HREF}></use></svg>
      </button>
      <nx-popover
        @toggle=${this._onPopoverToggle}
        @keydown=${this._onKeydown}
        @close=${this._onClose}
      >
        <ul role="listbox" aria-multiselectable=${this.multiple ? 'true' : nothing}>
          ${this.items?.map((item) => this._renderItem(item))}
        </ul>
      </nx-popover>
    `;
  }
}

if (!customElements.get('nx-picker')) customElements.define('nx-picker', NxPicker);
