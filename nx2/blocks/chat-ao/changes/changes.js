import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../../../utils/utils.js';
import {
  PAGE_OP_LABELS, displayPath, editHref, resolveBefore,
} from '../utils/page-changes.js';
import { renderDiff, renderReview } from './diff.js';
import '../../shared/dialog/dialog.js';

const styles = await loadStyle(import.meta.url);
const buttonStyle = await loadStyle(new URL('../../../styles/buttons.css', import.meta.url).href);

const formatTime = (iso) => (iso ? new Date(iso).toLocaleString() : '');

function wrapFragment(fragment) {
  const container = document.createElement('div');
  container.className = 'page-diff-content';
  container.append(fragment);
  return container;
}

// See docs/chat-ao-page-changes.md for how "before" content is sourced.
class NxPageChanges extends LitElement {
  static properties = {
    turns: { attribute: false },
    focusTurnId: { attribute: false },
    _expanded: { state: true },
    _resolved: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles, buttonStyle];
    const focused = this.turns?.find((turn) => turn.turnId === this.focusTurnId)
      ?? this.turns?.at(-1);
    (focused?.changes ?? []).forEach((change) => this._expand(change));
  }

  firstUpdated() {
    if (!this.focusTurnId) return;
    const target = [...this.shadowRoot.querySelectorAll('[data-turn-id]')]
      .find((el) => el.dataset.turnId === this.focusTurnId);
    target?.scrollIntoView({ block: 'start' });
  }

  get _dialog() { return this.shadowRoot.querySelector('nx-dialog'); }

  close() {
    this._dialog?.close();
  }

  _handleClose(e) {
    if (e.target !== this._dialog) return;
    this.remove();
  }

  _before(change) {
    return this._resolved?.[change.id] ?? change.before;
  }

  async _resolveBefore(change) {
    if (this._resolved?.[change.id]) return;
    if (!change.restorePoint && change.before?.source !== 'none') return;
    this._resolved = { ...this._resolved, [change.id]: { html: null, source: 'pending' } };
    const api = await import('../../../utils/api.js');
    const before = await resolveBefore({ change, api });
    this._resolved = { ...this._resolved, [change.id]: before };
  }

  _expand(change) {
    this._expanded = new Set([...(this._expanded ?? []), change.id]);
    this._resolveBefore(change);
  }

  _toggle(change) {
    if (!this._expanded?.has(change.id)) {
      this._expand(change);
      return;
    }
    this._expanded = new Set([...this._expanded].filter((id) => id !== change.id));
  }

  _diffFor({ change, before }) {
    const key = `${change.id}:${before.source}`;
    this._diffCache ??= new Map();
    if (!this._diffCache.has(key)) {
      const { path } = change;
      const after = change.after?.html;
      const fragment = before.html == null
        ? renderReview({ path, source: after })
        : renderDiff({ path, before: before.html, after: change.op === 'delete' ? '' : after });
      this._diffCache.set(key, wrapFragment(fragment));
    }
    return this._diffCache.get(key);
  }

  _renderNotice(change, before) {
    if (before.source === 'pending') return html`<p class="page-diff-notice">Looking for an earlier version…</p>`;
    if (before.source === 'restore-point') {
      return html`<p class="page-diff-notice">
        Compared with the restore point Coworker saved right before this change (${formatTime(before.at)}).
      </p>`;
    }
    if (before.approximate) {
      return html`<p class="page-diff-notice">
        Approximate: compared with the version saved ${formatTime(before.at)}.
        Edits made after that version may show up as changes by Coworker.
      </p>`;
    }
    if (before.source === 'read' && before.turnId !== change.turnId) {
      return html`<p class="page-diff-notice">
        Compared with the content Coworker read ${formatTime(before.at)}.
      </p>`;
    }
    if (before.html == null && change.op !== 'create') {
      return html`<p class="page-diff-notice page-diff-na">
        Previous content: N/A. ${change.op === 'delete' ? '' : 'Showing the content Coworker wrote.'}
      </p>`;
    }
    return nothing;
  }

  _renderBody(change) {
    const before = this._before(change);
    const after = change.after?.html;
    const hasContent = change.op === 'delete' ? before.html != null : after != null;
    return html`
      <div class="page-diff-body">
        ${this._renderNotice(change, before)}
        ${before.source === 'pending' ? nothing : html`
          ${hasContent ? this._diffFor({ change, before }) : html`
            <p class="page-diff-notice page-diff-na">Content not available.</p>
          `}
        `}
      </div>
    `;
  }

  _renderBadges(change) {
    const before = this._before(change);
    const isNa = before.source === 'none' && change.op !== 'create';
    return html`
      ${before.approximate ? html`<span class="page-change-badge">Approximate</span>` : nothing}
      ${isNa ? html`<span class="page-change-badge">Previous: N/A</span>` : nothing}
      ${change.modifiedLater ? html`
        <span class="page-change-badge page-change-badge-warn"
          title="The page was changed after this edit, for example by another author.">Changed since</span>
      ` : nothing}
    `;
  }

  _renderChange(change) {
    const expanded = this._expanded?.has(change.id);
    const href = change.op === 'delete' ? undefined : editHref({ ...change, path: change.destination ?? change.path });
    return html`
      <li class="page-diff ${expanded ? 'is-expanded' : ''}">
        <div class="page-diff-header">
          <button type="button" class="page-diff-toggle" aria-expanded=${expanded ? 'true' : 'false'}
            @click=${() => this._toggle(change)}>
            <span class="page-diff-chevron" aria-hidden="true"></span>
            <span class="page-change-op page-change-op-${change.op}">${PAGE_OP_LABELS[change.op]}</span>
            <span class="page-diff-path">
              ${displayPath(change.path)}${change.destination ? html` → ${displayPath(change.destination)}` : nothing}
            </span>
          </button>
          ${this._renderBadges(change)}
          ${href ? html`<a class="page-diff-open" href=${href} target="_blank" rel="noopener noreferrer">Open</a>` : nothing}
        </div>
        ${expanded ? this._renderBody(change) : nothing}
      </li>
    `;
  }

  _renderTurn(turn) {
    return html`
      <section class="page-changes-turn" data-turn-id=${turn.turnId}>
        <h3 class="page-changes-prompt">${turn.prompt ?? 'Coworker'}</h3>
        <ul class="page-diff-list">${turn.changes.map((change) => this._renderChange(change))}</ul>
      </section>
    `;
  }

  render() {
    return html`
      <nx-dialog title="Changes by Coworker" @close=${this._handleClose}>
        <div class="page-changes-body">
          ${this.turns?.length
    ? this.turns.map((turn) => this._renderTurn(turn))
    : html`<p class="page-diff-notice">No page changes in this conversation.</p>`}
        </div>
        <button type="button" class="nx-action-btn" slot="actions" @click=${this.close}>Close</button>
      </nx-dialog>
    `;
  }
}

if (!customElements.get('nx-page-changes')) customElements.define('nx-page-changes', NxPageChanges);
