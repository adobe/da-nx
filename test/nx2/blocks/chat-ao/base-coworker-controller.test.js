import { expect } from '@esm-bundle/chai';
import BaseChatController from '../../../../nx2/blocks/chat-ao/base-chat-controller.js';
import CoworkerChatController from '../../../../nx2/blocks/chat-ao/coworker/controller.js';
import CmaChatController from '../../../../nx2/blocks/chat-ao/cma/controller.js';
import { AO_FRAME } from '../../../../nx2/blocks/chat-ao/ao-constants.js';

// These cover the Base/Coworker split (PR: split controller into Base +
// Coworker subclass). They assert the shared/hook boundary the decoupling
// relies on — see docs/chat-ao-controller-decoupling.md — so a later change to
// one harness can't silently break the contract the other depends on.

function makeBase() {
  const updates = [];
  const sent = [];
  const controller = new BaseChatController({ onUpdate: (u) => updates.push(u) });
  controller._ensureSocket = async () => { };
  controller._ws = { readyState: WebSocket.OPEN, send: (msg) => sent.push(JSON.parse(msg)) };
  return { controller, updates, sent };
}

describe('controller decoupling — inheritance', () => {
  it('Coworker extends Base', () => {
    const coworker = new CoworkerChatController({ onUpdate: () => { } });
    expect(coworker).to.be.instanceOf(BaseChatController);
  });
});

describe('chat turn notifications across AO harnesses', () => {
  function setup(Controller = CoworkerChatController) {
    const completed = [];
    const controller = new Controller({
      onUpdate() {},
      onTurnCompleted: (detail) => completed.push(detail),
    });
    controller.setContext({ org: 'org', site: 'site', path: 'page' });
    controller._episodeId = 'episode';
    controller._resolveManifest = async () => ({ manifestId: 'test' });
    controller._ensureSocket = async () => {};
    controller._ws = { readyState: WebSocket.OPEN, send() {} };
    return { controller, completed };
  }

  [CoworkerChatController, CmaChatController].forEach((Controller) => {
    it(`forwards terminal ${Controller.name} events, not text completion`, async () => {
      const { controller, completed } = setup(Controller);
      await controller.sendMessage('hello');
      controller._handleServerEvent({ type: 'text_done', turn_id: 'turn', data: { content: 'Hi' } });
      expect(completed).to.have.lengthOf(0);
      controller._handleServerEvent({ type: 'turn_completed', turn_id: 'turn' });
      controller._handleServerEvent({ type: 'turn_completed', turn_id: 'turn' });
      const detail = {
        org: 'org',
        site: 'site',
        path: 'page',
        sessionId: 'episode',
        turnId: 'turn',
        status: 'completed',
      };
      expect(completed).to.deep.equal([detail, detail]);
    });
  });

  it('keeps approval pauses open until a terminal server event', async () => {
    const { controller, completed } = setup();
    await controller.sendMessage('hello');
    controller._handleServerEvent({
      type: 'plan_approval_request', turn_id: 'turn', data: { content: 'Plan' },
    });
    expect(completed).to.have.lengthOf(0);
    controller._handleServerEvent({ type: 'turn_completed', turn_id: 'turn' });
    expect(completed.map(({ status }) => status)).to.deep.equal(['completed']);
  });

  it('forwards cancellation acknowledgements even without a turn ID', async () => {
    const { controller, completed } = setup();
    await controller.sendMessage('hello');
    controller.stop();
    expect(completed).to.have.lengthOf(0);
    controller._handleServerEvent({ type: 'turn_aborted' });
    expect(completed).to.deep.equal([{
      org: 'org',
      site: 'site',
      path: 'page',
      sessionId: 'episode',
      turnId: undefined,
      status: 'aborted',
    }]);
  });
});

describe('chat turn activity across AO harnesses', () => {
  function setup(Controller = CoworkerChatController) {
    const started = [];
    const progress = [];
    const completed = [];
    const controller = new Controller({
      onUpdate() {},
      onTurnStarted: (detail) => started.push(detail),
      onTurnProgress: (detail) => progress.push(detail),
      onTurnCompleted: (detail) => completed.push(detail),
    });
    controller.setContext({ org: 'org', site: 'site', path: 'page' });
    controller._episodeId = 'episode';
    controller._resolveManifest = async () => ({ manifestId: 'test' });
    controller._ensureSocket = async () => {};
    controller._ws = { readyState: WebSocket.OPEN, send() {} };
    return {
      controller, started, progress, completed,
    };
  }

  const tool = (controller, type, data) => controller._handleServerEvent({ type, data });

  [CoworkerChatController, CmaChatController].forEach((Controller) => {
    it(`${Controller.name} traces WebSocket sending and server tool events without their content`, async () => {
      const originalHref = window.location.href;
      const originalLog = console.log;
      const logs = [];
      const secret = 'private-ao-prompt-and-tool-content';
      const url = new URL(originalHref);
      url.searchParams.set('chat-trace', 'true');
      window.history.replaceState(window.history.state, '', url.href);
      console.log = (...args) => logs.push(args);
      try {
        const { controller } = setup(Controller);
        await controller.sendMessage(secret);
        tool(controller, 'tool_call_start', {
          tool_call_id: 'trace', tool_name: 'edit', arguments: { path: '/a', content: secret },
        });
        tool(controller, 'tool_call_end', { tool_call_id: 'trace', success: true, result: secret });
        controller._handleServerEvent({ type: 'turn_completed', turn_id: 'trace-turn' });
        const labels = logs.map(([label]) => label);
        const steps = [
          'base-chat-controller.js.sendMessage: calling onTurnStarted',
          'base-chat-controller.js.sendMessage: sending USER_INPUT',
          'base-chat-controller.js._handleServerEvent: routing',
          'base-chat-controller.js._onToolCallStart',
          'base-chat-controller.js._onToolCallEnd',
          'base-chat-controller.js._onTurnCompleted: calling onTurnCompleted',
        ].map((step) => labels.findIndex((label) => label.includes(step)));
        expect(steps.every((position) => position >= 0)).to.equal(true);
        expect(steps).to.deep.equal([...steps].sort((a, b) => a - b));
        expect(JSON.stringify(logs)).not.to.include(secret);
      } finally {
        console.log = originalLog;
        window.history.replaceState(window.history.state, '', originalHref);
      }
    });

    it(`${Controller.name} announces the turn and reports only changed pages`, async () => {
      const { controller, started, progress } = setup(Controller);
      await controller.sendMessage('update pages');
      expect(started).to.deep.equal([{
        org: 'org', site: 'site', path: 'page', sessionId: 'episode', turnId: undefined,
      }]);
      tool(controller, 'tool_call_start', { tool_call_id: 'r', tool_name: 'da__da_read_source', arguments: { path: '/c' } });
      tool(controller, 'tool_call_end', { tool_call_id: 'r', success: true });
      tool(controller, 'tool_call_start', { tool_call_id: '1', tool_name: 'da__da_update_source', arguments: '{"path":"/a"}' });
      tool(controller, 'tool_call_start', { tool_call_id: '2', tool_name: 'content_update', arguments: { path: '/b' } });
      tool(controller, 'tool_call_end', { tool_call_id: '1', success: true });
      tool(controller, 'tool_call_end', { tool_call_id: '2', success: false });
      expect(progress.at(-1).pages).to.deep.equal([
        { path: 'a.html', status: 'working' },
        { path: 'b.html', status: 'failed' },
      ]);
    });

    it(`${Controller.name} keeps a successful change working until turn completion`, async () => {
      const { controller, progress, completed } = setup(Controller);
      await controller.sendMessage('update a and inspect b');
      for (const path of ['/a', '/b']) {
        tool(controller, 'tool_call_start', { tool_call_id: `read${path}`, tool_name: 'read_file', arguments: { path } });
        tool(controller, 'tool_call_end', { tool_call_id: `read${path}`, success: true });
      }
      expect(progress.at(-1).pages).to.deep.equal([]);
      tool(controller, 'tool_call_start', { tool_call_id: 'write', tool_name: 'da__da_update_source', arguments: { path: '/a' } });
      tool(controller, 'tool_call_end', { tool_call_id: 'write', success: true });
      expect(progress.at(-1).pages).to.deep.equal([{ path: 'a.html', status: 'working' }]);
      expect(completed).to.have.lengthOf(0);
      controller._handleServerEvent({ type: 'turn_completed', turn_id: 'turn' });
      expect(progress.at(-1).pages).to.deep.equal([{ path: 'a.html', status: 'done' }]);
      expect(completed).to.have.lengthOf(1);
    });

    it(`${Controller.name} does not finish changed pages on an aborted turn`, async () => {
      const { controller, progress } = setup(Controller);
      await controller.sendMessage('update a');
      tool(controller, 'tool_call_start', { tool_call_id: 'write', tool_name: 'content_update', arguments: { path: '/a' } });
      tool(controller, 'tool_call_end', { tool_call_id: 'write', success: true });
      controller._handleServerEvent({ type: 'turn_aborted', turn_id: 'turn' });
      expect(progress.at(-1).pages).to.deep.equal([{ path: 'a.html', status: 'failed' }]);
    });

    it(`${Controller.name} treats permission-gated calls as changes and reports approval and rejection`, async () => {
      const { controller, progress } = setup(Controller);
      await controller.sendMessage('edit pages');
      controller._handleServerEvent({
        type: 'permission_request',
        data: {
          turn_id: 't1',
          pending_calls: [
            { id: 'p1', name: 'edit_file', arguments: { path: '/a' } },
            { id: 'p2', name: 'edit_file', arguments: { path: '/b' } },
          ],
        },
      });
      expect(progress.at(-1).pages).to.deep.equal([
        { path: 'a.html', status: 'needs-approval' },
        { path: 'b.html', status: 'needs-approval' },
      ]);
      await controller.respondToPermission('p1', true);
      await controller.respondToPermission('p2', false);
      expect(progress.at(-1).pages).to.deep.equal([{ path: 'b.html', status: 'rejected' }]);
      tool(controller, 'tool_call_start', { tool_call_id: 'p1', tool_name: 'edit_file', arguments: { path: '/a' } });
      tool(controller, 'tool_call_end', { tool_call_id: 'p1', success: true });
      controller._handleServerEvent({ type: 'turn_completed', turn_id: 't1' });
      expect(progress.at(-1).pages).to.deep.equal([
        { path: 'a.html', status: 'done' },
        { path: 'b.html', status: 'rejected' },
      ]);
    });
  });

  it('stops reporting after the turn ends and ignores earlier turns', async () => {
    const { controller, progress } = setup();
    await controller.sendMessage('first');
    tool(controller, 'tool_call_start', { tool_call_id: '1', tool_name: 'content_update', arguments: { path: '/a' } });
    controller._handleServerEvent({ type: 'turn_completed', turn_id: 'turn' });
    expect(progress.at(-1).pages).to.deep.equal([{ path: 'a.html', status: 'failed' }]);
    const reported = progress.length;
    controller._update();
    expect(progress).to.have.lengthOf(reported);
    await controller.sendMessage('second');
    expect(progress.at(-1).pages).to.deep.equal([]);
  });

  it('ends an active turn with an error status when sending fails', async () => {
    const { controller, completed } = setup();
    controller._ensureSocket = async () => { throw new Error('offline'); };
    await controller.sendMessage('hello');
    expect(completed.map(({ status }) => status)).to.deep.equal(['error']);
    controller._pushError(new Error('later'));
    expect(completed).to.have.lengthOf(1);
  });
});

describe('BaseChatController — shared attach primitive', () => {
  it('defines _attach and reattachIfIdle so Base reconnect never depends on a subclass', () => {
    expect(BaseChatController.prototype._attach).to.be.a('function');
    expect(BaseChatController.prototype.reattachIfIdle).to.be.a('function');
  });

  it('_attach opens the socket and sends an ATTACH frame', async () => {
    const { controller, sent } = makeBase();
    controller._episodeId = 'ep-1';

    await controller._attach();

    expect(sent).to.deep.equal([{ type: AO_FRAME.ATTACH }]);
  });

  it('reattachIfIdle is a no-op when the socket is already open', async () => {
    const { controller, sent } = makeBase();
    controller._episodeId = 'ep-1';
    // _ws.readyState is OPEN in makeBase

    await controller.reattachIfIdle();

    expect(sent).to.have.length(0);
  });

  it('reattachIfIdle attaches when idle (no live socket) and an episode exists', async () => {
    const { controller, sent } = makeBase();
    controller._episodeId = 'ep-1';
    controller._ws = { readyState: WebSocket.CLOSED, send: (msg) => sent.push(JSON.parse(msg)) };

    await controller.reattachIfIdle();

    expect(sent).to.deep.equal([{ type: AO_FRAME.ATTACH }]);
  });

  it('reattachIfIdle is a no-op without an episode', async () => {
    const { controller, sent } = makeBase();
    controller._ws = { readyState: WebSocket.CLOSED, send: (msg) => sent.push(JSON.parse(msg)) };

    await controller.reattachIfIdle();

    expect(sent).to.have.length(0);
  });
});

describe('BaseChatController — _refreshEpisodeList hook', () => {
  it('is a no-op by default so _onSessionReady is safe without an episode list', async () => {
    const { controller } = makeBase();
    // Default hook must be callable and thenable (callers use .catch()).
    const result = controller._refreshEpisodeList();
    expect(result).to.have.property('then');
    await result; // does not throw
  });

  it('_onSessionReady on a new episode calls _refreshEpisodeList (overridable hook)', () => {
    const { controller } = makeBase();
    let refreshed = 0;
    controller._refreshEpisodeList = () => {
      refreshed += 1;
      return Promise.resolve();
    };

    controller._onSessionReady({ episode_id: 'ep-new' });

    expect(controller._episodeId).to.equal('ep-new');
    expect(refreshed).to.equal(1);
  });

  it('_onSessionReady does not refresh when the episode is unchanged', () => {
    const { controller } = makeBase();
    controller._episodeId = 'ep-same';
    let refreshed = 0;
    controller._refreshEpisodeList = () => {
      refreshed += 1;
      return Promise.resolve();
    };

    controller._onSessionReady({ episode_id: 'ep-same' });

    expect(refreshed).to.equal(0);
  });
});

describe('CoworkerChatController — overrides the episode-list hooks', () => {
  it('provides its own _refreshEpisodeList (not the Base no-op)', () => {
    expect(CoworkerChatController.prototype._refreshEpisodeList)
      .to.not.equal(BaseChatController.prototype._refreshEpisodeList);
  });

  it('inherits the shared _attach/reattachIfIdle from Base', () => {
    expect(CoworkerChatController.prototype._attach)
      .to.equal(BaseChatController.prototype._attach);
    expect(CoworkerChatController.prototype.reattachIfIdle)
      .to.equal(BaseChatController.prototype.reattachIfIdle);
  });

  it('warmSession hits the REST warm endpoint then attaches, once per episode', async () => {
    const sent = [];
    const warmed = [];
    const coworker = new CoworkerChatController({ onUpdate: () => { } });
    coworker._ensureSocket = async () => { };
    coworker._ws = { readyState: WebSocket.OPEN, send: (msg) => sent.push(JSON.parse(msg)) };
    coworker._fetchWarmSession = async (id) => { warmed.push(id); };
    coworker._episodeId = 'ep-1';

    await coworker.warmSession();
    await coworker.warmSession(); // second call is a no-op (already warmed)

    expect(warmed).to.deep.equal(['ep-1']);
    expect(sent).to.deep.equal([{ type: AO_FRAME.ATTACH }]);
  });
});
