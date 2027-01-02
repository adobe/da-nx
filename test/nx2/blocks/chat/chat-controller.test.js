import { expect } from '@esm-bundle/chai';
import ChatController, { migrateHistory } from '../../../../nx2/blocks/chat/chat-controller.js';
import { TOOL_STATE } from '../../../../nx2/blocks/chat/constants.js';

const TURN = 'turn-current';
const OTHER_TURN = 'turn-previous';

function makeController() {
  const controller = new ChatController({ onUpdate() {}, onToolDone() {} });
  controller._messages = [];
  controller._currentTurnId = TURN;
  return controller;
}

// A v2 assistant message wrapping a single tool part.
const toolMsg = (part, turnId = TURN) => ({
  role: 'assistant',
  turnId,
  content: [{ type: 'tool', ...part }],
});

describe('chat-controller turn completion', () => {
  function setup() {
    const completed = [];
    const controller = new ChatController({
      onUpdate() {},
      onTurnCompleted: (detail) => completed.push(detail),
    });
    controller._messages = [];
    controller._connected = true;
    controller.setContext({ org: 'org', site: 'site', path: 'page' });
    return { controller, completed };
  }

  it('notifies after the whole response', async () => {
    const { controller, completed } = setup();
    controller._stream = async () => {
      expect(completed).to.have.lengthOf(0);
    };
    await controller.sendMessage('hello');
    expect(completed).to.deep.equal([{
      org: 'org',
      site: 'site',
      path: 'page',
      sessionId: controller._sessionId,
      turnId: controller._currentTurnId,
      status: 'completed',
    }]);
  });

  it('does not finish at an approval pause, then finishes after the continuation', async () => {
    const { controller, completed } = setup();
    controller._stream = async () => {
      controller._messages.push(toolMsg({
        toolCallId: 'write',
        toolName: 'content_create',
        input: {},
        state: TOOL_STATE.AWAITING_APPROVAL,
      }, controller._currentTurnId));
    };
    await controller.sendMessage('write');
    expect(completed).to.have.lengthOf(0);
    controller._stream = async () => {};
    await controller.approveToolCall('write', true);
    expect(completed.map(({ status }) => status)).to.deep.equal(['completed']);
  });

  it('reports an error once rather than completing again in finally', async () => {
    const { controller, completed } = setup();
    controller._stream = async () => { throw new Error('offline'); };
    await controller.sendMessage('hello');
    expect(completed.map(({ status }) => status)).to.deep.equal(['error']);
  });

  it('notifies when a restored approval finishes', async () => {
    const { controller, completed } = setup();
    controller._messages = [toolMsg({
      toolCallId: 'restored',
      toolName: 'content_create',
      input: {},
      state: TOOL_STATE.AWAITING_APPROVAL,
    }, OTHER_TURN)];
    controller._stream = async () => {};
    await controller.approveToolCall('restored', true);
    expect(completed).to.have.lengthOf(1);
    expect(completed[0].status).to.equal('completed');
  });

  it('reports cancellation without suppressing subsequent notifications', async () => {
    const { controller, completed } = setup();
    let finish;
    controller._stream = () => new Promise((resolve) => { finish = resolve; });
    const pending = controller.sendMessage('hello');
    controller.stop();
    expect(completed[0].status).to.equal('aborted');
    finish();
    await pending;
    expect(completed.map(({ status }) => status)).to.deep.equal(['aborted', 'completed']);
  });
});

describe('chat-controller stop signal', () => {
  function setup(stream) {
    const completed = [];
    const controller = new ChatController({
      onUpdate() {}, onTurnCompleted: ({ status }) => completed.push(status),
    });
    controller._messages = [];
    controller._connected = true;
    controller._stream = stream ?? (async () => {});
    return { controller, completed, app: new AbortController() };
  }

  it('stops the running turn the signal belongs to', () => {
    const { controller, completed, app } = setup(() => new Promise(() => {}));
    controller.sendMessage('hello', [], { signal: app.signal });
    app.abort();
    expect(controller._thinking).to.equal(false);
    expect(completed).to.deep.equal(['aborted']);
  });

  it('ignores the signal once its turn has ended', async () => {
    const { controller, completed, app } = setup();
    await controller.sendMessage('hello', [], { signal: app.signal });
    controller._stream = () => new Promise(() => {});
    controller.sendMessage('from the user');
    app.abort();
    expect(controller._thinking).to.equal(true);
    expect(completed).to.deep.equal(['completed']);
  });

  it('closes the approvals of a turn stopped while it waits for the user', async () => {
    const { controller, completed, app } = setup();
    controller._stream = async () => {
      controller._messages.push(toolMsg({
        toolCallId: 'write',
        toolName: 'content_create',
        input: {},
        state: TOOL_STATE.AWAITING_APPROVAL,
      }, controller._currentTurnId));
    };
    await controller.sendMessage('write', [], { signal: app.signal });
    expect(completed).to.deep.equal([]);
    app.abort();
    expect(controller._findToolPart('write').state).to.equal(TOOL_STATE.REJECTED);
    expect(completed).to.deep.equal(['aborted']);
  });
});

describe('chat-controller _messagesForAgent', () => {
  function agentMessages(messages) {
    const controller = makeController();
    controller._messages = messages;
    return controller._messagesForAgent();
  }

  it('passes plain messages through unchanged', () => {
    const msgs = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi there' },
    ];
    expect(agentMessages(msgs)).to.deep.equal(msgs);
  });

  it('keeps current-turn tool parts', () => {
    const msgs = [
      { role: 'user', content: 'go' },
      toolMsg({ toolCallId: 'r1', toolName: 'content_read', input: { path: '/x' }, state: TOOL_STATE.OUTPUT_AVAILABLE, output: {} }),
    ];
    expect(agentMessages(msgs)).to.deep.equal(msgs);
  });

  it('drops prior-turn non-gated tool reads to keep the payload bounded', () => {
    const result = agentMessages([
      toolMsg({ toolCallId: 'old', toolName: 'content_read', input: {}, state: TOOL_STATE.OUTPUT_AVAILABLE, output: {} }, OTHER_TURN),
      { role: 'user', content: 'new question' },
      toolMsg({ toolCallId: 'new', toolName: 'content_read', input: {}, state: TOOL_STATE.OUTPUT_AVAILABLE, output: {} }, TURN),
    ]);
    const ids = result
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((p) => p.type === 'tool')
      .map((p) => p.toolCallId);
    expect(ids).to.deep.equal(['new']); // 'old' dropped
  });

  it('keeps prior-turn approval-gated tool parts (record of destructive actions)', () => {
    const result = agentMessages([
      toolMsg({
        toolCallId: 'w1', toolName: 'content_create', input: {}, state: TOOL_STATE.OUTPUT_AVAILABLE, output: {}, approvalRequired: true,
      }, OTHER_TURN),
      { role: 'user', content: 'next' },
    ]);
    const ids = result
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((p) => p.type === 'tool')
      .map((p) => p.toolCallId);
    expect(ids).to.deep.equal(['w1']); // gated part retained across turns
  });
});

describe('chat-controller _onToolEvent', () => {
  it('creates an in-flight tool part on tool-input-available', () => {
    const c = makeController();
    c._onToolEvent({ type: 'tool-input-available', toolCallId: 't1', toolName: 'content_create', input: { path: '/a' } });
    const card = c._deriveToolCards().get('t1');
    expect(card.state).to.equal(TOOL_STATE.INPUT_AVAILABLE);
    expect(card.toolName).to.equal('content_create');
  });

  it('moves a part to awaiting-approval on tool-approval-request', () => {
    const c = makeController();
    c._onToolEvent({ type: 'tool-input-available', toolCallId: 't1', toolName: 'content_create', input: {} });
    c._onToolEvent({ type: 'tool-approval-request', toolCallId: 't1' });
    expect(c._deriveToolCards().get('t1').state).to.equal(TOOL_STATE.AWAITING_APPROVAL);
  });

  it('auto-approves an approval request for an always-approved tool', () => {
    const c = makeController();
    c._autoApprovedTools = new Set(['content_create']);
    c._onToolEvent({ type: 'tool-input-available', toolCallId: 't1', toolName: 'content_create', input: {} });
    c._onToolEvent({ type: 'tool-approval-request', toolCallId: 't1' });
    expect(c._deriveToolCards().get('t1').state).to.equal(TOOL_STATE.APPROVED);
  });

  it('settles a part on tool-output-available', () => {
    const c = makeController();
    c._onToolEvent({ type: 'tool-input-available', toolCallId: 't1', toolName: 'content_read', input: {} });
    c._onToolEvent({ type: 'tool-output-available', toolCallId: 't1', output: { ok: true } });
    const card = c._deriveToolCards().get('t1');
    expect(card.state).to.equal(TOOL_STATE.OUTPUT_AVAILABLE);
    expect(card.output).to.deep.equal({ ok: true });
  });
});

describe('chat-controller approveToolCall (batching)', () => {
  // Seed two gated tool parts awaiting approval and stub the network round.
  function seedTwoAwaiting() {
    const c = makeController();
    const streamCalls = [];
    c._connected = true;
    c._stream = async (pc) => { streamCalls.push(pc); };
    c._messages = [
      toolMsg({ toolCallId: 'a', toolName: 'content_create', input: {}, state: TOOL_STATE.AWAITING_APPROVAL, approvalRequired: true }),
      toolMsg({ toolCallId: 'b', toolName: 'content_create', input: {}, state: TOOL_STATE.AWAITING_APPROVAL, approvalRequired: true }),
    ];
    return { c, streamCalls };
  }

  it('does not POST until the whole queue is drained, then POSTs once', async () => {
    const { c, streamCalls } = seedTwoAwaiting();

    await c.approveToolCall('a', true);
    expect(streamCalls).to.have.lengthOf(0); // 'b' still awaiting
    expect(c._deriveToolCards().get('a').state).to.equal(TOOL_STATE.APPROVED);

    await c.approveToolCall('b', true);
    expect(streamCalls).to.have.lengthOf(1); // single batched POST
    expect(c._deriveToolCards().get('b').state).to.equal(TOOL_STATE.APPROVED);
  });

  it('marks the batch as sent so it cannot resend', async () => {
    const { c } = seedTwoAwaiting();
    await c.approveToolCall('a', true);
    await c.approveToolCall('b', true);
    expect([...c._sentToolCallIds].sort()).to.deep.equal(['a', 'b']);
    expect(c._pendingUnsent()).to.have.lengthOf(0);
  });

  it('"always approve" drains the rest of the same-tool queue and POSTs once', async () => {
    const { c, streamCalls } = seedTwoAwaiting();
    await c.approveToolCall('a', true, true);
    expect(c._deriveToolCards().get('b').state).to.equal(TOOL_STATE.APPROVED);
    expect(c._autoApprovedTools.has('content_create')).to.equal(true);
    expect(streamCalls).to.have.lengthOf(1);
  });

  it('reject-all still POSTs once so the agent can respond', async () => {
    const { c, streamCalls } = seedTwoAwaiting();
    await c.approveToolCall('a', false);
    expect(streamCalls).to.have.lengthOf(0); // 'b' still awaiting
    await c.approveToolCall('b', false);
    expect(streamCalls).to.have.lengthOf(1);
    expect(c._deriveToolCards().get('a').state).to.equal(TOOL_STATE.REJECTED);
    expect(c._deriveToolCards().get('b').state).to.equal(TOOL_STATE.REJECTED);
  });
});

describe('chat-controller migrateHistory (v1 → v2)', () => {
  it('collapses a v1 tool-call + role:tool tool-result into a v2 tool part', () => {
    const out = migrateHistory([
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: 'r1', toolName: 'content_read', input: { path: '/x' } }],
      },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'r1', output: { type: 'json', value: { ok: true } } }] },
    ]);
    expect(out).to.have.lengthOf(1);
    expect(out[0].content[0]).to.deep.include({
      type: 'tool', toolCallId: 'r1', toolName: 'content_read', state: TOOL_STATE.OUTPUT_AVAILABLE,
    });
    expect(out[0].content[0].output).to.deep.equal({ ok: true });
  });

  it('migrates a v1 virtual read using its stored toolResult', () => {
    const out = migrateHistory([
      {
        role: 'assistant',
        virtual: true,
        turnId: TURN,
        toolResult: { output: 'plain' },
        content: [{ type: 'tool-call', toolCallId: 'r1', toolName: 'content_read', input: {} }],
      },
    ]);
    expect(out[0].content[0].state).to.equal(TOOL_STATE.OUTPUT_AVAILABLE);
    expect(out[0].content[0].output).to.equal('plain');
    expect(out[0].virtual).to.equal(undefined);
  });

  it('drops unresolved v1 tool-calls and approval artifacts', () => {
    const out = migrateHistory([
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', toolCallId: 'w1', toolName: 'content_create', input: {} },
          { type: 'tool-approval-request', approvalId: 'a1', toolCallId: 'w1' },
        ],
      },
      { role: 'tool', content: [{ type: 'tool-approval-response', approvalId: 'a1', approved: true }] },
    ]);
    expect(out).to.deep.equal([]); // nothing resolved → all dropped
  });

  it('passes plain text messages through', () => {
    const msgs = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ];
    expect(migrateHistory(msgs)).to.deep.equal(msgs);
  });
});

describe('chat-controller _pageContextForAgent', () => {
  it('includes the browser IANA time zone alongside org/site/path/view', () => {
    const controller = new ChatController({ onUpdate() {}, onToolDone() {} });
    controller.setContext({ org: 'adobe', site: 'da-nx', path: '/foo', view: 'edit' });
    const result = controller._pageContextForAgent();
    expect(result.timeZone).to.equal(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(result).to.deep.equal({
      org: 'adobe', site: 'da-nx', path: '/foo', view: 'edit', timeZone: result.timeZone,
    });
  });

  it('returns undefined when org/site are missing, same as before', () => {
    const controller = new ChatController({ onUpdate() {}, onToolDone() {} });
    controller.setContext({ path: '/foo' });
    expect(controller._pageContextForAgent()).to.equal(undefined);
  });
});
