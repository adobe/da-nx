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

import { hashChange, DA_FEEDBACK } from '../../../utils/utils.js';
import { loadIms } from '../../../utils/ims.js';
import { getCoworkerConfig } from '../../../utils/ewFlags.js';
import { loadMessages, getRoomKey } from '../../chat/utils/persistence.js';

/**
 * Best-effort org/site/path context from the current DA/EW hash route.
 * Shared by feedback-dialog.js and share-offer-card.js so both report the
 * same shape to the feedback pipeline.
 */
export function getFeedbackContext() {
  let context;
  const unsubscribe = hashChange.subscribe((state) => { context = state; });
  unsubscribe();
  return {
    org: context?.org ?? null,
    site: context?.site ?? null,
    path: context?.path ?? window.location.pathname,
  };
}

/**
 * Looks up the current chat's sessionId directly from IndexedDB (same room
 * key formula ChatController uses - see getRoomKey).
 */
export async function getChatSessionId({ org, site }) {
  const { userId } = await loadIms();
  const room = getRoomKey({ org, site, userId });
  const { sessionId } = await loadMessages(room);
  return sessionId;
}

/**
 * Which chat harness (da-agent vs. coworker/CMA-bridge) the org/site is
 * configured for right now, mirroring the `harness-*` RUM labels used by
 * chat.js / chat-ao.js. Best-effort: falls back to null on any flag lookup
 * failure so feedback submission is never blocked by this.
 */
export async function getHarness({ org, site }) {
  try {
    const { enabled, altHarness, activationKey } = await getCoworkerConfig({ org, site });
    if (!enabled) return 'da-agent';
    return altHarness ? `coworker-alt:${activationKey}` : 'coworker';
  } catch {
    return null;
  }
}

/**
 * Posts one submission to the feedback pipeline. `category`/`message` are
 * caller-supplied; `context` is merged with org/site/path/harness so every
 * caller reports the same shape. `linkChatSession: true` resolves and
 * attaches the current chat's sessionId (a pointer the feedback pipeline can
 * use to pull the transcript server-side - never the transcript itself).
 * Returns true on success, false on any failure (caller decides how to
 * surface that - never throws).
 */
export async function submitFeedback({ category, message, linkChatSession = false }) {
  try {
    const context = getFeedbackContext();
    const [ims, harness, sessionId] = await Promise.all([
      loadIms(),
      getHarness(context),
      linkChatSession ? getChatSessionId(context) : Promise.resolve(null),
    ]);
    const body = {
      category,
      message,
      context: { ...context, linkChatSession, harness },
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
