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
import { loadStyle, hashChange, DA_FEEDBACK } from '../../../utils/utils.js';
import { loadIms } from '../../../utils/ims.js';
import { getCoworkerConfig } from '../../../utils/ewFlags.js';
import { loadMessages, getRoomKey } from '../../chat/utils/persistence.js';

const styles = await loadStyle(import.meta.url);
const buttonStyle = await loadStyle(new URL('../../../styles/buttons.css', import.meta.url).href);

// Best-effort org/site/path context from the current DA/EW hash route, and
// the chat harness for that org/site - same small bits feedback-dialog.js
// resolves for its own submission, duplicated here rather than shared: the
// two call sites differ enough (this one always links the session, always
// reports the same category) that a shared util added more indirection than
// the ~15 lines it saved.
function getContext() {
  let context;
  const unsubscribe = hashChange.subscribe((state) => { context = state; });
  unsubscribe();
  return {
    org: context?.org ?? null,
    site: context?.site ?? null,
    path: context?.path ?? window.location.pathname,
  };
}

async function getHarness({ org, site }) {
  try {
    const { enabled, altHarness, activationKey } = await getCoworkerConfig({ org, site });
    if (!enabled) return 'da-agent';
    return altHarness ? `coworker-alt:${activationKey}` : 'coworker';
  } catch {
    return null;
  }
}

async function getChatSessionId({ org, site }) {
  const { userId } = await loadIms();
  const room = getRoomKey({ org, site, userId });
  const { sessionId } = await loadMessages(room);
  return sessionId;
}

// Renders the model's offer_share_conversation card - see
// harness/aem-sites-claudebridge's docs/share-conversation-offer-spec.md.
// Unlike question/plan/permission cards, the bridge already resolved the
// tool call on its own turn (no answer owed back to the model): accept/
// decline here never talks to the session at all, only to the feedback
// pipeline, reusing the same sessionId-linking idea as the feedback
// dialog's "Include assistant chat history?" checkbox (a separate
// implementation, not a shared one - see the comment above).
class NxShareOfferCard extends LitElement {
  static properties = {
    pending: { attribute: false },
    onDismiss: { attribute: false },
    _submitting: { state: true },
    _submitError: { state: true },
    _accepted: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles, buttonStyle];
  }

  willUpdate(changed) {
    if (changed.has('pending')) {
      this._submitting = false;
      this._submitError = undefined;
      this._accepted = false;
    }
  }

  async _accept() {
    if (this._submitting) return;
    this._submitting = true;
    this._submitError = undefined;
    const ok = await this._submit();
    this._submitting = false;
    if (ok) {
      this._accepted = true;
    } else {
      this._submitError = 'Sorry, something went wrong sharing this conversation. Please try again, or use Help & Feedback instead.';
    }
  }

  async _submit() {
    try {
      const context = getContext();
      const [ims, harness, sessionId] = await Promise.all([
        loadIms(),
        getHarness(context),
        getChatSessionId(context),
      ]);
      const body = {
        category: 'Bug - AI Assistant (model-offered)',
        message: this.pending?.reason
          ? `The assistant offered to share this conversation. Its stated reason: ${this.pending.reason}`
          : 'The assistant offered to share this conversation.',
        context: { ...context, linkChatSession: true, harness },
        ...(sessionId ? { sessionId } : {}),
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
        ${this._accepted ? html`
          <p class="share-offer-status">Thanks — this conversation has been shared with the team for review.</p>
          <div class="share-offer-actions">
            <button type="button" class="nx-btn-primary" @click=${this._decline}>Close</button>
          </div>
        ` : html`
          <p class="share-offer-text">It looks like this isn't going the way you'd hoped. Would you like to share this conversation with the team so they can take a look?</p>
          <p class="share-offer-note">Your name, email and this conversation will be shared with the team.</p>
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
