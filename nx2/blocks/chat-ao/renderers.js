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

export function renderTaskList(tasks, {
  onDismiss, expanded = true, onToggle, label,
} = {}) {
  if (!tasks?.length) return nothing;
  const completed = tasks.filter((task) => task.status === 'completed').length;
  return html`
    <div class="task-list-wrap">
      <details class="task-list" ?open=${expanded} @toggle=${(event) => onToggle?.(event.currentTarget.open)}>
        <summary class="task-list-header" aria-label=${label ? `Tasks for ${label}` : 'Tasks'}>
          <svg class="task-list-chevron" viewBox="0 0 10 10" aria-hidden="true"><use href=${CHEVRON_HREF}></use></svg>
          <span class="task-list-label" title=${label ?? 'Tasks'}>
            Tasks${label ? html` &middot; ${label}` : nothing}
          </span>
          <span class="task-list-count" role="status">${completed}/${tasks.length} completed</span>
        </summary>
        <ol>
          ${tasks.map((task, index) => {
    const done = task.status === 'completed';
    const active = task.status === 'in_progress';
    const subject = active && task.active_form ? task.active_form : task.subject;
    const description = task.result || task.description;
    const statusLabel = {
      pending: 'Pending', in_progress: 'In progress', completed: 'Completed',
    }[task.status];
    return html`
            <li class="task-item task-${task.status.replaceAll('_', '-')}">
              <span class="task-status" role="img" aria-label=${statusLabel}>
                ${active ? html`<span class="nx-loading-spinner"></span>` : nothing}
                ${done ? html`<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 8 3 3 5-6"></path></svg>` : nothing}
              </span>
              <span class="task-number">${index + 1}</span>
              <div class="task-detail">
                <span class="task-subject" title=${subject}>${subject}</span>
                ${description ? html`<div class="task-result" title=${description}>${description}</div>` : nothing}
              </div>
            </li>
          `;
  })}
        </ol>
      </details>
      <button
        type="button"
        class="task-list-close"
        aria-label="Dismiss tasks"
        title="Dismiss tasks"
        @click=${onDismiss}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"></path></svg>
      </button>
    </div>
  `;
}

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

function isRoutineTaskCall(toolCall) {
  return ['task_create', 'task_update'].includes(toolCall?.toolName)
    && toolCall.status !== 'error';
}

function renderTaskRecovery({ batch, onShowTasks }) {
  const completed = batch.tasks.filter((task) => task.status === 'completed').length;
  return html`
    <button
      type="button"
      class="task-reopen"
      data-task-batch-id=${batch.id}
      title=${batch.label ?? 'View tasks'}
      aria-label=${`View tasks${batch.label ? ` for ${batch.label}` : ''}, ${completed} of ${batch.tasks.length} completed`}
      @click=${() => onShowTasks(batch.id)}
    >View tasks &middot; ${completed}/${batch.tasks.length}</button>
  `;
}

export function renderAssistantMessageBody(msg, {
  onExpandToolCall, onShowTasks, taskBatch,
} = {}) {
  if (msg.toolCall) {
    const hideTaskCall = isRoutineTaskCall(msg.toolCall);
    if (hideTaskCall && !taskBatch) return nothing;
    return html`
      <div class="tool-call-activity">
        ${hideTaskCall ? nothing : renderToolCallCard(msg.toolCall, { onExpand: onExpandToolCall })}
        ${taskBatch ? renderTaskRecovery({ batch: taskBatch, onShowTasks }) : nothing}
      </div>
    `;
  }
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

export function renderMessages({
  messages = [], thinking, onExpandToolCall, onShowTasks, taskBatches = [], visibleTaskBatchId,
} = {}) {
  const copies = getResponseCopies({ messages, thinking });
  const recoveries = new Map((onShowTasks ? taskBatches : [])
    .filter((batch) => batch.tasks.length && batch.id !== visibleTaskBatchId)
    .map((batch) => [batch.anchorId, batch]));
  const messageAnchors = new Set(messages.map((msg, index) => (
    msg.toolCall?.toolCallId ?? msg.toolCall?.turnId ?? `history:${index}`
  )));
  const promptRecoveries = new Map([...recoveries.values()]
    .filter((batch) => batch.promptIndex >= 0 && !messageAnchors.has(batch.anchorId))
    .map((batch) => [batch.promptIndex, batch]));
  const rendered = messages.map((msg, index) => {
    const anchorId = msg.toolCall?.toolCallId ?? msg.toolCall?.turnId ?? `history:${index}`;
    const taskBatch = recoveries.get(anchorId);
    recoveries.delete(anchorId);
    const promptBatch = msg.role === 'user' ? promptRecoveries.get(index) : undefined;
    if (promptBatch) recoveries.delete(promptBatch.anchorId);
    if (msg.role === 'assistant' && isRoutineTaskCall(msg.toolCall) && !taskBatch) {
      return nothing;
    }
    return msg.role === 'assistant' ? html`
    <div class="message message-assistant">
      ${renderAssistantMessageBody(msg, {
    onExpandToolCall,
    onShowTasks,
    taskBatch,
  })}
      ${copies.has(index) ? renderCopyButton(copies.get(index)) : nothing}
    </div>
  ` : html`
    <div class="message message-user">
      ${renderSelectionPills(msg)}
      <div class="message-content">${msg.content}</div>
    </div>
    ${promptBatch ? html`
      <div class="message message-assistant">
        ${renderTaskRecovery({ batch: promptBatch, onShowTasks })}
      </div>
    ` : nothing}
  `;
  });
  return [...rendered, ...[...recoveries.values()].map((batch) => html`
    <div class="message message-assistant">
      ${renderTaskRecovery({ batch, onShowTasks })}
    </div>
  `)];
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
