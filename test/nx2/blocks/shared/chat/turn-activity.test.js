import { expect } from '@esm-bundle/chai';
import {
  PAGE_STATUS, summarizePages, toolPaths, traceChat,
} from '../../../../../nx2/blocks/shared/chat/turn-activity.js';

const { WORKING, NEEDS_APPROVAL, FAILED, REJECTED, DONE } = PAGE_STATUS;

describe('turn-activity traceChat', () => {
  let originalHref;
  let originalState;
  let originalLog;
  let logs;

  function setTrace(value) {
    const url = new URL(window.location.href);
    url.searchParams.set('chat-trace', value);
    window.history.replaceState(window.history.state, '', url.href);
  }

  beforeEach(() => {
    originalHref = window.location.href;
    originalState = window.history.state;
    originalLog = console.log;
    logs = [];
    console.log = (...args) => logs.push(args);
    setTrace('false');
  });

  afterEach(() => {
    console.log = originalLog;
    window.history.replaceState(originalState, '', originalHref);
  });

  it('does not log unless tracing is explicitly enabled', () => {
    traceChat('test: disabled');
    setTrace('1');
    traceChat('test: not enabled by a truthy value');
    expect(logs).to.have.lengthOf(0);
  });

  it('labels calls with increasing sequence numbers and snapshots metadata', () => {
    setTrace('true');
    const details = { pages: [{ path: '/a', status: WORKING }] };
    traceChat('test: first', details);
    details.pages[0].status = DONE;
    traceChat('test: second', details);
    const firstNumber = Number(logs[0][0].match(/#(\d+)/)[1]);
    const secondNumber = Number(logs[1][0].match(/#(\d+)/)[1]);
    expect(secondNumber).to.equal(firstNumber + 1);
    expect(logs[0][0]).to.equal(`[chat-trace #${firstNumber}] test: first`);
    expect(JSON.parse(logs[0][1])).to.deep.equal({ pages: [{ path: '/a', status: WORKING }] });
    expect(JSON.parse(logs[1][1])).to.deep.equal({ pages: [{ path: '/a', status: DONE }] });
  });

  it('traces path extraction without exposing raw tool arguments', () => {
    setTrace('true');
    const secret = 'private-content-not-for-console';
    const pages = summarizePages([{
      toolName: 'content_update', input: { path: '/a', content: secret }, status: WORKING,
    }]);
    expect(pages).to.deep.equal([{ path: 'a.html', status: WORKING }]);
    expect(logs.map(([label]) => label)).to.have.lengthOf(4);
    expect(JSON.stringify(logs)).not.to.include(secret);
  });
});

describe('turn-activity toolPaths', () => {
  it('reads path, sourcePath and destinationPath as normalized, deduplicated page paths', () => {
    expect(toolPaths('content_update', { path: '/a' })).to.deep.equal(['a.html']);
    expect(toolPaths('content_move', { sourcePath: '/a', destinationPath: 'b.html' }))
      .to.deep.equal(['a.html', 'b.html']);
    expect(toolPaths('content_update', { path: 'docs/a.json' })).to.deep.equal(['docs/a.json']);
  });

  it('counts only the destination of a copy, which leaves the source unchanged', () => {
    expect(toolPaths('content_copy', { sourcePath: '/a', destinationPath: '/b' }))
      .to.deep.equal(['b.html']);
    expect(toolPaths('da__da_copy_content', { sourcePath: '/a', destinationPath: '/b' }))
      .to.deep.equal(['b.html']);
  });

  it('parses JSON-string arguments and ignores unparseable ones', () => {
    expect(toolPaths('edit', '{"path":"/a"}')).to.deep.equal(['a.html']);
    expect(toolPaths('edit', 'not json')).to.deep.equal([]);
  });

  it('skips folder listings, missing input and blank paths', () => {
    expect(toolPaths('content_list', { path: '/folder' })).to.deep.equal([]);
    expect(toolPaths('list', { path: '/folder' })).to.deep.equal([]);
    expect(toolPaths('content_read', undefined)).to.deep.equal([]);
    expect(toolPaths('content_read', { path: '  ' })).to.deep.equal([]);
  });
});

describe('turn-activity summarizePages', () => {
  const update = (status, path = '/a') => ({ toolName: 'content_update', input: { path }, status });

  it('lists only changed pages, once each, in first-seen order', () => {
    const pages = summarizePages([
      { toolName: 'content_read', input: { path: '/c' }, status: DONE },
      update(DONE, '/b'),
      { toolName: 'content_read', input: { path: '/b' }, status: DONE },
      update(WORKING, 'a'),
      update(DONE, '/a.html'),
    ]);
    expect(pages).to.deep.equal([
      { path: 'b.html', status: WORKING }, { path: 'a.html', status: WORKING },
    ]);
  });

  it('recognizes every page-changing tool, including prefixed names, and nothing else', () => {
    const calls = ['content_create', 'content_update', 'content_delete', 'content_move',
      'da__content_update', 'da.content_delete', 'da__da_update_source', 'da__da_move_content',
      'content_read', 'read_file', 'search', 'content_preview', 'content_publish', 'content_upload',
      'da__da_read_source']
      .map((toolName, i) => ({ toolName, input: { path: `/p${i}` }, status: DONE }));
    expect(summarizePages(calls, true).map(({ path }) => path)).to.deep.equal(
      ['p0.html', 'p1.html', 'p2.html', 'p3.html', 'p4.html', 'p5.html', 'p6.html', 'p7.html'],
    );
  });

  it('includes calls flagged as changes even when their name is not recognized', () => {
    expect(summarizePages([{ toolName: 'edit_file', input: { path: '/a' }, status: DONE, change: true }]))
      .to.deep.equal([{ path: 'a.html', status: WORKING }]);
  });

  it('keeps successful changes working until the turn completes, then marks them done', () => {
    expect(summarizePages([update(DONE)])).to.deep.equal([{ path: 'a.html', status: WORKING }]);
    expect(summarizePages([update(DONE)], true)).to.deep.equal([{ path: 'a.html', status: DONE }]);
  });

  it('requires every change to succeed, independently for each targeted page', () => {
    const calls = [
      { toolName: 'content_read', input: { path: '/read-only' }, status: DONE },
      update(DONE, '/complete'),
      update(DONE, '/complete'),
      update(DONE, '/partial'),
      update(FAILED, '/partial'),
      update(DONE, '/partial'),
    ];
    expect(summarizePages(calls)).to.deep.equal([
      { path: 'complete.html', status: WORKING },
      { path: 'partial.html', status: FAILED },
    ]);
    expect(summarizePages(calls, true)).to.deep.equal([
      { path: 'complete.html', status: DONE },
      { path: 'partial.html', status: FAILED },
    ]);
  });

  it('is done only when every change on the page has finished successfully', () => {
    const page = (statuses, turnCompleted = true) => summarizePages(
      statuses.map((status) => update(status)),
      turnCompleted,
    )[0].status;
    expect(page([DONE, WORKING])).to.equal(FAILED);
    expect(page([DONE, NEEDS_APPROVAL])).to.equal(FAILED);
    expect(page([WORKING, NEEDS_APPROVAL])).to.equal(FAILED);
    expect(page([WORKING, NEEDS_APPROVAL], false)).to.equal(NEEDS_APPROVAL);
    expect(page([DONE, FAILED])).to.equal(FAILED);
    expect(page([DONE, REJECTED])).to.equal(FAILED);
    expect(page([DONE, DONE])).to.equal(DONE);
    expect(page([DONE, DONE], false)).to.equal(WORKING);
  });

  it('does not let later successes hide failed or rejected changes', () => {
    const page = (statuses) => summarizePages(statuses.map((s) => update(s)), true)[0].status;
    expect(page([FAILED])).to.equal(FAILED);
    expect(page([REJECTED])).to.equal(REJECTED);
    expect(page([FAILED, DONE])).to.equal(FAILED);
    expect(page([REJECTED, DONE])).to.equal(FAILED);
    expect(page([REJECTED, FAILED])).to.equal(FAILED);
  });

  it('marks unfinished pages failed after errors or interruption', () => {
    for (const status of [DONE, WORKING, NEEDS_APPROVAL, FAILED]) {
      expect(summarizePages([update(status)], false, true))
        .to.deep.equal([{ path: 'a.html', status: FAILED }]);
    }
  });

  it('returns no pages for a turn that only reads', () => {
    expect(summarizePages([])).to.deep.equal([]);
    expect(summarizePages([
      { toolName: 'content_list', input: { path: '/' }, status: DONE },
      { toolName: 'content_read', input: { path: '/a' }, status: DONE },
    ], true)).to.deep.equal([]);
  });
});
