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

import { loadIms } from '../../../utils/ims.js';
import BaseChatController from '../base-chat-controller.js';
import { AO_FRAME, STALE_EPISODE_MS } from '../ao-constants.js';
import { getOrgId } from '../utils/uploads.js';
import { resolveChatBases } from '../utils/endpoints.js';
import { fetchSkills } from '../utils/skills.js';

// Maps the CMA bridge's terse AUTH-reject messages to tester-facing copy;
// leaves any other backend error untouched.
function friendlyBackendError(message) {
  if (typeof message !== 'string') return 'Something went wrong.';
  if (/not provisioned|not entitled/i.test(message)) {
    return 'This organization isn\'t provisioned for the alternate assistant yet.';
  }
  if (/gate misconfigured/i.test(message)) {
    return 'The alternate assistant is temporarily unavailable. Please try again shortly.';
  }
  return message;
}

// CMA bridge harness: WS-only (no REST episode list/history). The bridge replays
// a session's history on attach, so reload-resume is driven by a per-site
// pointer in sessionStorage rather than an orchestrator episode list.
// See docs/chat-ao-controller-decoupling.md and docs/chat-ao-alt-harness.md.
export default class CmaChatController extends BaseChatController {
  async _connectionInfo() {
    const {
      accessToken, userId, tenantId, email, name, projectedProductContext,
    } = await loadIms();
    const { org, site } = this._context ?? {};
    const siteId = org && site ? `${org}/${site}` : undefined;
    return {
      authFrame: {
        type: AO_FRAME.AUTH,
        authorization: `Bearer ${accessToken?.token}`,
        'x-org-name': tenantId,
        'x-tenant-id': getOrgId(projectedProductContext),
        'x-user-email': email,
        'x-user-id': userId,
        'x-user-name': name,
        // x-site scopes the session per-site. No activation key: the bridge
        // authenticates on IMS identity + tenant entitlement + site membership
        // (#192).
        ...(siteId ? { 'x-site': siteId } : {}),
      },
      wsBase: resolveChatBases({ harness: 'cma' }).wsBase,
    };
  }

  _fetchSkills() {
    return fetchSkills({ ...(this._context ?? {}), harness: 'cma' });
  }

  async _uploadAttachment({ fileName, mediaType, dataBase64 }) {
    try {
      const { accessToken, projectedProductContext } = await loadIms();
      const tenantId = getOrgId(projectedProductContext);
      const form = new FormData();
      const bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
      form.append('file', new Blob([bytes], { type: mediaType }), fileName);

      const resp = await fetch(`${resolveChatBases({ harness: 'cma' }).httpBase}/api/v1/files`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken?.token}`,
          'x-tenant-id': tenantId,
        },
        body: form,
      });
      if (!resp.ok) return null;

      const files = await resp.json();
      return Array.isArray(files) ? files[0]?.id ?? null : null;
    } catch {
      return null;
    }
  }

  // Per-site resume pointer: the id of the session last active in THIS tab for
  // the current site, so a page reload reconnects to it (the bridge replays its
  // history) instead of starting a new session. Keyed by site so it can't
  // surface another site's conversation (the bridge rejects a cross-site attach
  // anyway — see the S12 site guard). sessionStorage survives reload (same tab)
  // and clears when the tab closes.
  _episodeStorageKey() {
    if (this._isolated) return null;
    const { org, site } = this._context ?? {};
    return org && site ? `nx2:cma-episode:${org}/${site}` : null;
  }

  _storeEpisodeId(id) {
    const key = this._episodeStorageKey();
    if (!key) return;
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch { /* storage disabled — no-op */ }
  }

  _restoreEpisodeId() {
    const key = this._episodeStorageKey();
    if (!key) return undefined;
    try {
      return sessionStorage.getItem(key) || undefined;
    } catch {
      return undefined;
    }
  }

  // Resume this tab's session for the site; else, like Coworker, the user's
  // latest session on the site (another tab's), offered instead when stale.
  async loadEpisodes() {
    const stored = this._restoreEpisodeId();
    if (stored) {
      this._resuming = true;
      await this._loadEpisode(stored);
      return;
    }
    const latest = this._isolated ? null : await this._fetchLatestSession();
    if (this._destroyed) return;
    const age = latest ? Date.now() - new Date(latest.updated_at).getTime() : NaN;
    if (latest && !(age > STALE_EPISODE_MS)) {
      this._resuming = true;
      await this._loadEpisode(latest.id);
      return;
    }
    this._staleEpisode = age > STALE_EPISODE_MS ? latest : undefined;
    this._update();
  }

  // Bridge pointer to the user's latest session on this site; null on any failure.
  async _fetchLatestSession() {
    const { org, site } = this._context ?? {};
    if (!org || !site) return null;
    try {
      const {
        accessToken, userId, projectedProductContext,
      } = await loadIms();
      const url = new URL(`${resolveChatBases({ harness: 'cma' }).httpBase}/api/v1/sessions/latest`);
      url.searchParams.set('site', `${org}/${site}`);
      const resp = await fetch(url, {
        headers: {
          authorization: `Bearer ${accessToken?.token}`,
          'x-tenant-id': getOrgId(projectedProductContext),
          'x-user-id': userId,
        },
      });
      if (!resp.ok) return null;
      const { session } = await resp.json();
      return typeof session?.id === 'string' && session.updated_at ? session : null;
    } catch {
      return null;
    }
  }

  async switchEpisode(episodeId) {
    if (!episodeId || episodeId === this._episodeId || this._blockedByActiveTurn) return;
    const ws = this._ws;
    this._ws = null;
    ws?.close();
    this._staleEpisode = undefined;
    this._streaming = '';
    this._streamingText = undefined;
    this._resuming = true;
    await this._loadEpisode(episodeId);
  }

  // Lean resume: point at the stored session and attach — the bridge replays
  // history over the socket. No REST messages/context fetch (there is none).
  async _loadEpisode(episodeId) {
    this._episodeId = episodeId;
    this._messages = [];
    this._pendingQuestion = undefined;
    this._pendingPlanApproval = undefined;
    this._pendingPermission = undefined;
    this._thinking = false;
    this._loadingEpisode = true;
    this._update();
    try {
      await this._attach();
    } catch {
      // resume failed to connect — _onSessionError clears the stale pointer
    }
  }

  _onSessionReady(evt) {
    this._episodeId = evt.episode_id ?? this._episodeId;
    this._resuming = false; // resume (or new session) succeeded
    this._loadingEpisode = false;
    this._storeEpisodeId(this._episodeId); // persist so a reload resumes this session
    this._update();
  }

  _onSessionError(evt) {
    // A resume attempt (reload reconnecting to the stored session) can be
    // rejected if that session is gone or isn't ours (the bridge's
    // site/tenant/user guard). Drop the stale pointer and start fresh rather
    // than leaving a dead session the user can't recover from.
    if (this._resuming) {
      this._resuming = false;
      this._loadingEpisode = false;
      this._storeEpisodeId(undefined);
      this.startNewEpisode();
      return;
    }
    // Idle means nothing was actually asked of the bridge (e.g. a background
    // warm attempt failing) — only surface errors during an actual turn.
    if (!this._blockedByActiveTurn) return;
    const message = friendlyBackendError(evt.data?.message ?? evt.message);
    this._messages = [...this._messages, { role: 'assistant', content: `Error: ${message}` }];
    this._done();
  }

  startNewEpisode() {
    if (this._blockedByActiveTurn) return;
    this._resuming = false;
    this._storeEpisodeId(undefined); // drop the resume pointer for this site
    super.startNewEpisode();
  }
}
