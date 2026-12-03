// Page-level summary of one chat turn, published as CHAT_EVENT.TURN_PROGRESS.
// Only pages the agent changes are listed; reading a page does not add it.

export const PAGE_STATUS = {
  NEEDS_APPROVAL: 'needs-approval',
  WORKING: 'working',
  FAILED: 'failed',
  REJECTED: 'rejected',
  DONE: 'done',
};

// Page-changing tools: da-agent names them content_<verb>, Coworker <verb>_content or
// <verb>_source. Matched by suffix so prefixed (e.g. "da__") names count too.
const CHANGE_TOOL = /(^|[_.:])(content_(create|update|delete|copy|move)|(create|update|delete|copy|move)_(content|source))$/;
const COPY_TOOL = /(^|[_.:])(content_copy|copy_(content|source))$/;

export const isChangeTool = (toolName) => CHANGE_TOOL.test(toolName ?? '');

const PATH_FIELDS = ['path', 'sourcePath', 'destinationPath'];

// Mirrors da-agent's ensureHtmlExtension, so "docs/a" and "/docs/a.html" are one page.
function normalizePath(path) {
  const trimmed = path.trim().replace(/^\/+/, '');
  const last = trimmed.split('/').pop() ?? '';
  return last.includes('.') ? trimmed : `${trimmed}.html`;
}

let traceSequence = 0;

export function traceChat(step, details = {}) {
  if (new URLSearchParams(window.location.search).get('chat-trace') !== 'true') return;
  traceSequence += 1;
  // Snapshot only explicitly selected metadata, never prompts or raw server payloads.
  // eslint-disable-next-line no-console
  console.log(`[chat-trace #${traceSequence}] ${step}`, JSON.stringify(details));
}

function parseInput(input) {
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input);
  } catch {
    traceChat('turn-activity.js.parseInput: invalid JSON; no page paths extracted');
    return undefined;
  }
}

// Listing a folder only finds candidates; it doesn't identify a page to work on.
const isListing = (toolName) => /(^|_)list$/.test(toolName ?? '');

export function toolPaths(toolName, input) {
  traceChat('turn-activity.js.toolPaths: extracting page paths', { toolName });
  if (isListing(toolName)) {
    traceChat('turn-activity.js.toolPaths: skipped folder listing', { toolName });
    return [];
  }
  const args = parseInput(input);
  if (!args || typeof args !== 'object') {
    traceChat('turn-activity.js.toolPaths: no usable input', { toolName });
    return [];
  }
  // Copying leaves the source page unchanged.
  const fields = COPY_TOOL.test(toolName ?? '') ? ['destinationPath'] : PATH_FIELDS;
  const paths = fields
    .map((field) => args[field])
    .filter((value) => typeof value === 'string' && value.trim())
    .map(normalizePath);
  const uniquePaths = [...new Set(paths)];
  traceChat('turn-activity.js.toolPaths: extracted paths', { toolName, paths: uniquePaths });
  return uniquePaths;
}

function pageStatus(callStatuses, turnCompleted, turnEnded) {
  if (turnEnded) {
    if (turnCompleted && callStatuses.every((status) => status === PAGE_STATUS.DONE)) {
      return PAGE_STATUS.DONE;
    }
    if (callStatuses.every((status) => status === PAGE_STATUS.REJECTED)) {
      return PAGE_STATUS.REJECTED;
    }
    return PAGE_STATUS.FAILED;
  }
  if (callStatuses.includes(PAGE_STATUS.NEEDS_APPROVAL)) return PAGE_STATUS.NEEDS_APPROVAL;
  if (callStatuses.includes(PAGE_STATUS.WORKING)) return PAGE_STATUS.WORKING;
  if (callStatuses.includes(PAGE_STATUS.FAILED)) return PAGE_STATUS.FAILED;
  if (callStatuses.includes(PAGE_STATUS.REJECTED)) return PAGE_STATUS.REJECTED;
  return PAGE_STATUS.WORKING;
}

/**
 * @param {{ toolName?: string, input?: object|string, status: string, change?: boolean }[]} calls
 *   Tool calls in the order they were made. `status` is the call's own state as a
 *   PAGE_STATUS (`done` meaning the call succeeded). `change` marks a page-changing
 *   call whose name isn't recognized, such as one gated behind user permission.
 * @param {boolean} turnCompleted Whether the turn finished successfully.
 * @param {boolean} turnEnded Whether the turn ended, including error or interruption.
 * @returns {{ path: string, status: string }[]} One entry per changed page, first-seen order.
 */
export function summarizePages(calls, turnCompleted = false, turnEnded = turnCompleted) {
  traceChat('turn-activity.js.summarizePages: combining tool calls', { callCount: calls.length });
  const pages = new Map();
  calls
    .filter((call) => call.change || isChangeTool(call.toolName))
    .forEach(({ toolName, input, status }) => {
      toolPaths(toolName, input).forEach((path) => {
        if (!pages.has(path)) pages.set(path, []);
        pages.get(path).push(status);
      });
    });
  const summary = [...pages].map(([path, callStatuses]) => ({
    path,
    status: pageStatus(callStatuses, turnCompleted, turnEnded),
  }));
  traceChat('turn-activity.js.summarizePages: page summary ready', { pages: summary });
  return summary;
}
