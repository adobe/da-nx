import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, hashChange, DA_FEEDBACK } from '../../utils/utils.js';
import { loadIms } from '../../utils/ims.js';
import { getCoworkerConfig } from '../../utils/ewFlags.js';
import { loadMessages, getRoomKey } from '../chat/utils/persistence.js';
import '../shared/dialog/dialog.js';
import '../shared/picker/picker.js';

const style = await loadStyle(import.meta.url);
const formStyle = await loadStyle(new URL('../../styles/form.css', import.meta.url).href);

const CATEGORIES = [
  { value: 'general', label: 'General Feedback' },
  { value: 'ui', label: 'User Interface' },
  { value: 'assistant', label: 'AI Assistant' },
  { value: 'assistant-backend', label: 'AI Assistant – Connection/Timeout' },
  { value: 'assistant-response-quality', label: 'AI Assistant – Response Quality' },
  { value: 'sync', label: 'Sync/Save Failures' },
  { value: 'performance', label: 'Performance/Slowness' },
  { value: 'permissions', label: 'Permissions' },
  { value: 'extensions', label: 'Extensions' },
  { value: 'other', label: 'Other' },
];

const ASSISTANT_CATEGORIES = new Set(['assistant', 'assistant-backend', 'assistant-response-quality']);

const KIND_LABELS = { idea: 'Idea', bug: 'Bug' };

/**
 * Feedback dialog: a title + category dropdown + free-text textarea + a
 * "link my current chat session" checkbox + Cancel/Submit actions.
 */
class NxFeedbackDialog extends LitElement {
  static properties = {
    label: { attribute: false },
    _messageError: { state: true },
    _submitting: { state: true },
    _submitError: { state: true },
    _category: { state: true },
    _linkChatSession: { state: true },
  };

  constructor() {
    super();
    this._category = CATEGORIES[0].value;
    this._linkChatSession = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style, formStyle];
  }

  close() {
    this._dialog?.close();
  }

  get _dialog() { return this.shadowRoot.querySelector('nx-dialog'); }

  get _message() { return this.shadowRoot.getElementById('feedback-message'); }

  _onCategoryChange({ detail: { value } }) {
    this._category = value;
    if (ASSISTANT_CATEGORIES.has(value)) this._linkChatSession = true;
  }

  _onLinkChatSessionChange({ target: { checked } }) {
    this._linkChatSession = checked;
  }

  _handleClose(e) {
    if (e.target !== this._dialog) return;
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
    this.remove();
  }

  _clearMessageError() {
    if (this._messageError) this._messageError = false;
  }

  // Looks up the current chat's sessionId directly from IndexedDB (same
  // room key formula ChatController uses - see getRoomKey).
  async _getChatSessionId({ org, site }) {
    const { userId } = await loadIms();
    const room = getRoomKey({ org, site, userId });
    const { sessionId } = await loadMessages(room);
    return sessionId;
  }

  // Best-effort org/site/path context from the current DA/EW hash route.
  _getContext() {
    let context;
    const unsubscribe = hashChange.subscribe((state) => { context = state; });
    unsubscribe();
    return {
      org: context?.org ?? null,
      site: context?.site ?? null,
      path: context?.path ?? window.location.pathname,
    };
  }

  // Which chat harness (da-agent vs. coworker/CMA-bridge) the org/site is
  // configured for right now, mirroring the `harness-*` RUM labels used by
  // chat.js / chat-ao.js. Best-effort: falls back to null on any flag lookup
  // failure so feedback submission is never blocked by this.
  async _getHarness({ org, site }) {
    try {
      const { enabled, altHarness, activationKey } = await getCoworkerConfig({ org, site });
      if (!enabled) return 'da-agent';
      return altHarness ? `coworker-alt:${activationKey}` : 'coworker';
    } catch {
      return null;
    }
  }

  async _handleSubmit() {
    if (this._submitting) return;

    if (!this._message.value.trim()) {
      this._messageError = true;
      this._message.focus();
      return;
    }

    this._submitting = true;
    this._submitError = undefined;

    const ims = await loadIms();
    const kindLabel = KIND_LABELS[this.kind] ?? KIND_LABELS.idea;
    const categoryOption = CATEGORIES.find((c) => c.value === this._category);
    const categoryLabel = categoryOption?.label ?? this._category;

    const linkChatSession = this._linkChatSession;
    const context = this._getContext();
    const sessionId = linkChatSession ? await this._getChatSessionId(context) : null;
    const harness = await this._getHarness(context);

    const body = {
      category: `${kindLabel} - ${categoryLabel}`,
      message: this._message.value.trim(),
      context: {
        ...context,
        linkChatSession,
        harness,
      },
      ...(sessionId ? { sessionId } : {}),
      ...(ims?.anonymous ? {} : { user: { email: ims.email, imsId: ims.userId } }),
    };

    try {
      const resp = await fetch(DA_FEEDBACK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!resp.ok) throw new Error(`Feedback submission failed (${resp.status})`);
      this.close();
    } catch {
      this._submitError = 'Sorry, something went wrong sending your feedback. Please try again.';
    } finally {
      this._submitting = false;
    }
  }

  render() {
    return html`
      <nx-dialog title=${this.label} @close=${this._handleClose}>
        <div class="feedback-body">
          <p class="feedback-intro">Describe what you tried, what you expected, and what actually happened. Do not share credentials or tokens!</p>
          <div class="nx-form-field">
            <label id="feedback-category-label">Category</label>
            <nx-picker
              .items=${CATEGORIES}
              .value=${this._category}
              placement="below-start"
              aria-labelledby="feedback-category-label"
              @change=${this._onCategoryChange}
            ></nx-picker>
          </div>
          <div class="nx-form-field ${this._messageError ? 'nx-field-error' : ''}">
            <label for="feedback-message">Details</label>
            <textarea
              id="feedback-message"
              class="feedback-textarea nx-input"
              autofocus
              placeholder="Tell us more..."
              aria-invalid=${this._messageError ? 'true' : 'false'}
              @input=${this._clearMessageError}
            ></textarea>
            ${this._messageError ? html`<p class="nx-input-error-msg">Please describe your feedback before submitting.</p>` : nothing}
          </div>
          <label class="nx-checkbox">
            <input id="feedback-include-chat" type="checkbox" .checked=${this._linkChatSession} @change=${this._onLinkChatSessionChange} />
            Include assistant chat history?
          </label>
          <p class="feedback-intro"><span>Your name, email and current page will be shared with the team.</span></p>
          ${this._submitError ? html`<p class="nx-input-error-msg">${this._submitError}</p>` : nothing}
        </div>
        <button type="button" class="nx-form-btn-secondary" slot="actions" @click=${this.close}>Cancel</button>
        <button type="button" class="nx-form-btn-primary" slot="actions" ?disabled=${this._submitting} @click=${this._handleSubmit}>${this._submitting ? 'Submitting\u2026' : 'Submit'}</button>
      </nx-dialog>
    `;
  }
}

if (!customElements.get('nx-feedback-dialog')) customElements.define('nx-feedback-dialog', NxFeedbackDialog);
