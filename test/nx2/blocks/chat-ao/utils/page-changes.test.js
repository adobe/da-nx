import { expect } from '@esm-bundle/chai';
import {
  collectTurnChanges, withTurnPageChanges, allPageChanges, summarizeChanges, hasPageActivity,
  editHref, pickApproximateVersion, pickRestorePoint, resolveBefore, isPageCall,
} from '../../../../../nx2/blocks/chat-ao/utils/page-changes.js';

const SOURCE = '/source/andreas-haller/eds-coworker';
const page = (body) => `<body>\n  <header></header>\n  <main><div>${body}</div></main>\n  <footer></footer>\n</body>\n`;
const apiResult = (statusCode, body) => JSON.stringify({
  executed: true, status_code: statusCode, error: null, body, elapsed_s: 0.5,
});

// Mirrors the AO /events/turn shape: one assistant_message per call plus its tool_result.
function call({
  id, name, args, status = 'success', result = '', at = '2026-11-30T13:28:00Z', endAt = at, children = [],
}) {
  return [
    { type: 'assistant_message', created_at: at, tool_calls: [{ id, name, arguments: JSON.stringify(args) }] },
    ...children.map((child, i) => ({
      type: 'tool_result',
      tool_call_id: `ptc_${id}_${i}`,
      parent_tool_call_id: id,
      caller: 'code_execution',
      status: 'success',
      created_at: endAt,
      ...child,
    })),
    {
      type: 'tool_result', tool_call_id: id, status, result, created_at: endAt,
    },
  ];
}

const read = ({ id, path, html }) => call({
  id,
  name: 'api_request',
  args: { service: 'da-api', path: `${SOURCE}${path}`, __tool_context: { op_type: 'read' } },
  result: apiResult(200, html),
});

const stage = ({ id, file, html }) => call({
  id, name: 'write', args: { path: file, content: html }, result: `Wrote file: ${file}`,
});

const post = ({
  id, path, file, statusCode = 200, opType = 'update', at,
}) => call({
  id,
  name: 'api_request',
  at,
  args: {
    service: 'da-api',
    path: `${SOURCE}${path}`,
    method: 'POST',
    files: JSON.stringify([{ field: 'data', path: file, filename: 'x.html', content_type: 'text/html' }]),
    __tool_context: { op_type: opType },
  },
  result: apiResult(statusCode, { source: { editUrl: 'https://da.live/edit#/x' } }),
});

const ORIGINAL = page('<p>aaabbb</p><p>ccc</p>');
const FIRST_EDIT = page('<h1>Agent diff test</h1><p>ccc</p>');
const NEW_PAGE = page('<h1>Agent diff test</h1><p>Created by the agent.</p>');
const SECOND_EDIT = page('<h1>Agent diff test</h1><p>ccc</p><p>second edit</p>');

// Turn 1 of a recorded Coworker session: read, stage two files, update + create.
const TURN_1 = [
  ...read({ id: 'r1', path: '/test.html', html: ORIGINAL }),
  ...stage({ id: 'w1', file: '/tmp/test.html', html: FIRST_EDIT }),
  ...stage({ id: 'w2', file: '/tmp/new.html', html: NEW_PAGE }),
  ...post({ id: 'p1', path: '/test.html', file: '/tmp/test.html' }),
  ...post({
    id: 'p2', path: '/new.html', file: '/tmp/new.html', statusCode: 201, opType: 'create',
  }),
];

// Turn 2: the page was reverted by someone else, the agent edits again, a DELETE is blocked.
const TURN_2 = [
  ...read({ id: 'r2', path: '/test.html', html: ORIGINAL }),
  ...stage({ id: 'w3', file: '/tmp/test2.html', html: SECOND_EDIT }),
  ...post({ id: 'p3', path: '/test.html', file: '/tmp/test2.html' }),
  ...call({
    id: 'd1',
    name: 'api_request',
    status: 'error',
    args: { service: 'da-api', path: `${SOURCE}/new.html`, method: 'DELETE' },
    result: 'The DELETE method is disabled by your administrator.',
  }),
];

describe('page-changes collectTurnChanges', () => {
  it('derives updates and creates from staged sandbox files and da-api writes', () => {
    const { changes } = collectTurnChanges({ turnId: 't1', events: TURN_1 });

    expect(changes.map(({ id, op, path }) => ({ id, op, path }))).to.deep.equal([
      { id: 'p1', op: 'update', path: '/test.html' },
      { id: 'p2', op: 'create', path: '/new.html' },
    ]);
    expect(changes[0]).to.include({ org: 'andreas-haller', site: 'eds-coworker', turnId: 't1' });
    expect(changes[0].before).to.include({ html: ORIGINAL, source: 'read', turnId: 't1' });
    expect(changes[0].after).to.deep.equal({ html: FIRST_EDIT });
    expect(changes[1].before).to.deep.equal({ html: '', source: 'empty' });
    expect(changes[1].after).to.deep.equal({ html: NEW_PAGE });
  });

  it('uses the previous write as the exact before of a later write to the same page', () => {
    const events = [
      ...stage({ id: 'w1', file: '/tmp/a.html', html: FIRST_EDIT }),
      ...post({ id: 'p1', path: '/test.html', file: '/tmp/a.html' }),
      ...stage({ id: 'w2', file: '/tmp/a.html', html: SECOND_EDIT }),
      ...post({ id: 'p2', path: '/test.html', file: '/tmp/a.html' }),
    ];

    const { changes } = collectTurnChanges({ turnId: 't1', events });

    expect(changes[0].before).to.deep.equal({ html: null, source: 'none' });
    expect(changes[1].before).to.include({ html: FIRST_EDIT, source: 'write' });
    expect(changes[1].after.html).to.equal(SECOND_EDIT);
  });

  it('ignores failed tool calls and unsuccessful HTTP responses', () => {
    const events = [
      ...stage({ id: 'w1', file: '/tmp/a.html', html: FIRST_EDIT }),
      ...post({
        id: 'p1', path: '/test.html', file: '/tmp/a.html', statusCode: 403,
      }),
      ...call({
        id: 'p2', name: 'api_request', status: 'error', args: { service: 'da-api', path: `${SOURCE}/x.html`, method: 'POST' },
      }),
    ];

    expect(collectTurnChanges({ turnId: 't1', events }).changes).to.deep.equal([]);
  });

  it('forgets staged content another tool touched', () => {
    const events = [
      ...stage({ id: 'w1', file: '/tmp/a.html', html: FIRST_EDIT }),
      ...call({ id: 'e1', name: 'edit', args: { path: '/tmp/a.html', old: 'a', new: 'b' } }),
      ...post({ id: 'p1', path: '/test.html', file: '/tmp/a.html' }),
    ];

    const [change] = collectTurnChanges({ turnId: 't1', events }).changes;

    expect(change.after).to.deep.equal({ html: null });
  });

  it('supports DA MCP tools regardless of their server prefix', () => {
    const events = [
      ...call({
        id: 'g1',
        name: 'da__da_get_source',
        args: { org: 'o', repo: 's', path: 'docs/page' },
        result: ORIGINAL,
      }),
      ...call({
        id: 'u1',
        name: 'experience-workspace_da_update_source',
        args: {
          org: 'o', repo: 's', path: '/docs/page', content: FIRST_EDIT,
        },
      }),
      ...call({
        id: 'm1',
        name: 'da__da_move_content',
        args: {
          org: 'o', repo: 's', sourcePath: '/docs/page', destinationPath: '/docs/moved',
        },
      }),
      ...call({ id: 'x1', name: 'da__da_delete_source', args: { org: 'o', repo: 's', path: '/docs/moved' } }),
    ];

    const { changes } = collectTurnChanges({ turnId: 't1', events });

    expect(changes.map(({ op, path, destination }) => ({ op, path, destination }))).to.deep.equal([
      { op: 'update', path: '/docs/page.html', destination: undefined },
      { op: 'move', path: '/docs/page.html', destination: '/docs/moved.html' },
      { op: 'delete', path: '/docs/moved.html', destination: undefined },
    ]);
    expect(changes[0].before).to.include({ html: ORIGINAL, source: 'read' });
    expect(changes[1].before).to.deep.equal({ html: '', source: 'empty' });
    expect(changes[1].after.html).to.equal(FIRST_EDIT);
    expect(changes[2].before).to.include({ html: FIRST_EDIT, source: 'write' });
  });

  it('reports no page activity for turns without page tools', () => {
    expect(hasPageActivity(stage({ id: 'w1', file: '/tmp/a.html', html: 'x' }))).to.equal(false);
    expect(hasPageActivity(TURN_1)).to.equal(true);
  });
});

// Recorded Coworker turn: bash runs da_source.py, which calls AEM__read-api / AEM__write-api.
describe('page-changes AEM api tools', () => {
  const SCRIPT = 'python3 /.agent/plugins/experience-generation/scripts/da_source.py';
  const FILE = '/workspace/da-update/page.html';
  const TARGET = '--org andreas-haller --repo eds-coworker --path index.html';
  const BEFORE = page('<h1>Congrats, you are ready to go!</h1><p>Your forked repo is set up.</p>');
  const AFTER = page('<h1>EW and Coworker demo and testing grounds</h1><p>Your forked repo is set up.</p>');
  const daSource = (payload) => `@@DA_SOURCE@@${JSON.stringify(payload)}@@DA_SOURCE@@`;
  const bash = ({
    id, command, opType, result, children, at, endAt,
  }) => call({
    id,
    name: 'bash',
    at,
    endAt,
    args: { command: `cd /.agent/skills && ${command}`, __tool_context: { op_type: opType } },
    result: JSON.stringify(result),
    children,
  });
  const aemRead = bash({
    id: 'b1',
    opType: 'read',
    command: `${SCRIPT} read ${TARGET} --out ${FILE}`,
    result: {
      success: true, status: 200, saved_path: FILE, bytes: 7664,
    },
    children: [
      {
        tool_name: 'AEM__read-api',
        result: daSource({ status: 200, body: { backend: 'document-authoring', pingStatus: 200 } }),
      },
      { tool_name: 'AEM__read-api', result: daSource({ status: 200, body: BEFORE }) },
    ],
  });
  const edit = call({
    id: 'e1',
    name: 'edit',
    args: {
      path: FILE,
      old_string: '<h1>Congrats, you are ready to go!</h1>',
      new_string: '<h1>EW and Coworker demo and testing grounds</h1>',
    },
    result: 'Edited file: page.html',
  });
  const aemWrite = ({ id = 'b2', result, opType = 'update' } = {}) => bash({
    id,
    opType,
    at: '2026-11-30T15:44:29.703Z',
    endAt: '2026-11-30T15:44:40.834Z',
    command: `${SCRIPT} write ${TARGET} --file ${FILE} --snapshot-label "Generated by AEM Agent"`,
    result: result ?? {
      success: true, snapshot_status: 201, status: 200, edit_url: 'https://da.live/edit#/andreas-haller/eds-coworker/index',
    },
    children: [{ tool_name: 'AEM__write-api', result: daSource({ stage: 'write', snapshotStatus: 201, status: 200 }) }],
  });

  it('reads, edits and writes a page through da_source.py and records the restore point', () => {
    const grep = call({ id: 'g1', name: 'grep', args: { pattern: '<h1>', path: FILE } });
    const events = [...aemRead, ...grep, ...edit, ...aemWrite()];

    const { changes } = collectTurnChanges({ turnId: 't1', events });

    expect(hasPageActivity(events)).to.equal(true);
    expect(changes).to.have.length(1);
    expect(changes[0]).to.include({
      id: 'b2', op: 'update', org: 'andreas-haller', site: 'eds-coworker', path: '/index.html', tool: 'bash',
    });
    expect(changes[0].before).to.include({ html: BEFORE, source: 'read' });
    expect(changes[0].after).to.deep.equal({ html: AFTER });
    expect(changes[0].restorePoint).to.deep.equal({
      label: 'Generated by AEM Agent', from: '2026-11-30T15:44:29.703Z', to: '2026-11-30T15:44:40.834Z',
    });
  });

  it('ignores failed script runs and forgets files another command changed', () => {
    const failed = aemWrite({ id: 'b3', result: { success: false, error: 'aem_mcp_not_loaded' } });
    const sed = call({ id: 's1', name: 'bash', args: { command: `sed -i 's/a/b/' ${FILE}` } });
    const events = [...aemRead, ...failed, ...sed, ...aemWrite()];

    const { changes } = collectTurnChanges({ turnId: 't1', events });

    expect(changes.map(({ id }) => id)).to.deep.equal(['b2']);
    expect(changes[0].after).to.deep.equal({ html: null });
  });

  it('treats a 201 write as a create without a restore point', () => {
    const created = aemWrite({ result: { success: true, snapshot_status: 404, status: 201 }, opType: 'create' });

    const [change] = collectTurnChanges({ turnId: 't1', events: created }).changes;

    expect(change).to.include({ op: 'create' });
    expect(change.restorePoint).to.equal(undefined);
  });

  it('detects page calls live from the tool name or shell command', () => {
    expect(isPageCall({ name: 'AEM__write-api' })).to.equal(true);
    expect(isPageCall({ name: 'bash', args: { command: `${SCRIPT} write ${TARGET}` } })).to.equal(true);
    expect(isPageCall({ name: 'bash', args: JSON.stringify({ command: `${SCRIPT} read` }) })).to.equal(true);
    expect(isPageCall({ name: 'bash' })).to.equal(true);
    expect(isPageCall({ name: 'bash', args: { command: 'ls' } })).to.equal(false);
    expect(isPageCall({ name: 'edit', args: { path: FILE } })).to.equal(false);
  });
});

describe('page-changes message helpers', () => {
  const user = (content) => ({ role: 'user', content });
  const text = (content) => ({ role: 'assistant', content });

  it('carries page state across turns and flags writes a later read contradicts', () => {
    let messages = [user('edit /test'), text('done')];
    messages = withTurnPageChanges({ messages, turnId: 't1', events: TURN_1 });
    messages = [...messages, user('edit again'), text('done again')];
    messages = withTurnPageChanges({ messages, turnId: 't2', events: TURN_2 });

    const turns = allPageChanges(messages);

    expect(turns.map(({ turnId, prompt }) => ({ turnId, prompt }))).to.deep.equal([
      { turnId: 't1', prompt: 'edit /test' },
      { turnId: 't2', prompt: 'edit again' },
    ]);
    expect(turns[0].changes[0].modifiedLater).to.equal(true);
    expect(turns[0].changes[1].modifiedLater).to.equal(undefined);
    expect(turns[1].changes).to.have.length(1);
    expect(turns[1].changes[0].before).to.include({ html: ORIGINAL, source: 'read', turnId: 't2' });
  });

  it('does not flag a write when a later read only differs in markup', () => {
    let messages = withTurnPageChanges({ messages: [], turnId: 't1', events: TURN_1 });
    const reformatted = FIRST_EDIT.replace('<h1>', '<h1 id="agent-diff-test">').replace(/\n {2}/g, '');
    messages = withTurnPageChanges({ messages, turnId: 't2', events: read({ id: 'r9', path: '/test.html', html: reformatted }) });

    expect(messages[0].pageChanges.changes[0].modifiedLater).to.equal(undefined);
  });

  it('replaces an existing entry for the same turn and keeps it at the given index', () => {
    const base = [user('go'), text('ok')];
    const once = withTurnPageChanges({
      messages: base, turnId: 't1', events: TURN_1, index: 1,
    });
    const twice = withTurnPageChanges({
      messages: once, turnId: 't1', events: TURN_1, index: 2,
    });

    expect(once[1].pageChanges.turnId).to.equal('t1');
    expect(twice).to.have.length(3);
    expect(twice[1].pageChanges.changes).to.have.length(2);
  });

  it('leaves messages untouched when the turn had no page activity', () => {
    const messages = [user('hi')];
    expect(withTurnPageChanges({ messages, turnId: 't1', events: [] })).to.equal(messages);
  });

  it('summarizes the net operation per page', () => {
    const changes = [
      { org: 'o', site: 's', path: '/a.html', op: 'create' },
      { org: 'o', site: 's', path: '/a.html', op: 'update' },
      { org: 'o', site: 's', path: '/b.html', op: 'update' },
      { org: 'o', site: 's', path: '/b.html', op: 'delete' },
      {
        org: 'o', site: 's', path: '/c.html', destination: '/d.html', op: 'copy', modifiedLater: true,
      },
    ];

    expect(summarizeChanges(changes)).to.deep.equal([
      {
        org: 'o', site: 's', path: '/a.html', op: 'create', modifiedLater: false,
      },
      {
        org: 'o', site: 's', path: '/b.html', op: 'delete', modifiedLater: false,
      },
      {
        org: 'o', site: 's', path: '/d.html', op: 'copy', modifiedLater: true,
      },
    ]);
  });

  it('links documents and sheets to their editors', () => {
    expect(editHref({ org: 'o', site: 's', path: '/a/b.html' })).to.equal('/edit#/o/s/a/b');
    expect(editHref({ org: 'o', site: 's', path: '/data.json' })).to.equal('/sheet#/o/s/data');
    expect(editHref({ org: 'o', site: 's', path: '/img.png' })).to.equal(undefined);
  });
});

describe('page-changes restore point before', () => {
  const at = (iso) => Date.parse(iso);
  const change = {
    org: 'o',
    site: 's',
    path: '/a.html',
    at: '2026-11-30T15:44:40.834Z',
    before: { html: 'read', source: 'read' },
    restorePoint: { label: 'Generated by AEM Agent', from: '2026-11-30T15:44:29.703Z', to: '2026-11-30T15:44:40.834Z' },
  };
  const ENTRIES = [
    { timestamp: at('2026-11-30T15:44:35.646Z') },
    { label: 'Generated by AEM Agent', url: '/versionsource/o/s/snap/f.html', timestamp: at('2026-11-30T15:44:33.895Z') },
    { label: 'Generated by AEM Agent', url: '/versionsource/o/s/old/f.html', timestamp: at('2026-11-30T14:00:00Z') },
    { label: 'Other', url: '/versionsource/o/s/other/f.html', timestamp: at('2026-11-30T15:44:34Z') },
  ];

  it('picks the labelled version saved during the write call', () => {
    expect(pickRestorePoint({ entries: ENTRIES, change }).versionId).to.equal('snap/f.html');
    expect(pickRestorePoint({ entries: [{ comment: 'Generated by AEM Agent', version: '01X', 'version-date': '2026-11-30T15:44:30Z' }], change }))
      .to.deep.include({ versionId: '01X' });
  });

  it('returns the restore point content as the exact before', async () => {
    const api = {
      versions: {
        list: async () => new Response(JSON.stringify(ENTRIES)),
        get: async ({ versionId }) => new Response(versionId === 'snap/f.html' ? ORIGINAL : 'wrong'),
      },
    };

    expect(await resolveBefore({ change, api })).to.deep.equal({
      html: ORIGINAL,
      source: 'restore-point',
      label: 'Generated by AEM Agent',
      at: '2026-11-30T15:44:33.895Z',
      versionId: 'snap/f.html',
    });
  });

  it('keeps the known before when the restore point cannot be found', async () => {
    const api = { versions: { list: async () => new Response(JSON.stringify(ENTRIES.slice(2))) } };

    expect(await resolveBefore({ change, api })).to.equal(change.before);
  });
});

describe('page-changes approximate before', () => {
  const change = {
    org: 'o', site: 's', path: '/a.html', at: '2026-11-30T13:28:55Z', before: { html: null, source: 'none' },
  };
  const at = (iso) => Date.parse(iso);

  it('picks the newest version older than the write and skips audit-only entries', () => {
    const entries = [
      { url: '/versionsource/o/s/newer/f.html', timestamp: at('2026-11-30T13:30:00Z') },
      { timestamp: at('2026-11-30T13:20:00Z') },
      { url: '/versionsource/o/s/older/f.html', timestamp: at('2026-11-30T12:00:00Z') },
      { url: '/versionsource/o/s/best/f.html', timestamp: at('2026-11-30T13:00:00Z') },
    ];

    expect(pickApproximateVersion({ entries, change }).versionId).to.equal('best/f.html');
  });

  it('reads hlx6 version ids and dates', () => {
    const entries = [{ version: '01ABC', 'version-date': '2026-11-30T10:00:00Z' }];

    expect(pickApproximateVersion({ entries, change })).to.deep.include({ versionId: '01ABC' });
  });

  it('returns the version content labelled approximate', async () => {
    const requests = [];
    const api = {
      versions: {
        list: async (args) => {
          requests.push(args);
          return new Response(JSON.stringify([{ version: '01ABC', timestamp: at('2026-11-30T13:00:00Z') }]));
        },
        get: async (args) => {
          requests.push(args);
          return new Response(ORIGINAL);
        },
      },
    };

    const before = await resolveBefore({ change, api });

    expect(requests[1]).to.deep.equal({
      org: 'o', site: 's', path: '/a.html', versionId: '01ABC',
    });
    expect(before).to.deep.equal({
      html: ORIGINAL,
      source: 'version',
      at: '2026-11-30T13:00:00.000Z',
      versionId: '01ABC',
      approximate: true,
    });
  });

  it('falls back to N/A when no usable version exists or the request fails', async () => {
    const empty = { versions: { list: async () => new Response('[]') } };
    const failing = { versions: { list: async () => { throw new Error('offline'); } } };

    expect(await resolveBefore({ change, api: empty })).to.deep.equal({ html: null, source: 'none' });
    expect(await resolveBefore({ change, api: failing })).to.deep.equal({ html: null, source: 'none' });
  });

  it('keeps a known before without calling the API', async () => {
    const known = { ...change, before: { html: 'x', source: 'read' } };
    expect(await resolveBefore({ change: known, api: {} })).to.equal(known.before);
  });
});
