// Derives the DA pages an agent changed from AO turn events.
// See docs/chat-ao-page-changes.md for the event shapes and "before" rules.

const SOURCE_PATH = /^\/source\/([^/]+)\/([^/]+)(\/.*)$/;
const DA_TOOL = /(?:^|_)da_(get_source|update_source|create_source|delete_source|copy_content|move_content)$/;
const AEM_API_TOOL = /(?:^|_)(read|write)-api$/;
const DA_SOURCE_MARKER = /@@DA_SOURCE@@([\s\S]*?)@@DA_SOURCE@@/;
const SHELL_TOKEN = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
const SANDBOX_READONLY_TOOLS = new Set(['read', 'grep', 'glob', 'api_request']);
// Restore points are created by the same script call; allow for clock skew.
const RESTORE_POINT_SKEW_MS = 5000;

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
  const children = new Map();
  events.forEach((event) => {
    if (event.type !== 'tool_result') return;
    results.set(event.tool_call_id, event);
    const parent = event.parent_tool_call_id;
    if (!parent) return;
    const child = {
      name: event.tool_name ?? '', status: event.status, result: event.result, at: event.created_at,
    };
    children.set(parent, [...(children.get(parent) ?? []), child]);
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
        startedAt: event.created_at,
        at: resultEvent?.created_at ?? event.created_at,
        children: children.get(call.id) ?? [],
      };
    });
  });
}

function shellTokens(command) {
  return [...String(command).matchAll(SHELL_TOKEN)]
    .map(([, double, single, bare]) => double?.replace(/\\(.)/g, '$1') ?? single ?? bare);
}

// Coworker's skills run `python3 …/da_source.py <read|write> --org … --repo … --path …`,
// which calls AEM__read-api / AEM__write-api from the sandbox.
function daSourceCommand(command) {
  if (typeof command !== 'string' || !command.includes('da_source.py')) return undefined;
  const tokens = shellTokens(command);
  const start = tokens.findIndex((token) => /(?:^|\/)da_source\.py$/.test(token));
  if (start < 0 || !tokens[start + 1]) return undefined;
  const flags = {};
  for (let i = start + 2; i < tokens.length && !/^(&&|\|\||;|\|)$/.test(tokens[i]); i += 1) {
    const [, name, inline] = /^--([^=]+)(?:=(.*))?$/.exec(tokens[i]) ?? [];
    if (name && inline !== undefined) flags[name] = inline;
    else if (name) {
      flags[name] = tokens[i + 1];
      i += 1;
    }
  }
  return { action: tokens[start + 1], flags };
}

// The script prints one JSON object; the sandbox may append "Exit code: N".
function scriptOutput(result) {
  const text = typeof result === 'string' ? result : JSON.stringify(result ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? parseJson(text.slice(start, end + 1)) : undefined;
}

function daSourcePayload(result) {
  const [, json] = DA_SOURCE_MARKER.exec(typeof result === 'string' ? result : '') ?? [];
  return json ? parseJson(json) : undefined;
}

const isOkStatus = (status) => status >= 200 && status < 300;

function daSourceReadBody(children) {
  return children
    .filter((child) => child.status === 'success' && AEM_API_TOOL.exec(child.name)?.[1] === 'read')
    .map((child) => daSourcePayload(child.result))
    .findLast((payload) => isOkStatus(payload?.status) && typeof payload.body === 'string')?.body;
}

function daSourceOperation({ call, files }) {
  const command = daSourceCommand(call.args.command);
  if (!command) return undefined;
  const { action, flags } = command;
  const org = flags.org ?? flags.owner;
  const site = flags.repo ?? flags.site;
  const path = normalizePath(flags.path);
  const output = scriptOutput(call.result);
  if (!org || !site || !path || output?.success !== true) return undefined;
  const target = { org, site, path };
  if (action === 'read') {
    const html = daSourceReadBody(call.children);
    return typeof html === 'string' ? {
      kind: 'read', ...target, html, file: flags.out,
    } : undefined;
  }
  if (action !== 'write' || !isOkStatus(output.status)) return undefined;
  const { __tool_context: toolContext } = call.args; // eslint-disable-line no-underscore-dangle
  const label = flags['snapshot-label'];
  const restorePoint = label && isOkStatus(output.snapshot_status)
    ? { label, from: call.startedAt, to: call.at } : undefined;
  return {
    kind: 'write',
    created: output.status === 201 || toolContext?.op_type === 'create',
    ...target,
    html: flags.file ? files[flags.file] : undefined,
    ...(restorePoint && { restorePoint }),
  };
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

  if (typeof args.command === 'string') return daSourceOperation({ call, files });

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

function dropFile(files, path) {
  const { [path]: _, ...rest } = files;
  return rest;
}

function applyEdit({ content, args }) {
  const { old_string: from, new_string: to, replace_all: all } = args;
  if (typeof from !== 'string' || typeof to !== 'string' || !from || !content.includes(from)) {
    return undefined;
  }
  return all ? content.replaceAll(from, () => to) : content.replace(from, () => to);
}

function trackShell({ command, files, op }) {
  const daSource = daSourceCommand(command);
  if (op?.kind === 'read' && op.file) return { ...files, [op.file]: op.html };
  if (daSource) {
    const { out } = daSource.flags;
    return daSource.action === 'read' && out in files ? dropFile(files, out) : files;
  }
  // Any other command that mentions a staged file may have changed it.
  return Object.keys(files).filter((path) => command.includes(path)).reduce(dropFile, files);
}

function trackSandbox({ call, files, op }) {
  if (call.status !== 'success') return files;
  const { args } = call;
  if (typeof args.command === 'string') return trackShell({ command: args.command, files, op });
  if (typeof args.path !== 'string') return files;
  if (call.name === 'write' && typeof args.content === 'string') {
    return { ...files, [args.path]: args.content };
  }
  if (SANDBOX_READONLY_TOOLS.has(call.name) || !(args.path in files)) return files;
  const edited = call.name === 'edit' ? applyEdit({ content: files[args.path], args }) : undefined;
  return edited === undefined ? dropFile(files, args.path) : { ...files, [args.path]: edited };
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
      ...(op.restorePoint && !isCreate && { restorePoint: op.restorePoint }),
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
    const op = toOperation({ call, files: acc.state.files });
    const files = trackSandbox({ call, files: acc.state.files, op });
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
  return name === 'api_request' || DA_TOOL.test(name ?? '') || AEM_API_TOOL.test(name ?? '');
}

// Live tool calls carry `arguments` as an object or a JSON string. A shell call
// whose arguments are not known yet is a candidate, as it may run da_source.py.
export function isPageCall({ name, args } = {}) {
  if (isPageTool(name)) return true;
  if (args === undefined || args === null) return name === 'bash';
  const command = typeof args === 'string' ? args : args.command;
  return typeof command === 'string' && command.includes('da_source.py');
}

export function hasPageActivity(events = []) {
  return toCalls(events).some((call) => isPageCall({ name: call.name, args: call.args })
    || call.children.some((child) => isPageTool(child.name)));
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

// The restore point da_source.py saved during the write call, newest first.
export function pickRestorePoint({ entries = [], change }) {
  const { label, from, to } = change.restorePoint ?? {};
  const start = Date.parse(from) - RESTORE_POINT_SKEW_MS;
  const end = Date.parse(to) + RESTORE_POINT_SKEW_MS;
  if (!label || !Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  return entries
    .filter((entry) => (entry.label ?? entry.comment) === label)
    .map((entry) => ({
      entry,
      at: versionTime(entry),
      versionId: versionId({ entry, org: change.org, site: change.site }),
    }))
    .filter(({ at, versionId: id }) => id && at >= start && at <= end)
    .sort((a, b) => b.at - a.at)[0];
}

async function listVersions({ change, api }) {
  const { org, site, path } = change;
  const resp = await api.versions.list({ org, site, path });
  if (!resp.ok) return [];
  const entries = await resp.json();
  return Array.isArray(entries) ? entries : [];
}

async function versionBefore({ change, api, picked }) {
  const { org, site, path } = change;
  const resp = await api.versions.get({
    org, site, path, versionId: picked.versionId,
  });
  if (!resp.ok) return undefined;
  return {
    html: await resp.text(),
    at: new Date(picked.at).toISOString(),
    versionId: picked.versionId,
  };
}

// Lazily resolves the "before" from da-admin versions: the write's own restore
// point (exact) wins, then the newest older version (approximate). Never throws.
export async function resolveBefore({ change, api }) {
  const known = change.before ?? { html: null, source: 'none' };
  if (!change.restorePoint && known.source !== 'none') return known;
  try {
    const entries = await listVersions({ change, api });
    const restorePoint = change.restorePoint && pickRestorePoint({ entries, change });
    const exact = restorePoint && await versionBefore({ change, api, picked: restorePoint });
    if (exact) return { ...exact, source: 'restore-point', label: change.restorePoint.label };
    if (known.source !== 'none') return known;
    const picked = pickApproximateVersion({ entries, change });
    const approximate = picked && await versionBefore({ change, api, picked });
    return approximate ? { ...approximate, source: 'version', approximate: true } : known;
  } catch {
    return known;
  }
}
