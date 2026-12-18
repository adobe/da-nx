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
import { AO_FRAME } from '../ao-constants.js';
import { getOrgId } from '../utils/uploads.js';
import { resolveChatBases } from '../utils/endpoints.js';
import { fetchSkills, loadCachedSkills } from '../utils/skills.js';
import { resolveExplicitManifestId, DEFAULT_MANIFEST } from '../utils/manifest.js';

// Maps the CMA bridge's terse AUTH-reject messages to tester-facing copy;
// leaves any other backend error untouched.
function friendlyBackendError(message) {
  if (typeof message !== 'string') return 'Something went wrong.';
  if (/not provisioned|not entitled/i.test(message)) {
    return 'This organization isn\'t provisioned for the alternate assistant yet.';
  }
  if (/x-tenant-id and x-user-id are required/i.test(message)) {
    return 'Your Adobe account isn\'t linked to an organization, so this assistant isn\'t available.';
  }
  if (/gate misconfigured/i.test(message)) {
    return 'The alternate assistant is temporarily unavailable. Please try again shortly.';
  }
  return message;
}

// CMA bridge harness: WS-only (no REST episode list/history). The bridge replays
// a session's history on attach, so reload-resume is driven by a per-site,
// per-identity pointer in sessionStorage rather than an orchestrator episode list.
// See docs/chat-ao-controller-decoupling.md and docs/chat-ao-alt-harness.md.
export default class CmaChatController extends BaseChatController {
  // Cached so the sync _episodeStorageKey() can scope by identity. Swallows
  // IMS failures (e.g. a timeout) so a reload-resume check never blocks chat
  // startup - falls back to no identity, same as an IMS-reported empty userId.
  async _resolveIdentityKey() {
    if (this._identityKey === undefined) {
      try {
        const { userId } = await loadIms();
        this._identityKey = userId ?? '';
      } catch {
        this._identityKey = '';
      }
    }
    return this._identityKey;
  }

  async _connectionInfo() {
    const {
      accessToken, userId, tenantId, email, name, projectedProductContext,
    } = await loadIms();
    this._identityKey ??= userId ?? '';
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

  // Skips the AO user override (a Coworker setting): CMA never calls Agent Orchestrator.
  async _resolveManifest(search = window.location.search) {
    const { org, site } = this._context ?? {};
    return (await resolveExplicitManifestId({ org, site, search })) ?? DEFAULT_MANIFEST;
  }

  // The bridge's list includes the site's skills, so cache it per site.
  _skillsCacheScope() {
    const { org, site } = this._context ?? {};
    return org && site ? `cma--${org}/${site}` : 'cma';
  }

  _loadCachedSkills() {
    return loadCachedSkills(this._skillsCacheScope());
  }

  async _fetchSkills() {
    const { manifestId } = await this._resolveManifest();
    return fetchSkills({
      ...(this._context ?? {}), harness: 'cma', manifestId, cacheScope: this._skillsCacheScope(),
    });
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

  // Resume pointer for this tab, keyed by site and IMS user: sessionStorage
  // survives an in-tab account switch, which must not inherit another user's
  // session. Null until the identity resolves, or with no user id, so no unscoped key is used.
  _episodeStorageKey() {
    if (this._isolated || !this._identityKey) return null;
    const { org, site } = this._context ?? {};
    return org && site ? `nx2:cma-episode:${org}/${site}:${this._identityKey}` : null;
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

  // WS-only: no episode list to fetch. Resume the session last used in this tab
  // for the current site/identity so a reload doesn't lose the conversation.
  async loadEpisodes() {
    const epoch = this._newEpisodeEpoch;
    await this._resolveIdentityKey();
    if (epoch !== this._newEpisodeEpoch) {
      // New chat won the race with identity resolution: startNewEpisode()'s own
      // clear ran before the identity key was known, so it was a no-op. Clear
      // the now-identity-scoped pointer here, unless a newer episode/message
      // already claimed it.
      if (!this._episodeId && !this._thinking) this._storeEpisodeId(undefined);
      return;
    }
    if (this._episodeId || this._thinking) return;
    const stored = this._restoreEpisodeId();
    if (stored) {
      this._resuming = true;
      await this._loadEpisode(stored);
    } else {
      this._update();
    }
  }

  // Lean resume: point at the stored session and attach — the bridge replays
  // history over the socket. No REST messages/context fetch (there is none).
  async _loadEpisode(episodeId) {
    this._episodeId = episodeId;
    this._messages = [];
    this._tasks = undefined;
    this._pendingQuestion = undefined;
    this._pendingPlanApproval = undefined;
    this._pendingPermission = undefined;
    this._pendingShareOffer = undefined;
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
    this._newEpisodeEpoch = (this._newEpisodeEpoch ?? 0) + 1;
    this._storeEpisodeId(undefined); // drop the resume pointer for this site/identity
    super.startNewEpisode();
  }
}
