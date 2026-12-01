import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../utils/utils.js';
import { getConfig } from '../../../scripts/nx.js';
import { pillIconName } from '../utils/icons.js';
import '../popover/popover.js';

const styles = await loadStyle(import.meta.url);
const { codeBase } = getConfig();

class NxPills extends LitElement {
  static properties = {
    items: { type: Array },
    addEvent: { type: String },
    label: { type: String },
    size: { type: String, reflect: true },
    _comment: { state: true },
  };

  _keyedItemIds = new Map();

  get _list() {
    return this.items ?? [];
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
    this._selfManaged = !!this.addEvent && this.items === undefined;
    this._listeningEvent = this._selfManaged ? this.addEvent : undefined;
    if (this._listeningEvent) document.addEventListener(this._listeningEvent, this._onAdd);
  }

  disconnectedCallback() {
    this._closeComment();
    super.disconnectedCallback();
    if (this._selfManaged) {
      document.removeEventListener(this._listeningEvent, this._onAdd);
      this._listeningEvent = undefined;
      this._revoke(this._list);
    }
  }

  willUpdate(changed) {
    // Controlled lists may reuse IDs for different rows, so never retain an old anchor.
    if (changed.has('items')) this._closeComment();
  }

  updated(changed) {
    if (!this.isConnected || !this._selfManaged || !changed.has('addEvent')) return;
    if (this._listeningEvent) document.removeEventListener(this._listeningEvent, this._onAdd);
    this._listeningEvent = this.addEvent;
    if (this._listeningEvent) document.addEventListener(this._listeningEvent, this._onAdd);
  }

  _revoke(items) {
    items.forEach((item) => { if (item.thumbnail) URL.revokeObjectURL(item.thumbnail); });
  }

  // Self-managed mode only — pills owns `items`, so a host can't reactively bind to
  // it; this is how a host learns something changed (e.g. to drive a has-items CSS
  // attribute) without polling.
  _setItems(next) {
    this.items = next;
    this.dispatchEvent(new CustomEvent('nx-pills-change', { detail: { items: next } }));
  }

  _onAdd = ({ detail }) => {
    const { key, ...item } = detail;
    if (key === undefined) {
      this.add(item);
      return;
    }
    const without = this._list.filter((i) => i.id !== this._keyedItemIds.get(key));
    const matchesPinned = item.id
      && typeof item.selFrom === 'number'
      && typeof item.selTo === 'number'
      && without.some((i) => i.pinned && i.selFrom === item.selFrom && i.selTo === item.selTo);
    if (matchesPinned || !item.id) {
      this._keyedItemIds.delete(key);
      this._setItems(without);
      return;
    }
    this._keyedItemIds.set(key, item.id);
    this._setItems([...without, item]);
  };

  // Self-managed mode only — a direct push (e.g. a file attachment) outside the
  // addEvent flow.
  add(item) {
    if (this._list.some((i) => i.id === item.id)) return;
    this._setItems([...this._list, item]);
  }

  // Drops everything tied to a `key` (selection-based context) while keeping
  // directly-added items — for when the host's editing context changes and old
  // selections no longer apply.
  dropKeyed() {
    const keptIds = new Set(this._keyedItemIds.values());
    this._revoke(this._list.filter((i) => !keptIds.has(i.id)));
    this._setItems(this._list.filter((i) => keptIds.has(i.id)));
    this._keyedItemIds = new Map();
  }

  clear() {
    this._revoke(this._list);
    this._setItems([]);
    this._keyedItemIds = new Map();
  }

  _remove(id) {
    if (!this._selfManaged) {
      this.dispatchEvent(new CustomEvent('nx-pill-remove', { detail: { id } }));
      return;
    }
    const removed = this._list.find((i) => i.id === id);
    if (removed?.thumbnail) URL.revokeObjectURL(removed.thumbnail);
    for (const [key, mappedId] of this._keyedItemIds) {
      if (mappedId === id) this._keyedItemIds.delete(key);
    }
    this._setItems(this._list.filter((item) => item.id !== id));
  }

  _pin(id) {
    if (!this._selfManaged) {
      this.dispatchEvent(new CustomEvent('nx-pill-pin', { detail: { id } }));
      return;
    }
    const target = this._list.find((i) => i.id === id);
    if (!target || !target.pinnable || target.pinned) return;
    for (const [key, mappedId] of this._keyedItemIds) {
      if (mappedId === id) this._keyedItemIds.delete(key);
    }
    const pinnedId = `pinned-${crypto.randomUUID()}`;
    this._setItems(this._list.map((item) => (
      item.id === id ? { ...item, id: pinnedId, pinned: true } : item
    )));
  }

  _activate(id) {
    const item = this._list.find((i) => i.id === id);
    if (!item) return;
    const { selFrom, selTo, selectionType, blockName, proseIndex } = item;
    if (typeof selFrom !== 'number' || typeof selTo !== 'number') return;
    this.dispatchEvent(new CustomEvent('nx-pill-activate', {
      bubbles: true,
      composed: true,
      detail: {
        id, selFrom, selTo, selectionType, blockName, proseIndex,
      },
    }));
  }

  _pillTypeIcon(type, label, thumbnail) {
    if (thumbnail) return html`<img class="pill-thumbnail" src=${thumbnail} alt="" aria-hidden="true">`;
    const iconName = pillIconName(type, label);
    return html`<svg class="pill-type-icon" viewBox="0 0 20 20" aria-hidden="true"><use href="${codeBase}/img/icons/${iconName}.svg#icon"></use></svg>`;
  }

  _renderAction({
    id, label, pinnable, pinned, removable,
  }) {
    if (pinnable && !pinned) {
      return html`<button
        class="pill-icon pill-pin"
        type="button"
        aria-label="Pin ${label}"
        @click=${() => this._pin(id)}
      ><svg viewBox="0 0 20 20" aria-hidden="true"><use href="${codeBase}/img/icons/s2-icon-pinon-20-n.svg#icon"></use></svg></button>`;
    }
    // Display-only pills (e.g. read-only tags) opt out of the remove button.
    if (removable === false) return nothing;
    return html`<button
      class="pill-icon"
      type="button"
      aria-label="Remove ${label}"
      @click=${() => this._remove(id)}
    ><svg viewBox="0 0 20 20" aria-hidden="true"><use href="${codeBase}/img/icons/s2-icon-close-20-n.svg#icon"></use></svg></button>`;
  }

  get _commentPopover() {
    return this.shadowRoot.querySelector('#pill-comment');
  }

  _closeComment(restoreFocus = false) {
    const trigger = this._comment?.trigger;
    this._comment = null;
    this._commentPopover?.close();
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  async _toggleComment(e, item, index) {
    const trigger = e.currentTarget;
    if (this._comment?.trigger === trigger) {
      this._closeComment(true);
      return;
    }
    const active = { trigger, index, label: item.label, text: item.comment.trim() };
    this._comment = active;
    await this.updateComplete;
    if (this._comment !== active || !this.isConnected) return;
    const popover = this._commentPopover;
    popover.show({ anchor: trigger, placement: 'auto' });
    await popover.updateComplete;
    // nx-popover positions and reveals itself on the next animation frame.
    await new Promise(requestAnimationFrame);
    if (this._comment === active && popover.open) popover.focus({ preventScroll: true });
  }

  _onCommentKeydown(e) {
    if (e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      this._closeComment(true);
    }
  }

  _onCommentFocusOut(e) {
    // A pointer click back on the trigger must reach its click handler to toggle closed.
    if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== this._comment?.trigger) {
      this._closeComment();
    }
  }

  _renderComment(item, index) {
    if (!item.comment?.trim()) return nothing;
    return html`<button
      class="pill-icon pill-comment"
      type="button"
      aria-label="Show comment for ${item.label}"
      aria-haspopup="dialog"
      aria-expanded=${this._comment?.index === index ? 'true' : 'false'}
      aria-controls="pill-comment"
      @click=${(e) => this._toggleComment(e, item, index)}
    ><svg viewBox="0 0 20 20" aria-hidden="true"><use href="${codeBase}/img/icons/s2-icon-commenttext-20-n.svg#icon"></use></svg></button>`;
  }

  _renderPill(item, index) {
    const {
      id, label, thumbnail, type, pinnable, highlighted,
    } = item;
    const action = this._renderAction(item);
    const labelEl = pinnable
      ? html`<button
          class="pill-label pill-label-button"
          type="button"
          title=${label}
          @click=${() => this._activate(id)}
        >${label}</button>`
      : html`<span class="pill-label" title=${label}>${label}</span>`;
    const showTypeIcon = type === 'image' || type === 'file' || type === 'folder' || type === 'block' || type === 'text';
    return html`
      <li class="pill ${highlighted ? 'highlighted' : ''}">
        ${action}
        ${this._renderComment(item, index)}
        ${showTypeIcon ? this._pillTypeIcon(type, label, thumbnail) : nothing}
        ${labelEl}
      </li>
    `;
  }

  render() {
    if (!this._list.length) return nothing;
    return html`
      <ul class="pills-container" aria-label=${this.label || 'Attached items'} aria-live="polite" @scroll=${() => this._commentPopover?.reposition()}>
        ${this._list.map((item, index) => this._renderPill(item, index))}
      </ul>
      <nx-popover
        id="pill-comment"
        role="dialog"
        tabindex="-1"
        aria-label="Comment for ${this._comment?.label || ''}"
        aria-describedby="pill-comment-text"
        @close=${() => { this._comment = null; }}
        @keydown=${this._onCommentKeydown}
        @focusout=${this._onCommentFocusOut}
      >
        <p id="pill-comment-text">${this._comment?.text}</p>
        <button type="button" class="comment-close" aria-label="Close comment" @click=${() => this._closeComment(true)}>Close</button>
      </nx-popover>
    `;
  }
}

if (!customElements.get('nx-pills')) customElements.define('nx-pills', NxPills);
