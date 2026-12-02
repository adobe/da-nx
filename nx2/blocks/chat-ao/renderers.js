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

import { html, nothing } from 'da-lit';
import { renderMarkdown } from './utils/markdown.js';
import { renderUiArtifact } from './artifacts/index.js';
import { getResponseCopies, renderCopyButton } from '../shared/chat/copy-button.js';
import { renderSelectionPills } from '../shared/chat/selection-pills.js';
import { getConfig } from '../../scripts/nx.js';
import {
  PAGE_OP_LABELS, displayPath, editHref, summarizeChanges,
} from './utils/page-changes.js';

const { codeBase } = getConfig();
const CHEVRON_HREF = `${codeBase}/img/icons/s2-icon-chevronleft-10-n.svg#icon`;
const PERMISSION_TOOL_LABELS = {
  api_request: 'Calling API',
  read_file: 'Reading file',
  write_file: 'Writing file',
  edit_file: 'Editing file',
  delete_file: 'Deleting file',
  bash: 'Running command',
  web_search: 'Searching the web',
  web_fetch: 'Fetching URL',
};

// See docs/chat-ao-component.md#tool-call-activity for why this isn't truncated.
function formatToolCallDetail(value) {
  if (value == null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text || null;
}

// See docs/chat-ao-component.md#tool-call-activity for the collapsed-vs-inline choice.
export function renderToolCallCard({
  toolCallId, toolName, title, status, arguments: args, result, summaryText, calls, loadingCalls,
}, { onExpand } = {}) {
  if (status === 'summary') {
    return html`
      <details class="tool-call-card tool-call-summary" @toggle=${(e) => e.target.open && onExpand?.(toolCallId)}>
        <summary>
          ${summaryText || toolName}
          ${loadingCalls ? html`<span class="nx-loading-spinner"></span>` : nothing}
        </summary>
        ${calls?.length ? html`
          <div class="tool-call-children">
            ${calls.map((call) => renderToolCallCard(call))}
          </div>
        ` : nothing}
      </details>
    `;
  }
  // See docs/chat-ao-component.md#tool-call-activity — label stays fixed
  // across detected/running/done on purpose.
  const label = `Using ${title ?? toolName}`;
  const terminal = status !== 'detected' && status !== 'running';
  const detail = formatToolCallDetail(terminal ? result : args);
  if (!detail) return html`<span class="tool-call-detail tool-call-${status}">${label}</span>`;
  return html`
    <details class="tool-call-card tool-call-${status}">
      <summary>${label}</summary>
      <span class="tool-call-detail">${detail}</span>
    </details>
  `;
}

// See docs/chat-ao-component.md#question-flow — a durable stand-in for the
// question card once answered, instead of a plain chat bubble that would
// misrepresent a selection as free-typed text.
export function renderQuestionResponseCard({
  context, questions, answers, declined,
}) {
  return html`
    <div class="question-response-card">
      <div class="question-response-header">
        <span class="question-response-title">User Response</span>
        <span class="question-response-status question-response-${declined ? 'declined' : 'answered'}">
          ${declined ? 'Declined' : 'Answered'}
        </span>
      </div>
      ${context ? html`<div class="question-response-context">${renderMarkdown(context)}</div>` : nothing}
      ${!declined ? html`
        <div class="question-response-answers">
          ${questions.map((q) => {
    const selected = answers.find((a) => a.question_id === q.id)?.selected_options ?? [];
    return html`
              <div class="question-response-answer">
                <span class="question-response-answer-label">${q.header}:</span>
                ${selected.length ? selected.join(', ') : '—'}
              </div>
            `;
  })}
        </div>
      ` : nothing}
    </div>
  `;
}

export function renderAssistantMessageBody(msg, { onExpandToolCall } = {}) {
  if (msg.toolCall) return renderToolCallCard(msg.toolCall, { onExpand: onExpandToolCall });
  if (msg.uiArtifact) return renderUiArtifact(msg.uiArtifact);
  if (msg.questionResponse) return renderQuestionResponseCard(msg.questionResponse);
  return html`
    <div class="message-content">${renderMarkdown(msg.content)}</div>
  `;
}

function renderPermissionArguments(value) {
  let args = value;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return formatToolCallDetail(value);
    }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return formatToolCallDetail(value);
  }
  return html`
    <dl class="permission-arguments">
      ${Object.entries(args).map(([key, val]) => html`
        <div class="permission-argument">
          <dt>${key}</dt>
          <dd>${typeof val === 'string' ? val : JSON.stringify(val, null, 2)}</dd>
        </div>
      `)}
    </dl>
  `;
}

function renderPageLink(page) {
  const href = page.op === 'delete' ? undefined : editHref(page);
  const label = displayPath(page.path);
  return href
    ? html`<a class="page-change-path" href=${href} target="_blank" rel="noopener noreferrer">${label}</a>`
    : html`<span class="page-change-path">${label}</span>`;
}

// See docs/chat-ao-page-changes.md.
export function renderPageChangesCard(pageChanges, { onReviewChanges } = {}) {
  const pages = summarizeChanges(pageChanges?.changes);
  if (!pages.length) return nothing;
  return html`
    <div class="page-changes-card">
      <div class="page-changes-header">
        <span class="page-changes-title">${pages.length} ${pages.length === 1 ? 'page' : 'pages'} changed</span>
        ${onReviewChanges ? html`
          <button type="button" class="nx-action-btn nx-btn-sm" @click=${() => onReviewChanges(pageChanges.turnId)}>Review changes</button>
        ` : nothing}
      </div>
      <ul class="page-changes-list">
        ${pages.map((page) => html`
          <li class="page-change">
            <span class="page-change-op page-change-op-${page.op}">${PAGE_OP_LABELS[page.op]}</span>
            ${renderPageLink(page)}
          </li>
        `)}
      </ul>
    </div>
  `;
}

export function renderMessages({
  messages = [], thinking, onExpandToolCall, onReviewChanges,
} = {}) {
  const copies = getResponseCopies({ messages, thinking });
  return messages.map((msg, index) => {
    if (msg.pageChanges) {
      return msg.pageChanges.changes?.length ? html`
        <div class="message message-assistant">
          ${renderPageChangesCard(msg.pageChanges, { onReviewChanges })}
        </div>
      ` : nothing;
    }
    return msg.role === 'assistant' ? html`
      <div class="message message-assistant">
        ${renderAssistantMessageBody(msg, { onExpandToolCall })}
        ${copies.has(index) ? renderCopyButton(copies.get(index)) : nothing}
      </div>
    ` : html`
      <div class="message message-user">
        ${renderSelectionPills(msg)}
        <div class="message-content">${msg.content}</div>
      </div>
    `;
  });
}

// See docs/chat-ao-component.md#permission-requests for the nx-chat visual-parity rationale.
function renderPermissionRow(call, decisions, onDecide) {
  const detail = renderPermissionArguments(call.arguments);
  const decided = call.toolCallId in decisions;
  const toolName = /^[^\s]*_[^\s]*$/.test(call.toolName)
    ? call.toolName.replace(/_+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
    : call.toolName;
  const label = Object.hasOwn(PERMISSION_TOOL_LABELS, call.toolName)
    ? PERMISSION_TOOL_LABELS[call.toolName]
    : toolName;
  return html`
    <div class="permission-row">
      <span class="permission-row-tool" title=${call.toolName}>${label}</span>
      ${detail ? html`
        <details class="permission-row-details">
          <summary><svg class="permission-details-chevron" viewBox="0 0 10 10" aria-hidden="true"><use href=${CHEVRON_HREF}></use></svg>Details</summary>
          <div class="permission-row-detail">${detail}</div>
        </details>
      ` : nothing}
      ${decided ? html`
        <span class="permission-row-status permission-row-${decisions[call.toolCallId] ? 'approved' : 'rejected'}">
          ${decisions[call.toolCallId] ? 'approved' : 'rejected'}
        </span>
      ` : html`
        <div
          class="permission-row-buttons"
          @keydown=${(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onDecide(call.toolCallId, false);
      }}
        >
          <button type="button" class="nx-action-btn" @click=${() => onDecide(call.toolCallId, false)}>Reject<kbd>Esc</kbd></button>
          <button type="button" class="nx-btn-primary permission-approve-btn" @click=${() => onDecide(call.toolCallId, true)}>Approve<kbd>↵</kbd></button>
        </div>
      `}
    </div>
  `;
}

// See docs/chat-ao-component.md#permission-requests — decisions are
// collected per row locally; nothing is sent until every row has one.
export function renderPermissionCard(pending, { onDecide }) {
  if (!pending) return nothing;
  return html`
    <div class="permission-card">
      ${pending.calls.map((call) => renderPermissionRow(call, pending.decisions, onDecide))}
    </div>
  `;
}

export function renderPlanApprovalCard(pending, feedback, { onFeedbackText, onApprove, onReject }) {
  if (!pending) return nothing;
  return html`
    <div class="plan-approval-card">
      <span class="plan-approval-header">Review plan</span>
      <div class="message-content">${renderMarkdown(pending.planContent)}</div>
      <input
        type="text"
        class="plan-approval-feedback"
        placeholder="Optional feedback if rejecting…"
        .value=${feedback}
        @input=${(e) => onFeedbackText(e.target.value)}
      />
      <div class="plan-approval-buttons">
        <button type="button" class="nx-action-btn nx-btn-sm" @click=${onReject}>Reject</button>
        <button type="button" class="nx-btn-primary nx-btn-sm" @click=${onApprove}>Approve</button>
      </div>
    </div>
  `;
}
