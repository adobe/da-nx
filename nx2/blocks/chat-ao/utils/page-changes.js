// Derives the DA pages an agent changed from AO turn events.
// See docs/chat-ao-page-changes.md for the event shapes and "before" rules.

const SOURCE_PATH = /^\/source\/([^/]+)\/([^/]+)(\/.*)$/;
const DA_TOOL = /(?:^|_)da_(get_source|update_source|create_source|delete_source|copy_content|move_content)$/;
const SANDBOX_READONLY_TOOLS = new Set(['read', 'api_request']);

export const EMPTY_PAGE_STATE = Object.freeze({ pages: {}, files: {} });

export const PAGE_OP_LABELS = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  copy: 'Copied',
  move: 'Moved',
};

function parseJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function normalizePath(path) {
  if (!path) return undefined;
  const trimmed = `/${String(path).replace(/^\/+|\/+$/g, '')}`;
  return /\.[a-z0-9]+$/i.test(trimmed.split('/').at(-1)) ? trimmed : `${trimmed}.html`;
}

function pageKey({ org, site, path }) {
  return `${org}/${site}${path}`.toLowerCase();
}

function textOf(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.querySelector('main') ?? doc.body).textContent.replace(/\s+/g, ' ').trim();
}

function toCalls(events) {
  const results = new Map();
  events.forEach((event) => {
    if (event.type === 'tool_result') results.set(event.tool_call_id, event);
  });
  return events.flatMap((event) => {
    if (event.type !== 'assistant_message') return [];
    return (event.tool_calls ?? []).map((call) => {
      const resultEvent = results.get(call.id);
      return {
        id: call.id,
        name: call.name ?? '',
        args: parseJson(call.arguments ?? '{}') ?? {},
        status: resultEvent?.status,
        result: resultEvent?.result,
        at: resultEvent?.created_at ?? event.created_at,
      };
    });
  });
}

function apiResponse(result) {
  const parsed = parseJson(result);
  if (!parsed || typeof parsed !== 'object') return undefined;
  const ok = parsed.executed !== false && parsed.status_code >= 200 && parsed.status_code < 300;
  return { ok, statusCode: parsed.status_code, body: parsed.body };
}

function mcpContent(result) {
  const parsed = parseJson(result);
  if (typeof parsed === 'string') return parsed;
  if (parsed && typeof parsed === 'object') return parsed.content ?? parsed.body;
  return typeof result === 'string' ? result : undefined;
}

function sandboxContent({ files, args }) {
  const list = parseJson(args.files);
  if (!Array.isArray(list)) return typeof args.body === 'string' ? args.body : undefined;
  const file = list.find((f) => f?.field === 'data') ?? list[0];
  return file?.path ? files[file.path] : undefined;
}

// Normalizes one tool call into a page operation, or undefined if it isn't one.
function toOperation({ call, files }) {
  if (call.status !== 'success') return undefined;
  const { args } = call;

  if (call.name === 'api_request' && args.service === 'da-api') {
    const match = SOURCE_PATH.exec(args.path ?? '');
    const response = apiResponse(call.result);
    if (!match || !response?.ok) return undefined;
    const [, org, site, path] = match;
    const method = (args.method ?? 'GET').toUpperCase();
    const target = { org, site, path };
    if (method === 'GET') {
      return typeof response.body === 'string' ? { kind: 'read', ...target, html: response.body } : undefined;
    }
    if (method === 'DELETE') return { kind: 'delete', ...target };
    if (method !== 'POST' && method !== 'PUT') return undefined;
    const { __tool_context: toolContext } = args; // eslint-disable-line no-underscore-dangle
    const created = response.statusCode === 201 || toolContext?.op_type === 'create';
    return {
      kind: 'write', created, ...target, html: sandboxContent({ files, args }),
    };
  }

  const [, daOp] = DA_TOOL.exec(call.name) ?? [];
  if (!daOp) return undefined;
  const org = args.org ?? args.owner;
  const site = args.repo ?? args.site;
  if (!org || !site) return undefined;
  if (daOp === 'copy_content' || daOp === 'move_content') {
    const path = normalizePath(args.sourcePath);
    const destination = normalizePath(args.destinationPath);
    if (!path || !destination) return undefined;
    return {
      kind: daOp === 'copy_content' ? 'copy' : 'move', org, site, path, destination,
    };
  }
  const path = normalizePath(args.path);
  if (!path) return undefined;
  if (daOp === 'get_source') return { kind: 'read', org, site, path, html: mcpContent(call.result) };
  if (daOp === 'delete_source') return { kind: 'delete', org, site, path };
  return {
    kind: 'write',
    created: daOp === 'create_source',
    org,
    site,
    path,
    html: typeof args.content === 'string' ? args.content : undefined,
  };
}

function trackSandbox({ call, files }) {
  if (call.status !== 'success' || typeof call.args.path !== 'string') return files;
  if (call.name === 'write' && typeof call.args.content === 'string') {
    return { ...files, [call.args.path]: call.args.content };
  }
  if (SANDBOX_READONLY_TOOLS.has(call.name) || !(call.args.path in files)) return files;
  // Any other tool touching a staged file (e.g. an edit) makes its content unknown.
  const { [call.args.path]: _, ...rest } = files;
  return rest;
}

function beforeFrom(observation) {
  if (!observation) return { html: null, source: 'none' };
  return {
    html: observation.html ?? null,
    source: observation.source,
    at: observation.at,
    ...(observation.turnId && { turnId: observation.turnId }),
  };
}

const EMPTY_BEFORE = { html: '', source: 'empty' };

function applyOperation({
  state, op, call, turnId,
}) {
  const key = pageKey(op);
  const observation = state.pages[key];
  const base = {
    id: call.id, turnId, at: call.at, tool: call.name, org: op.org, site: op.site, path: op.path,
  };

  if (op.kind === 'read') {
    if (typeof op.html !== 'string') return { state };
    const modified = observation?.changeId && observation.html != null
      && textOf(observation.html) !== textOf(op.html) ? observation.changeId : undefined;
    const pages = { ...state.pages, [key]: { html: op.html, source: 'read', at: call.at, turnId } };
    return { state: { ...state, pages }, modified };
  }

  if (op.kind === 'write') {
    const deleted = observation?.deleted;
    const isCreate = op.created && (!observation || deleted);
    const change = {
      ...base,
      op: isCreate ? 'create' : 'update',
      before: isCreate || deleted ? EMPTY_BEFORE : beforeFrom(observation),
      after: { html: op.html ?? null },
    };
    const pages = {
      ...state.pages,
      [key]: {
        html: op.html ?? null, source: 'write', at: call.at, turnId, changeId: call.id,
      },
    };
    return { state: { ...state, pages }, change };
  }

  if (op.kind === 'delete') {
    const change = {
      ...base, op: 'delete', before: beforeFrom(observation), after: { html: null },
    };
    const pages = {
      ...state.pages,
      [key]: {
        html: '', source: 'write', at: call.at, turnId, changeId: call.id, deleted: true,
      },
    };
    return { state: { ...state, pages }, change };
  }

  const destKey = pageKey({ ...op, path: op.destination });
  const destObservation = state.pages[destKey];
  const change = {
    ...base,
    op: op.kind,
    destination: op.destination,
    before: destObservation && !destObservation.deleted
      ? beforeFrom(destObservation) : EMPTY_BEFORE,
    after: { html: observation?.html ?? null },
  };
  const pages = {
    ...state.pages,
    [destKey]: {
      html: observation?.html ?? null, source: 'write', at: call.at, turnId, changeId: call.id,
    },
    ...(op.kind === 'move' && {
      [key]: {
        html: '', source: 'write', at: call.at, turnId, changeId: call.id, deleted: true,
      },
    }),
  };
  return { state: { ...state, pages }, change };
}

// Folds one turn's events into the running page state. Returns the turn's
// successful page changes plus ids of earlier changes a later read contradicts.
export function collectTurnChanges({ state = EMPTY_PAGE_STATE, turnId, events = [] }) {
  return toCalls(events).reduce((acc, call) => {
    const files = trackSandbox({ call, files: acc.state.files });
    const op = toOperation({ call, files: acc.state.files });
    const withFiles = { ...acc.state, files };
    if (!op) return { ...acc, state: withFiles };
    const { state: next, change, modified } = applyOperation({
      state: withFiles, op, call, turnId,
    });
    return {
      state: next,
      changes: change ? [...acc.changes, change] : acc.changes,
      modifiedIds: modified ? [...acc.modifiedIds, modified] : acc.modifiedIds,
    };
  }, { state, changes: [], modifiedIds: [] });
}

export function isPageTool(name) {
  return name === 'api_request' || DA_TOOL.test(name ?? '');
}

export function hasPageActivity(events = []) {
  return toCalls(events).some((call) => isPageTool(call.name));
}

// Marks earlier changes that a later read contradicted (e.g. a collab session
// overwrote the agent's write). Works across turn boundaries.
export function markModified({ changes, modifiedIds }) {
  if (!modifiedIds.length) return changes;
  const ids = new Set(modifiedIds);
  return changes.map((change) => (ids.has(change.id)
    ? { ...change, modifiedLater: true } : change));
}

function markModifiedInMessages({ messages, modifiedIds }) {
  if (!modifiedIds.length) return messages;
  return messages.map((msg) => (msg.pageChanges
    ? {
      ...msg,
      pageChanges: {
        ...msg.pageChanges,
        changes: markModified({ changes: msg.pageChanges.changes, modifiedIds }),
      },
    }
    : msg));
}

// Adds (or replaces) a turn's page-changes entry. Prior turns' entries carry
// the running page state, so no extra history fetch is needed.
export function withTurnPageChanges({
  messages, turnId, events, index = messages.length,
}) {
  if (!hasPageActivity(events)) return messages;
  const existing = messages.findIndex((msg) => msg.pageChanges?.turnId === turnId);
  const rest = existing < 0 ? messages : messages.filter((_, i) => i !== existing);
  const insertAt = Math.min(existing >= 0 && existing < index ? index - 1 : index, rest.length);
  const prior = rest.slice(0, insertAt).findLast((msg) => msg.pageChanges)?.pageChanges.state;
  const { state, changes, modifiedIds } = collectTurnChanges({ state: prior, turnId, events });
  const entry = { role: 'assistant', pageChanges: { turnId, changes, state } };
  const updated = markModifiedInMessages({ messages: rest, modifiedIds });
  return [...updated.slice(0, insertAt), entry, ...updated.slice(insertAt)];
}

export function allPageChanges(messages = []) {
  return messages.reduce(({ turns, prompt }, msg) => {
    if (msg.role === 'user') return { turns, prompt: msg.content };
    if (!msg.pageChanges?.changes.length) return { turns, prompt };
    const { turnId, changes } = msg.pageChanges;
    return { turns: [...turns, { turnId, prompt, changes }], prompt };
  }, { turns: [], prompt: undefined }).turns;
}

// One entry per affected page with its net operation for the turn.
export function summarizeChanges(changes = []) {
  const pages = changes.reduce((acc, change) => {
    const path = change.destination ?? change.path;
    const key = pageKey({ ...change, path });
    const prev = acc[key];
    const op = prev?.op === 'create' && change.op !== 'delete' ? 'create' : change.op;
    return {
      ...acc,
      [key]: {
        org: change.org, site: change.site, path, op, modifiedLater: !!change.modifiedLater,
      },
    };
  }, {});
  return Object.values(pages);
}

export function displayPath(path) {
  return path?.replace(/\.html$/, '') ?? '';
}

export function editHref({ org, site, path }) {
  const [, ext] = /\.(html|json)$/.exec(path ?? '') ?? [];
  if (!ext) return undefined;
  const view = ext === 'html' ? 'edit' : 'sheet';
  return `/${view}#/${org}/${site}${path.slice(0, -(ext.length + 1))}`;
}

function versionTime(entry) {
  return entry.timestamp ?? Date.parse(entry['version-date']);
}

function versionId({ entry, org, site }) {
  if (entry.version) return entry.version;
  const prefix = `/versionsource/${org}/${site}/`;
  const idx = entry.url?.indexOf(prefix) ?? -1;
  return idx >= 0 ? entry.url.slice(idx + prefix.length) : undefined;
}

// Picks the newest stored version that predates the change and has content.
export function pickApproximateVersion({ entries = [], change }) {
  const writtenAt = Date.parse(change.at);
  return entries
    .map((entry) => ({
      entry,
      at: versionTime(entry),
      versionId: versionId({ entry, org: change.org, site: change.site }),
    }))
    .filter(({ at, versionId: id }) => id && Number.isFinite(at) && !(at >= writtenAt))
    .sort((a, b) => b.at - a.at)[0];
}

// Lazily resolves a missing "before" from da-admin versions. Never throws.
export async function resolveApproximateBefore({ change, api }) {
  if (change.before?.source !== 'none') return change.before;
  try {
    const { org, site, path } = change;
    const listResp = await api.versions.list({ org, site, path });
    if (!listResp.ok) return { html: null, source: 'none' };
    const entries = await listResp.json();
    const list = Array.isArray(entries) ? entries : [];
    const picked = pickApproximateVersion({ entries: list, change });
    if (!picked) return { html: null, source: 'none' };
    const resp = await api.versions.get({
      org, site, path, versionId: picked.versionId,
    });
    if (!resp.ok) return { html: null, source: 'none' };
    return {
      html: await resp.text(),
      source: 'version',
      at: new Date(picked.at).toISOString(),
      versionId: picked.versionId,
      approximate: true,
    };
  } catch {
    return { html: null, source: 'none' };
  }
}
