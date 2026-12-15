/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, DA_FEEDBACK } from '../../../utils/utils.js';
import { loadIms } from '../../../utils/ims.js';

const styles = await loadStyle(import.meta.url);
const buttonStyle = await loadStyle(new URL('../../../styles/buttons.css', import.meta.url).href);

// The model's offer_share_conversation card. See docs/chat-ao-share-offer.md.
class NxShareOfferCard extends LitElement {
  static properties = {
    pending: { attribute: false },
    context: { attribute: false },
    episodeId: { attribute: false },
    harness: { attribute: false },
    onDismiss: { attribute: false },
    onAccepted: { attribute: false },
    _submitting: { state: true },
    _submitError: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles, buttonStyle];
  }

  willUpdate(changed) {
    if (changed.has('pending') && changed.get('pending')?.toolUseId !== this.pending?.toolUseId) {
      this._submitting = false;
      this._submitError = undefined;
    }
  }

  async _accept() {
    if (this._submitting) return;
    if (!this.episodeId) {
      this._submitError = 'This conversation can\'t be shared yet. Please try again in a moment, or use Help & Feedback instead.';
      return;
    }
    const offer = this.pending;
    this._submitting = true;
    this._submitError = undefined;
    const isShared = await this._submit(offer);
    if (this.pending?.toolUseId !== offer?.toolUseId) return;
    this._submitting = false;
    if (isShared) {
      this.onAccepted?.(offer.toolUseId);
    } else {
      this._submitError = 'Sorry, something went wrong sharing this conversation. Please try again, or use Help & Feedback instead.';
    }
  }

  async _submit(offer) {
    try {
      const ims = await loadIms();
      const { org = null, site = null, path = null } = this.context ?? {};
      const body = {
        category: 'Bug - AI Assistant (model-offered)',
        message: offer?.reason
          ? `The assistant offered to share this conversation. Its stated reason: ${offer.reason}`
          : 'The assistant offered to share this conversation.',
        context: {
          org, site, path, linkChatSession: true, harness: this.harness ?? null,
        },
        sessionId: this.episodeId,
        ...(ims?.anonymous ? {} : { user: { email: ims.email, imsId: ims.userId } }),
      };
      const resp = await fetch(DA_FEEDBACK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  _decline() {
    this.onDismiss?.();
  }

  render() {
    if (!this.pending) return nothing;
    return html`
      <div class="share-offer-card">
        ${this.pending.accepted ? html`
          <p class="share-offer-status">Thanks, this conversation has been shared with the team for review.</p>
          <div class="share-offer-actions">
            <button type="button" class="nx-btn-primary" @click=${this._decline}>Close</button>
          </div>
        ` : html`
          <p class="share-offer-text">It looks like this isn't going the way you'd hoped. Would you like to share this conversation with the team so they can take a look?</p>
          ${this.pending.reason ? html`<p class="share-offer-note">Why the assistant is asking: ${this.pending.reason}</p>` : nothing}
          <p class="share-offer-note">Your email, the current page and this conversation${this.pending.reason ? ', with the reason above,' : ''} will be shared with the team.</p>
          ${this._submitError ? html`<p class="share-offer-error">${this._submitError}</p>` : nothing}
          <div class="share-offer-actions">
            <button type="button" class="nx-btn-outline" ?disabled=${this._submitting} @click=${this._decline}>No thanks</button>
            <button type="button" class="nx-btn-primary" ?disabled=${this._submitting} @click=${this._accept}>${this._submitting ? 'Sharing\u2026' : 'Share conversation'}</button>
          </div>
        `}
      </div>
    `;
  }
}

if (!customElements.get('nx-share-offer-card')) customElements.define('nx-share-offer-card', NxShareOfferCard);
