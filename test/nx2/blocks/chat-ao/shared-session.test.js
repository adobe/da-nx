import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
import { setConfig } from '../../../../nx2/scripts/nx.js';
import { CHAT_EVENT } from '../../../../nx2/utils/chat.js';
import { PANEL_EVENT } from '../../../../nx2/utils/panel.js';
import BaseChatController from '../../../../nx2/blocks/chat-ao/base-chat-controller.js';
import CoworkerChatController from '../../../../nx2/blocks/chat-ao/coworker/controller.js';
import CmaChatController from '../../../../nx2/blocks/chat-ao/cma/controller.js';
import { AO_EVENT, AO_FRAME } from '../../../../nx2/blocks/chat-ao/ao-constants.js';
import { setMockIms, resetMockIms } from '../../mocks/ims.js';
import { REQUIRED_SERVICE_CODES } from '../../../../nx2/utils/entitlement.js';

await setConfig({ hostnames: [] });
await import('../../../../nx2/blocks/chat-ao/chat-ao.js');

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const tick = () => new Promise((resolve) => { requestAnimationFrame(resolve); });

describe('standalone input and full AO chat sharing', () => {
  const { checkAccess } = CoworkerChatController.prototype;
  let elements;
  let sockets;
  let originals;
  let episodeLoads;
  let skillLoads;
  let history;
  let org;
  let accessChecks;
  let accessEffect;
  let accessStatus;
  let accessWait;
  let profileNav;

  const patch = (object, name, value) => {
    const original = object[name];
    originals.push(() => { object[name] = original; });
    object[name] = value;
  };
  const flush = async () => {
    await tick();
    await Promise.all(elements.filter((el) => el.isConnected).map(async (el) => {
      await el.updateComplete;
      await el._input?.updateComplete;
    }));
  };
  const composer = (chat) => (chat.localName === 'nx-ao-input' ? chat : chat._input);
  const input = (chat) => composer(chat).shadowRoot.querySelector('.chat-input');
  const pills = (chat) => composer(chat).shadowRoot.querySelector('nx-pills');
  const submit = (chat, text) => {
    input(chat).value = text;
    composer(chat).shadowRoot.querySelector('form').requestSubmit();
  };
  const stop = (chat) => {
    const button = composer(chat).shadowRoot.querySelector('.chat-stop');
    button.focus();
    button.click();
  };
  const frameCount = (type) => sockets.flatMap((socket) => socket.frames)
    .filter((frame) => frame.type === type).length;
  const mount = async (options = {}) => {
    const chat = document.createElement(options.standalone ? 'nx-ao-input' : 'nx-chat-ao');
    chat.context = { org, site: 'site', path: '/first', ...options.context };
    chat.isolated = !!options.isolated;
    if (options.onSubmit) chat.onSubmit = options.onSubmit;
    if (options.addEvent) chat.addEvent = options.addEvent;
    if (!options.resolveHarness) {
      chat.harnessConfig = {
        key: `${chat._context.org}/${chat._context.site}`,
        harness: options.harness ?? 'coworker',
      };
    }
    elements.push(chat);
    document.body.append(chat);
    await chat._sessionReady;
    await chat.updateComplete;
    await chat._input?.updateComplete;
    return chat;
  };
  const pair = (harness) => Promise.all([
    mount({ harness, standalone: true }), mount({ harness }),
  ]);
  const ready = async (...chats) => {
    await Promise.all(chats.map(async (chat) => {
      await chat._sessionReady;
      await chat._session.ready;
    }));
    await flush();
  };
  const pauseChatJoin = (standalone) => {
    const Element = customElements.get(standalone ? 'nx-ao-input' : 'nx-chat-ao');
    const method = standalone ? '_joinSession' : '_initController';
    const join = Element.prototype[method];
    if (!standalone) {
      patch(Element.prototype, method, () => {});
      return (chat) => join.call(chat);
    }
    const pending = deferred();
    patch(Element.prototype, method, async function joinSession(options) {
      await pending.promise;
      return join.call(this, options);
    });
    return () => pending.resolve();
  };
  const receive = (type, data = {}, extra = {}) => sockets.at(-1).receive(type, data, extra);

  [false, true].forEach((restoreTasks) => {
    it(`${restoreTasks ? 'restores' : 'receives live'} tasks above the composer, shares updates, and clears tasks on episode switch`, async () => {
      const tasks = [{ id: '1', subject: 'Update the page', status: 'pending' }];
      history = [{ id: 'ep-tasks', updated_at: new Date().toISOString() }];
      patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async (episodeId) => (
        episodeId === 'ep-tasks' && restoreTasks
          ? [{
            role: 'assistant',
            toolCall: {
              status: 'summary', turnId: 't1', toolCallId: 't1:summary', tasks,
            },
          }]
          : []
      ));
      const [standalone, chat] = await pair('coworker');
      await ready(standalone, chat);
      const panel = () => chat.shadowRoot.querySelector('.chat-form-wrap .task-list');
      if (!restoreTasks) {
        expect(panel()).to.equal(null);
        receive(AO_EVENT.TOOL_CALL_START, {
          tool_call_id: 'tc-task', tool_name: 'task_create', arguments: { subject: tasks[0].subject },
        });
        receive(AO_EVENT.TASK_LIST_UPDATE, { items: tasks });
        await flush();
      }
      expect(panel()).to.exist;
      expect(panel().querySelector('.task-list-count').textContent).to.equal('0/1 completed');
      expect(panel().open).to.equal(true);
      panel().querySelector('summary').click();
      await flush();
      expect(panel().open).to.equal(false);

      receive(AO_EVENT.TASK_LIST_UPDATE, {
        items: [{ ...tasks[0], status: 'completed', result: 'Page updated' }],
      });
      await flush();
      expect(panel().querySelector('.task-list-count').textContent).to.equal('1/1 completed');
      expect(panel().querySelector('.task-result').textContent).to.equal('Page updated');
      expect(panel().open).to.equal(false);
      if (!restoreTasks) {
        receive(AO_EVENT.TOOL_CALL_END, { tool_call_id: 'tc-task', success: true });
        await flush();
      }

      receive(AO_EVENT.TOOL_CALL_START, {
        tool_call_id: 'tc-api', tool_name: 'api_request', arguments: { path: '/page' },
      });
      receive(AO_EVENT.TOOL_CALL_END, { tool_call_id: 'tc-api', success: true, result: 'Page fetched' });
      await flush();
      chat.shadowRoot.querySelector('.task-list-close').click();
      await flush();
      expect(panel()).to.equal(null);
      const tools = chat.shadowRoot.querySelector('.tool-call-card');
      tools.open = true;
      await flush();
      expect(chat.tasks).to.deep.equal([]);
      expect(chat.shadowRoot.querySelector('.task-reopen')).to.equal(null);
      receive(AO_EVENT.TASK_LIST_UPDATE, { items: tasks });
      await flush();
      expect(panel().open).to.equal(true);
      expect(chat.shadowRoot.querySelector('.tool-call-card')).to.equal(tools);
      expect(tools.open).to.equal(true);
      expect(chat.tasks).to.deep.equal(tasks);

      await chat._controller.switchEpisode('ep-empty');
      await flush();
      expect(panel()).to.equal(null);
      receive(AO_EVENT.TASK_LIST_UPDATE, { items: tasks });
      await flush();
      expect(panel()).to.exist;
    });
  });

  it('collapses restored tasks after remount and when reopening a session', async () => {
    const tasks = [{ id: '1', subject: 'Inspect the page', status: 'completed', result: 'Done' }];
    history = [{ id: 'ep-collapse', updated_at: new Date().toISOString() }];
    patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async (episodeId) => (
      episodeId === 'ep-collapse'
        ? [{
          role: 'assistant',
          toolCall: {
            status: 'summary', turnId: 't1', toolCallId: 't1:summary', tasks,
          },
        }]
        : []
    ));
    const chat = await mount();
    await ready(chat);
    const firstPanel = chat.shadowRoot.querySelector('.task-list');
    expect(firstPanel.open).to.equal(false);
    firstPanel.querySelector('summary').click();
    await flush();
    expect(firstPanel.open).to.equal(true);
    receive(AO_EVENT.TASK_LIST_UPDATE, { items: tasks });
    await flush();
    expect(firstPanel.open).to.equal(true);
    chat.remove();
    await flush();

    const restored = await mount();
    await ready(restored);
    expect(restored.shadowRoot.querySelector('.task-list').open).to.equal(false);
    await restored._controller.switchEpisode('ep-other');
    await restored._controller.switchEpisode('ep-collapse');
    await flush();
    expect(restored.shadowRoot.querySelector('.task-list').open).to.equal(false);
  });

  it('restores dismissed pending tasks expanded on remount and session reopening', async () => {
    const tasks = [{ id: '1', subject: 'Inspect the page', status: 'pending' }];
    history = [{ id: 'ep-dismissed', updated_at: new Date().toISOString() }];
    patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async (episodeId) => (
      episodeId === 'ep-dismissed'
        ? [{
          role: 'assistant',
          toolCall: {
            status: 'summary', turnId: 't1', toolCallId: 't1:summary', tasks,
          },
        }]
        : []
    ));
    const chat = await mount();
    await ready(chat);
    chat.shadowRoot.querySelector('.task-list-close').click();
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list')).to.equal(null);
    chat.remove();
    await flush();

    const restored = await mount();
    await ready(restored);
    const panel = () => restored.shadowRoot.querySelector('.task-list');
    expect(restored.tasks).to.deep.equal(tasks);
    expect(panel().open).to.equal(true);
    restored.shadowRoot.querySelector('.task-list-close').click();
    await flush();
    receive(AO_EVENT.TASK_LIST_UPDATE, {
      items: [{ ...tasks[0], status: 'completed', result: 'Page inspected' }],
    });
    await flush();
    expect(panel().open).to.equal(false);

    await restored._controller.switchEpisode('ep-other');
    await restored._controller.switchEpisode('ep-dismissed');
    await flush();
    expect(panel().open).to.equal(true);
    receive(AO_EVENT.USER_MESSAGE, { text: 'Suggest improvements' }, { turn_id: 't2' });
    receive(AO_EVENT.TASK_LIST_UPDATE, {
      items: [...tasks, { id: '2', subject: 'Suggest improvements', status: 'pending' }],
    });
    await flush();
    expect(panel().open).to.equal(true);
    expect(panel().querySelectorAll('.task-item')).to.have.length(2);
  });

  [false, true].forEach((metadataOnly) => {
    it(`shows the next ${metadataOnly ? 'tool metadata' : 'live'} snapshot after dismissal, even with reused IDs`, async () => {
      const oldTask = { id: '1', subject: 'Inspect the page', status: 'completed', result: 'Done' };
      let restoredMessages = [
        {
          role: 'assistant',
          toolCall: {
            status: 'summary', turnId: 't1', toolCallId: 't1:summary', tasks: [oldTask],
          },
        },
      ];
      history = [{ id: 'ep-new-work', updated_at: new Date().toISOString() }];
      patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => restoredMessages);
      const chat = await mount();
      await ready(chat);
      chat.shadowRoot.querySelector('.task-list-close').click();
      await flush();
      receive(AO_EVENT.USER_MESSAGE, { text: 'Now suggest improvements' }, { turn_id: 't2' });
      receive(AO_EVENT.TASK_LIST_UPDATE, { items: [oldTask] });
      await flush();
      expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(false);
      chat.shadowRoot.querySelector('.task-list-close').click();
      await flush();

      const newTask = {
        id: '1', subject: oldTask.subject, status: 'pending',
      };
      receive(AO_EVENT.TOOL_CALL_START, {
        tool_call_id: 'tc-new-task', tool_name: 'task_create', arguments: { subject: newTask.subject },
      });
      await flush();
      expect(chat.shadowRoot.querySelector('.task-list')).to.equal(null);
      if (!metadataOnly) receive(AO_EVENT.TASK_LIST_UPDATE, { items: [newTask] });
      receive(AO_EVENT.TOOL_CALL_END, {
        tool_call_id: 'tc-new-task',
        success: true,
        result: 'Created',
        metadata: { type: 'task_list_update', items: [newTask] },
      });
      await flush();
      expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(true);
      expect(chat.shadowRoot.querySelector('.task-reopen')).to.equal(null);
      expect(chat.shadowRoot.querySelector('.task-subject').textContent).to.equal(newTask.subject);

      restoredMessages = [
        ...restoredMessages,
        {
          role: 'assistant',
          toolCall: {
            status: 'summary', turnId: 't2', toolCallId: 't2:summary', tasks: [newTask],
          },
        },
      ];
      chat.remove();
      await flush();
      const restored = await mount();
      await ready(restored);
      expect(restored.shadowRoot.querySelector('.task-list').open).to.equal(true);
      expect(restored.shadowRoot.querySelector('.task-reopen')).to.equal(null);
    });
  });

  [false, true].forEach((scrolledUp) => {
    it(`${scrolledUp ? 'preserves reading position' : 'stays at the bottom'} when new tasks reopen the panel`, async () => {
      const tasks = [{ id: '1', subject: 'Inspect the page', status: 'completed' }];
      history = [{ id: 'ep-scroll', updated_at: new Date().toISOString() }];
      patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => [
        { role: 'user', content: 'Review the page' },
        { role: 'assistant', content: Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join('\n\n') },
        { role: 'assistant', toolCall: { status: 'summary', toolCallId: 't1:summary', tasks } },
      ]);
      const chat = await mount();
      chat.style.cssText = 'height: 600px; width: 600px; flex: none;';
      await ready(chat);
      chat.shadowRoot.querySelector('.task-list-close').click();
      await flush();
      await tick();
      const log = chat.shadowRoot.querySelector('.chat-scroll-container');
      expect(log.scrollHeight).to.be.greaterThan(log.clientHeight + 100);
      log.scrollTop = scrolledUp ? 0 : log.scrollHeight;
      const previousHeight = log.clientHeight;
      receive(AO_EVENT.TASK_LIST_UPDATE, {
        items: [...tasks, { id: '2', subject: 'Publish the page', status: 'pending' }],
      });
      await flush();
      await tick();
      expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(true);
      expect(log.clientHeight).to.be.lessThan(previousHeight);
      if (scrolledUp) {
        expect(log.scrollTop).to.equal(0);
      } else {
        expect(log.scrollHeight - log.scrollTop - log.clientHeight).to.be.at.most(1);
      }
    });
  });

  [400, 600].forEach((height) => {
    it(`keeps responses and approvals reachable with a long task list in a ${height}px panel`, async () => {
      const tasks = Array.from({ length: 12 }, (_, index) => ({
        id: String(index),
        subject: `Task ${index + 1}`,
        status: 'pending',
        description: 'Inspect the page and report the result.',
      }));
      history = [{ id: 'ep-overflow', updated_at: new Date().toISOString() }];
      patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => [
        { role: 'user', content: 'Review the page' },
        { role: 'assistant', content: Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join('\n\n') },
        { role: 'assistant', toolCall: { status: 'summary', toolCallId: 't1:summary', tasks } },
      ]);
      const chat = await mount();
      chat.style.cssText = `height: ${height}px; width: 600px; flex: none;`;
      await ready(chat);
      receive(AO_EVENT.PERMISSION_REQUEST, {
        turn_id: 't2', pending_calls: [{ id: 'write', name: 'write_file', arguments: { path: '/page' } }],
      });
      await flush();
      await tick();
      const log = chat.shadowRoot.querySelector('.chat-scroll-container');
      const panel = chat.shadowRoot.querySelector('.task-list');
      const viewport = log.getBoundingClientRect();
      const approval = chat.shadowRoot.querySelector('.permission-approve-btn').getBoundingClientRect();
      expect(log.clientHeight).to.be.greaterThan(60);
      expect(approval.top).to.be.at.least(viewport.top);
      expect(approval.bottom).to.be.at.most(viewport.bottom);
      expect(panel.scrollHeight).to.be.greaterThan(panel.clientHeight);
      panel.scrollTop = panel.scrollHeight;
      expect(panel.querySelector('.task-item:last-child').getBoundingClientRect().bottom)
        .to.be.at.most(panel.getBoundingClientRect().bottom);
      expect(panel.querySelector('summary').getBoundingClientRect().top)
        .to.be.closeTo(panel.getBoundingClientRect().top + 1, 1);
      const close = chat.shadowRoot.querySelector('.task-list-close');
      const closeRect = close.getBoundingClientRect();
      const target = chat.shadowRoot.elementFromPoint(
        closeRect.left + closeRect.width / 2,
        closeRect.top + closeRect.height / 2,
      );
      expect(target.closest('.task-list-close')).to.equal(close);
      log.scrollTop = 0;
      const response = chat.shadowRoot.querySelector('.message-content').getBoundingClientRect();
      expect(response.top).to.be.at.least(viewport.top);
      expect(response.bottom).to.be.at.most(viewport.bottom);
    });
  });

  [false, true].forEach((scrolledUp) => {
    ['mouse', 'Enter', 'Space'].forEach((activation) => {
      it(`${scrolledUp ? 'preserves reading position' : 'stays bottom-pinned'} when tasks are toggled with ${activation}`, async () => {
        const tasks = Array.from({ length: 4 }, (_, index) => ({
          id: String(index),
          subject: `Task ${index + 1}`,
          status: 'completed',
          result: 'Inspection complete.',
        }));
        history = [{ id: 'ep-toggle', updated_at: new Date().toISOString() }];
        patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => [
          { role: 'user', content: 'Review the page' },
          { role: 'assistant', content: Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join('\n\n') },
          { role: 'assistant', toolCall: { status: 'summary', toolCallId: 't1:summary', tasks } },
        ]);
        const chat = await mount();
        chat.style.cssText = 'height: 600px; width: 600px; flex: none;';
        await ready(chat);
        await tick();
        const log = chat.shadowRoot.querySelector('.chat-scroll-container');
        const panel = chat.shadowRoot.querySelector('.task-list');
        expect(panel.open).to.equal(false);
        expect(log.scrollHeight).to.be.greaterThan(log.clientHeight + 100);
        log.scrollTop = scrolledUp ? 0 : log.scrollHeight;
        const previousHeight = log.clientHeight;
        for (const open of [true, false]) {
          const summary = panel.querySelector('summary');
          if (activation === 'mouse') summary.click();
          else {
            summary.focus({ preventScroll: true });
            await sendKeys({ press: activation });
          }
          await flush();
          await tick();
          expect(panel.open).to.equal(open);
          if (open) expect(log.clientHeight).to.be.lessThan(previousHeight);
          if (scrolledUp) expect(log.scrollTop).to.equal(0);
          else expect(log.scrollHeight - log.scrollTop - log.clientHeight).to.be.at.most(1);
        }
      });
    });
  });

  it('shows a creation completion snapshot after dismissing its live snapshot', async () => {
    history = [{ id: 'ep-in-flight', updated_at: new Date().toISOString() }];
    const chat = await mount();
    await ready(chat);
    const tasks = [{ id: '1', subject: 'Inspect the page', status: 'pending' }];
    receive(AO_EVENT.TOOL_CALL_START, {
      tool_call_id: 'create-1', tool_name: 'task_create', arguments: { subject: tasks[0].subject },
    }, { turn_id: 't1' });
    receive(AO_EVENT.TASK_LIST_UPDATE, { items: tasks }, { turn_id: 't1' });
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(true);
    chat.shadowRoot.querySelector('.task-list-close').click();
    await flush();
    receive(AO_EVENT.TOOL_CALL_END, {
      tool_call_id: 'create-1',
      success: true,
      metadata: { type: 'task_list_update', items: tasks },
    }, { turn_id: 't1' });
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(true);

    receive(AO_EVENT.TOOL_CALL_START, {
      tool_call_id: 'update-1', tool_name: 'task_update', arguments: { task_id: '1' },
    }, { turn_id: 't2' });
    const completed = [{ ...tasks[0], status: 'completed', result: 'Done' }];
    receive(AO_EVENT.TASK_LIST_UPDATE, { items: completed }, { turn_id: 't2' });
    receive(AO_EVENT.TOOL_CALL_END, {
      tool_call_id: 'update-1',
      success: true,
      metadata: { type: 'task_list_update', items: completed },
    }, { turn_id: 't2' });
    await flush();
    expect(chat.tasks).to.deep.equal(completed);
    expect(chat.shadowRoot.querySelector('.task-result').textContent).to.equal('Done');
    expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(false);
    chat.shadowRoot.querySelector('.task-list-close').click();
    await flush();
    receive(AO_EVENT.TASK_LIST_UPDATE, {
      items: [...completed, { id: '2', subject: 'Publish the page', status: 'pending' }],
    });
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(true);
    expect(chat.shadowRoot.querySelectorAll('.task-item')).to.have.length(2);
    receive(AO_EVENT.TASK_LIST_UPDATE, { items: [] });
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list')).to.equal(null);
    expect(chat.shadowRoot.querySelector('.task-reopen')).to.equal(null);
  });

  it('shows only the latest restored list and forgets dismissal after later-turn progress on reload', async () => {
    const old = [{ id: '1', subject: 'Inspect', status: 'pending' }];
    const latest = [{ ...old[0], status: 'completed', result: 'Inspected' }];
    let restoredTasks = old;
    history = [{ id: 'ep-latest', updated_at: new Date().toISOString() }];
    patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => [
      {
        role: 'assistant',
        toolCall: {
          status: 'summary', toolCallId: 't1:summary', turnId: 't1', tasks: old,
        },
      },
      {
        role: 'assistant',
        toolCall: {
          status: 'summary', toolCallId: 't2:summary', turnId: 't2', tasks: restoredTasks,
        },
      },
    ]);
    const chat = await mount();
    await ready(chat);
    chat.shadowRoot.querySelector('.task-list-close').click();
    await flush();
    receive(AO_EVENT.TASK_LIST_UPDATE, { items: latest }, { turn_id: 't3' });
    await flush();
    expect(chat.shadowRoot.querySelector('.task-list').open).to.equal(false);
    restoredTasks = latest;
    chat.remove();
    await flush();
    const restored = await mount();
    await ready(restored);
    expect(restored.shadowRoot.querySelectorAll('.task-list')).to.have.length(1);
    expect(restored.shadowRoot.querySelector('.task-list').open).to.equal(false);
    expect(restored.shadowRoot.querySelector('.task-result').textContent).to.equal('Inspected');
    expect(restored.shadowRoot.querySelector('.task-reopen')).to.equal(null);
  });

  beforeEach(() => {
    org = `shared-${crypto.randomUUID()}`;
    elements = [];
    sockets = [];
    originals = [];
    episodeLoads = 0;
    skillLoads = 0;
    history = [];
    accessChecks = 0;
    accessEffect = 'permit';
    accessStatus = 200;
    accessWait = undefined;
    setMockIms({
      projectedProductContext: [{ prodCtx: { owningEntity: org } }],
    });
    const originalFetch = window.fetch;
    patch(window, 'fetch', async (resource, options) => {
      const href = String(resource);
      if (href.startsWith('/') || href.startsWith(window.location.origin)) {
        return originalFetch(resource, options);
      }
      if (href.endsWith('/api/access')) {
        accessChecks += 1;
        await accessWait?.promise;
        return new Response(JSON.stringify({
          allowed: accessEffect === 'permit', reason: null, message: null,
        }), {
          status: accessStatus, headers: { 'Content-Type': 'application/json' },
        });
      }
      // Default: treat sites as Coworker-enabled so a re-resolved harness
      // (resolveHarness on navigation) matches the explicitly-coworker mounts.
      return new Response(
        JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    });
    patch(BaseChatController.prototype, '_connectionInfo', async () => ({
      authFrame: { type: AO_FRAME.AUTH }, wsBase: 'wss://chat.test',
    }));
    patch(BaseChatController.prototype, '_resolveManifest', async () => ({ manifestId: 'test' }));
    patch(BaseChatController.prototype, '_loadCachedSkills', async () => []);
    const fetchSkills = async () => {
      skillLoads += 1;
      return [{ name: 'writeBlog', description: 'Write a blog post' }];
    };
    patch(BaseChatController.prototype, '_fetchSkills', fetchSkills);
    patch(CmaChatController.prototype, '_fetchSkills', fetchSkills);
    patch(CoworkerChatController.prototype, '_fetchEpisodes', async () => {
      episodeLoads += 1;
      return history;
    });
    patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', async () => [
      { role: 'user', content: 'Resumed conversation' },
    ]);
    patch(CoworkerChatController.prototype, '_fetchEpisodeContext', async () => null);
    patch(CoworkerChatController.prototype, '_fetchWarmSession', async () => {});
    patch(window, 'WebSocket', class extends EventTarget {
      static OPEN = 1;

      constructor(url) {
        super();
        this.url = url;
        this.frames = [];
        this.readyState = 0;
        sockets.push(this);
        queueMicrotask(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          this.dispatchEvent(new Event('open'));
        });
      }

      send(raw) {
        const frame = JSON.parse(raw);
        this.frames.push(frame);
        if (frame.type === AO_FRAME.AUTH) {
          const episode = this.url.split('/').at(-1);
          queueMicrotask(() => this.receive(AO_EVENT.SESSION_READY, {}, {
            episode_id: episode === 'new' ? `episode-${sockets.length}` : episode,
          }));
        }
      }

      receive(type, data, extra = {}) {
        this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ type, data, ...extra }),
        }));
      }

      close() {
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
      }
    });
  });

  afterEach(async () => {
    profileNav?.remove();
    profileNav = undefined;
    elements.forEach((element) => element.remove());
    await tick();
    elements.forEach((element) => {
      const { org: ownerOrg, site } = element._context;
      sessionStorage.removeItem(`nx2:cma-episode:${ownerOrg}/${site}`);
    });
    Object.keys(localStorage)
      .filter((key) => key.startsWith('nx2:chat-ao:dismissed-tasks:') && key.includes(org))
      .forEach((key) => localStorage.removeItem(key));
    originals.reverse().forEach((restore) => restore());
    resetMockIms();
  });

  it('supports explicitly bypassing the Coworker access check for both views', async () => {
    patch(CoworkerChatController.prototype, 'checkAccess', function skipAccess() {
      return checkAccess.call(this, { enforceEntitlement: false });
    });
    accessEffect = 'deny';
    accessStatus = 503;
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    expect(accessChecks).to.equal(0);
    expect(episodeLoads).to.equal(1);
    expect(skillLoads).to.equal(1);
    expect(standalone.checkVisibility()).to.equal(true);
    expect(full.shadowRoot.querySelector('.chat-status')).to.equal(null);
    [standalone, full].forEach((chat) => {
      expect(input(chat).disabled).to.equal(false);
      expect(chat._session.canSend()).to.equal(true);
    });
    submit(full, 'Send without entitlement enforcement');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
  });

  it('shares a pending Coworker access check and only initializes after permission', async () => {
    accessWait = deferred();
    history = [{ id: 'existing', updated_at: new Date().toISOString() }];
    const [standalone, full] = await pair('coworker');
    await flush();
    expect(standalone.checkVisibility()).to.equal(false);
    expect(standalone.shadowRoot.querySelector('.chat-status')).to.equal(null);
    expect(full.shadowRoot.querySelector('.chat-status').textContent).to.include('Checking Coworker access');
    [standalone, full].forEach((chat) => {
      expect(input(chat).disabled).to.equal(true);
      expect(composer(chat).shadowRoot.querySelector('.chat-stop').hidden).to.equal(true);
      expect(chat._session.canSend()).to.equal(false);
    });
    expect(accessChecks).to.equal(1);
    expect(episodeLoads).to.equal(0);
    expect(skillLoads).to.equal(0);
    expect(sockets).to.have.length(0);
    submit(full, 'Not yet');
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
    accessWait.resolve();
    await ready(standalone, full);
    expect(standalone.checkVisibility()).to.equal(true);
    expect(episodeLoads).to.equal(1);
    expect(skillLoads).to.equal(1);
    expect(input(full).disabled).to.equal(false);
    expect(full.shadowRoot.querySelector('.chat-status')).to.equal(null);
    expect(input(full).value).to.equal('Not yet');
  });

  it('offers the profile org switcher on denied access without starting the session', async () => {
    profileNav = document.createElement('nx-nav');
    const profile = document.createElement('nx-profile');
    profileNav.attachShadow({ mode: 'open' }).append(profile);
    const profileRoot = profile.attachShadow({ mode: 'open' });
    const menu = document.createElement('div');
    menu.popover = 'auto';
    const orgButton = document.createElement('button');
    orgButton.className = 'nx-menu-btn-org';
    orgButton.textContent = 'Switch Adobe organization';
    menu.append(orgButton);
    profileRoot.append(menu);
    document.body.append(profileNav);
    accessEffect = 'deny';
    history = [{ id: 'existing', updated_at: new Date().toISOString() }];
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    expect(standalone.checkVisibility()).to.equal(false);
    expect(standalone.shadowRoot.querySelector('.chat-status')).to.equal(null);
    const status = full.shadowRoot.querySelector('.chat-status');
    expect(status.textContent).to.include('Coworker unavailable');
    expect(status.textContent).to.include('correct user');
    const action = status.querySelector('button');
    expect(action.textContent).to.equal('Open Profile');
    [standalone, full].forEach((chat) => {
      action.click();
      expect(menu.matches(':popover-open')).to.equal(true);
      expect(profileRoot.activeElement).to.equal(orgButton);
      expect(input(chat).disabled).to.equal(true);
      expect(chat._session.canSend()).to.equal(false);
      submit(chat, 'Denied');
    });
    expect(accessChecks).to.equal(1);
    expect(episodeLoads).to.equal(0);
    expect(skillLoads).to.equal(0);
    expect(sockets).to.have.length(0);
  });

  [false, true].forEach((standalone) => {
    const view = standalone ? 'compact' : 'full';

    ['denied', 'error'].forEach((outcome) => {
      it(`${view}: cancels an initial auto-send on ${outcome} and preserves the draft`, async () => {
        accessEffect = outcome === 'denied' ? 'deny' : 'permit';
        accessStatus = outcome === 'error' ? 503 : 200;
        accessWait = deferred();
        const chat = await mount({ standalone });
        await chat.setPrompt('Draft from page A', { autoSend: true });
        expect(chat._pendingAutoSend).not.to.equal(undefined);
        accessWait.resolve();
        await ready(chat);
        if (standalone) {
          expect(chat.checkVisibility()).to.equal(false);
          expect(chat.shadowRoot.querySelector('.chat-status')).to.equal(null);
        }
        expect(chat._pendingAutoSend).to.equal(undefined);
        expect(input(chat).value).to.equal('Draft from page A');
        expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
        expect(episodeLoads).to.equal(0);
        expect(skillLoads).to.equal(0);
        if (outcome === 'denied') {
          await chat.setPrompt('Unavailable draft', { autoSend: true });
          expect(chat._pendingAutoSend).to.equal(undefined);
          expect(input(chat).value).to.equal('Unavailable draft');
          return;
        }

        chat.context = { ...chat._context, path: '/page-b' };
        accessStatus = 200;
        accessWait = deferred();
        const retryChat = standalone ? await mount({ context: { path: '/page-b' } }) : chat;
        await flush();
        const retry = retryChat.shadowRoot.querySelector('.chat-status button');
        retry.click();
        retry.click();
        await flush();
        expect(accessChecks).to.equal(2);
        expect(input(chat).disabled).to.equal(true);
        if (standalone) expect(chat.checkVisibility()).to.equal(false);
        accessWait.resolve();
        await ready(chat);
        await flush();
        expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
        expect(input(chat).value).to.equal('Draft from page A');
        expect(input(chat).disabled).to.equal(false);
        if (standalone) expect(chat.checkVisibility()).to.equal(true);
        submit(chat, input(chat).value);
        await flush();
        expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
        expect(chat._session.controller._context.path).to.equal('/page-b');
        expect(input(chat).value).to.equal('');
      });
    });

    it(`${view}: never queues new auto-sends while unavailable or retrying access`, async () => {
      accessStatus = 503;
      const chat = await mount({ standalone });
      await ready(chat);
      await chat.setPrompt('Unavailable draft', { autoSend: true });
      expect(chat._pendingAutoSend).to.equal(undefined);
      expect(input(chat).value).to.equal('Unavailable draft');
      accessStatus = 200;
      accessWait = deferred();
      const startup = deferred();
      const startupStarted = deferred();
      const { loadSkills } = BaseChatController.prototype;
      patch(BaseChatController.prototype, 'loadSkills', async function loadRetrySkills() {
        startupStarted.resolve();
        await startup.promise;
        return loadSkills.call(this);
      });
      const retryChat = standalone ? await mount() : chat;
      retryChat.shadowRoot.querySelector('.chat-status button').click();
      await flush();
      await chat.setPrompt('Review after Retry', { autoSend: true });
      expect(chat._pendingAutoSend).to.equal(undefined);
      accessWait.resolve();
      await startupStarted.promise;
      await chat.setPrompt('Review after Retry initialization', { autoSend: true });
      expect(chat._pendingAutoSend).to.equal(undefined);
      startup.resolve();
      await ready(chat);
      await flush();
      expect(episodeLoads).to.equal(1);
      expect(skillLoads).to.equal(1);
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
      expect(input(chat).value).to.equal('Review after Retry initialization');
      expect(input(chat).disabled).to.equal(false);
    });

    it(`${view}: cancels a pending access-gated send when only the document changes`, async () => {
      accessWait = deferred();
      const chat = await mount({ standalone });
      await chat.setPrompt('Original document draft', { autoSend: true });
      const session = chat._session;
      chat.context = { ...chat._context, path: '/page-b' };
      accessWait.resolve();
      await ready(chat);
      await flush();
      expect(chat._session).to.equal(session);
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
      expect(input(chat).value).to.equal('Original document draft');
      expect(input(chat).disabled).to.equal(false);
    });

    ['history', 'skills'].forEach((loading) => {
      it(`${view}: queues an auto-send after access is granted while ${loading} loads`, async () => {
        const pending = deferred();
        const started = deferred();
        const controller = loading === 'history'
          ? CoworkerChatController.prototype : BaseChatController.prototype;
        const method = loading === 'history' ? '_fetchEpisodes' : 'loadSkills';
        patch(controller, method, () => {
          started.resolve();
          return pending.promise;
        });
        const chat = await mount({ standalone });
        await started.promise;
        expect(accessChecks).to.equal(1);
        expect(chat._session.canSend()).to.equal(false);
        expect(await chat.setPrompt('Send after startup', { autoSend: true })).to.equal(true);
        expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
        expect(input(chat).value).to.equal('Send after startup');
        pending.resolve([]);
        await ready(chat);
        await flush();
        const frames = sockets.flatMap((socket) => socket.frames)
          .filter((frame) => frame.type === AO_FRAME.USER_INPUT);
        expect(frames).to.have.length(1);
        expect(frames[0].text).to.equal('Send after startup');
        expect(input(chat).value).to.equal('');
      });
    });
  });

  [false, true].forEach((standalone) => {
    const view = standalone ? 'compact' : 'full';
    [false, true].forEach((retryCompleted) => {
      it(`${view}: cancels a pre-join auto-send when Retry is ${retryCompleted ? 'complete' : 'pending'}`, async () => {
        accessStatus = 503;
        const other = await mount({ standalone: !standalone });
        await ready(other);
        accessStatus = 200;
        accessWait = deferred();
        other._session.retryAccess();
        await flush();
        const resumeJoin = pauseChatJoin(standalone);
        const mounted = mount({ standalone });
        const chat = elements.at(-1);
        await chat.setPrompt('Review after Retry', { autoSend: true });
        expect(chat._pendingAutoSend).not.to.equal(undefined);
        if (retryCompleted) {
          accessWait.resolve();
          await ready(other);
        }
        resumeJoin(chat);
        await mounted;
        expect(chat._session).to.equal(other._session);
        expect(chat._pendingAutoSend).to.equal(undefined);
        accessWait.resolve();
        await ready(other, chat);
        expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
        expect(input(chat).value).to.equal('Review after Retry');
      });
    });

    it(`${view}: sends a pre-join prompt when the first startup is already ready`, async () => {
      const other = await mount({ standalone: !standalone });
      await ready(other);
      const resumeJoin = pauseChatJoin(standalone);
      const mounted = mount({ standalone });
      const chat = elements.at(-1);
      await chat.setPrompt('Send on joining', { autoSend: true });
      resumeJoin(chat);
      await mounted;
      await ready(other, chat);
      expect(chat._session).to.equal(other._session);
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
      expect(other._session.controller._messages.at(-1).content).to.equal('Send on joining');
      expect(input(chat).value).to.equal('');
    });
  });

  it('does not initialize after a pending access check loses its last owner', async () => {
    accessWait = deferred();
    const chat = await mount();
    await flush();
    const session = chat._session;
    chat.remove();
    accessWait.resolve();
    await session.ready;
    expect(session.canSend()).to.equal(false);
    expect(episodeLoads).to.equal(0);
    expect(skillLoads).to.equal(0);
    expect(sockets).to.have.length(0);
  });

  it('leaves CMA startup independent of Coworker access', async () => {
    accessEffect = 'deny';
    const [standalone, chat] = await pair('cma');
    await ready(standalone, chat);
    expect(accessChecks).to.equal(0);
    expect(standalone.checkVisibility()).to.equal(true);
    expect(chat.shadowRoot.querySelector('.chat-status')).to.equal(null);
    expect(input(chat).disabled).to.equal(false);
    submit(chat, 'CMA is unchanged');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
  });

  ['coworker', 'cma'].forEach((harness) => {
    [false, true].forEach((standalone) => {
      const view = standalone ? 'compact' : 'full';
      const holdStartup = () => {
        const pending = deferred();
        if (harness === 'coworker') accessWait = pending;
        else patch(BaseChatController.prototype, 'loadSkills', () => pending.promise);
        return pending;
      };
      const userFrames = () => sockets.flatMap((socket) => socket.frames)
        .filter((frame) => frame.type === AO_FRAME.USER_INPUT);

      it(`${harness} ${view}: sends a startup prompt once after its session is ready`, async () => {
        const pending = holdStartup();
        history = [{ id: 'existing', updated_at: new Date().toISOString() }];
        const chat = await mount({ harness, standalone });
        const accepted = await chat.setPrompt('Automatic startup prompt', { autoSend: true });
        expect(accepted).to.equal(true);
        await flush();
        expect(userFrames()).to.have.length(0);
        pending.resolve();
        await ready(chat);
        await flush();
        expect(userFrames()).to.have.length(1);
        expect(userFrames()[0].text).to.equal('Automatic startup prompt');
        const { controller } = chat._session;
        expect(controller._messages.at(-1).content).to.equal('Automatic startup prompt');
        if (harness === 'coworker') {
          expect(controller._episodeId).to.equal('existing');
          expect(controller._messages[0].content).to.equal('Resumed conversation');
        }
        expect(input(chat).value).to.equal('');
      });

      it(`${harness} ${view}: keeps manual prefill immediate without sending on readiness`, async () => {
        const pending = holdStartup();
        const chat = await mount({ harness, standalone });
        await chat.setPrompt('Manual startup prompt');
        expect(input(chat).value).to.equal('Manual startup prompt');
        expect(userFrames()).to.have.length(0);
        pending.resolve();
        await ready(chat);
        expect(userFrames()).to.have.length(0);
        submit(chat, 'Manual startup prompt');
        await flush();
        expect(userFrames()).to.have.length(1);
      });

      it(`${harness} ${view}: only sends the latest prompt received during startup`, async () => {
        const pending = holdStartup();
        const chat = await mount({ harness, standalone });
        const first = chat.setPrompt('First prompt', { autoSend: true });
        await flush();
        const second = chat.setPrompt('Second prompt', { autoSend: true });
        await flush();
        pending.resolve();
        await ready(chat);
        await Promise.all([first, second]);
        await flush();
        expect(userFrames()).to.have.length(1);
        expect(userFrames()[0].text).to.equal('Second prompt');
      });

      it(`${harness} ${view}: submits the edited draft after startup instead of the original prompt`, async () => {
        const pending = holdStartup();
        const chat = await mount({ harness, standalone });
        const prompt = chat.setPrompt('Original prompt', { autoSend: true });
        await flush();
        input(chat).value = 'Author edit';
        input(chat).dispatchEvent(new Event('input'));
        pending.resolve();
        await ready(chat);
        await prompt;
        await flush();
        expect(userFrames()).to.have.length(1);
        expect(userFrames()[0].text).to.equal('Author edit');
        expect(input(chat).value).to.equal('');
      });

      it(`${harness} ${view}: rejects a busy prompt without scheduling the existing draft`, async () => {
        const chat = await mount({ harness, standalone });
        await ready(chat);
        submit(chat, 'Active turn');
        await flush();
        input(chat).value = 'Keep this draft';
        expect(await chat.setPrompt('Do not queue', { autoSend: true })).to.equal(false);
        expect(input(chat).value).to.equal('Keep this draft');
        const toast = [...document.querySelectorAll('nx-toast')].at(-1);
        expect(toast?.message).to.equal('Wait for the current response to finish');
        expect(toast?.variant).to.equal('warning');
        toast?.remove();
        stop(chat);
        await flush();
        expect(userFrames()).to.have.length(1);
        expect(input(chat).value).to.equal('Keep this draft');
      });

      it(`${harness} ${view}: cancels a pending auto-send when a manual prompt replaces it`, async () => {
        const pending = holdStartup();
        const chat = await mount({ harness, standalone });
        const prompt = chat.setPrompt('Automatic prompt', { autoSend: true });
        await flush();
        await chat.setPrompt('Review this manually');
        pending.resolve();
        await ready(chat);
        await prompt;
        await flush();
        expect(userFrames()).to.have.length(0);
        expect(input(chat).value).to.equal('Review this manually');
      });

      it(`${harness} ${view}: cancels the startup prompt on removal even if a sibling keeps the session`, async () => {
        const pending = holdStartup();
        const [compact, full] = await pair(harness);
        const chat = standalone ? compact : full;
        const sibling = standalone ? full : compact;
        const prompt = chat.setPrompt('Detached prompt', { autoSend: true });
        await flush();
        chat.remove();
        pending.resolve();
        await ready(sibling);
        await prompt;
        await flush();
        expect(userFrames()).to.have.length(0);
      });

      it(`${harness} ${view}: does not send the old prompt into a changed site`, async () => {
        const pending = holdStartup();
        const chat = await mount({ harness, standalone });
        const prompt = chat.setPrompt('Old site prompt', { autoSend: true });
        await flush();
        chat.context = { org, site: 'other-site', path: '/other' };
        chat.harnessConfig = {
          key: `${org}/other-site`, harness,
        };
        await flush();
        pending.resolve();
        await ready(chat);
        await prompt;
        await flush();
        expect(userFrames()).to.have.length(0);
      });

      it(`${harness} ${view}: does not submit after session initialization fails`, async () => {
        const pending = deferred();
        patch(BaseChatController.prototype, 'loadSkills', async () => {
          await pending.promise;
          throw new Error('Startup unavailable');
        });
        const chat = await mount({ harness, standalone });
        const prompt = chat.setPrompt('Do not send', { autoSend: true });
        await flush();
        let failure;
        const unsubscribe = chat._session.subscribe({}, {
          onUpdate: (state) => { failure = state.messages; },
        });
        try {
          pending.resolve();
          await ready(chat);
          await prompt;
          await flush();
          expect(userFrames()).to.have.length(0);
          expect(failure.at(-1).content).to.equal('Error: Startup unavailable');
        } finally {
          unsubscribe();
        }
      });
    });

    it(`${harness}: queues a document prompt until harness configuration creates the session`, async () => {
      patch(customElements.get('nx-chat-ao').prototype, '_loadConfig', async () => {});
      const full = await mount({ harness, resolveHarness: true });
      expect(full._session).to.equal(undefined);
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, {
        detail: { target: full, text: 'Prompt before flags', autoSend: true },
      }));
      await flush();
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
      full.harnessConfig = { key: `${org}/site`, harness };
      await ready(full);
      await flush();
      expect(full._controller).to.be.instanceOf(harness === 'cma'
        ? CmaChatController : CoworkerChatController);
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
      expect(full._controller._messages.at(-1).content).to.equal('Prompt before flags');
    });

    it(`${harness}: cancels a prompt when the site changes during composer delegation`, async () => {
      const full = await mount({ harness });
      await ready(full);
      const delegate = full._input.setPrompt.bind(full._input);
      patch(full._input, 'setPrompt', (...args) => {
        const sending = delegate(...args);
        full.context = { org, site: 'other-site', path: '/other' };
        full.harnessConfig = { key: `${org}/other-site`, harness };
        return sending;
      });
      await full.setPrompt('Old site prompt', { autoSend: true });
      await ready(full);
      await flush();
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
    });

    it(`${harness}: submits the edited draft when harness configuration becomes ready`, async () => {
      patch(customElements.get('nx-chat-ao').prototype, '_loadConfig', async () => {});
      const full = await mount({ harness, resolveHarness: true });
      await full.setPrompt('Automatic prompt', { autoSend: true });
      input(full).value = 'Author draft';
      input(full).dispatchEvent(new Event('input'));
      full.harnessConfig = { key: `${org}/site`, harness };
      await ready(full);
      await flush();
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
      expect(full._controller._messages.at(-1).content).to.equal('Author draft');
      expect(input(full).value).to.equal('');
    });

    it(`${harness}: pairs compact/full views without merging separate conversations`, async () => {
      history = [{ id: 'existing', updated_at: new Date().toISOString() }];
      const first = await mount({ harness });
      const second = await mount({ harness });
      const compact = await mount({ harness, standalone: true });
      const secondCompact = await mount({ harness, standalone: true });
      await ready(first, second, compact, secondCompact);
      expect(compact._session).to.equal(first._session);
      expect(secondCompact._session).to.equal(second._session);
      expect(first._session).not.to.equal(second._session);
      expect(first._input._session).to.equal(undefined);
      expect(second._input._session).to.equal(undefined);
      if (harness === 'coworker') {
        expect(first.episodeId).to.equal('existing');
        expect(second.episodeId).to.equal(undefined);
      }
      submit(secondCompact, 'Only the second conversation');
      await flush();
      expect(first.thinking).not.to.equal(true);
      expect(compact.blocked).to.equal(false);
      expect(second.messages.at(-1).content).to.equal('Only the second conversation');
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    });

    it(`${harness}: uses one live controller and accepts one send across the composer and full chat`, async () => {
      const [standalone, full] = await pair(harness);
      await ready(standalone, full);
      expect(standalone._session).to.equal(full._session);
      expect(skillLoads).to.equal(1);
      if (harness === 'coworker') expect(episodeLoads).to.equal(1);
      expect(standalone._getSlashItems('write')[1]).to.deep.equal({
        id: 'writeBlog', label: '/writeBlog', description: 'Write a blog post',
      });
      expect(full._input._getSlashItems('write')).to.deep.equal(standalone._getSlashItems('write'));
      pills(full).add({ id: 'local', label: 'Local context' });
      submit(standalone, 'From standalone');
      submit(full, 'Keep my draft');
      await flush();
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
      expect(sockets).to.have.length(1);
      expect(standalone.draft).to.equal('');
      expect(input(full).value).to.equal('Keep my draft');
      expect(pills(full).items).to.have.length(1);
      expect(input(standalone).disabled).to.equal(true);
      expect(input(full).disabled).to.equal(true);
      expect(full.messages[0].content).to.equal('From standalone');
      receive(AO_EVENT.TEXT_DELTA, { content: 'Shared stream' });
      await flush();
      expect(full.messages.at(-1)).to.include({ content: 'Shared stream', streaming: true });
      expect(full.shadowRoot.querySelector('.message-assistant').textContent)
        .to.include('Shared stream');
      stop(full);
      await flush();
      expect(standalone.blocked).to.equal(false);
      expect(full.thinking).to.equal(false);
      expect(frameCount(AO_FRAME.INTERRUPT)).to.equal(1);
      submit(full, 'From full chat');
      await flush();
      expect(standalone.blocked).to.equal(true);
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(2);
      expect(full.messages.at(-1).content).to.equal('From full chat');
      stop(standalone);
      await flush();
      expect(full.thinking).to.equal(false);
      expect(frameCount(AO_FRAME.INTERRUPT)).to.equal(2);
    });

    it(`${harness}: forwards completion events through the shared session without replaying them`, async () => {
      const [standalone, full] = await pair(harness);
      await ready(standalone, full);
      standalone.context = { ...standalone._context, path: '/compact' };
      const completed = [];
      const onCompleted = (event) => {
        completed.push({
          detail: event.detail, target: event.target, composed: event.composed,
        });
      };
      document.addEventListener(CHAT_EVENT.TURN_COMPLETED, onCompleted);
      try {
        submit(standalone, 'Notify the host');
        await flush();
        receive(AO_EVENT.TEXT_DONE, { content: 'Done' });
        expect(completed).to.have.length(0);
        receive(AO_EVENT.TURN_COMPLETED, { turn_id: 'turn' });
        expect(completed).to.have.length(1);
        expect(completed[0].target).to.equal(full);
        expect(completed[0].composed).to.equal(true);
        expect(completed[0].detail).to.deep.equal({
          org,
          site: 'site',
          path: '/compact',
          sessionId: full._controller._episodeId,
          turnId: 'turn',
          status: 'completed',
        });
        full.remove();
        receive(AO_EVENT.TURN_COMPLETED, { turn_id: 'while-detached' });
        document.body.append(full);
        await ready(full);
        expect(completed).to.have.length(1);
        receive(AO_EVENT.TURN_ABORTED, { turn_id: 'aborted' });
        expect(completed).to.have.length(2);
        expect(completed[1].detail.status).to.equal('aborted');
      } finally {
        document.removeEventListener(CHAT_EVENT.TURN_COMPLETED, onCompleted);
      }
    });

    it(`${harness}: keeps Stop focus in its own composer and does not steal focus on completion`, async () => {
      const [standalone, full] = await pair(harness);
      await ready(standalone, full);
      submit(standalone, 'Stop from compact');
      await flush();
      stop(standalone);
      await flush();
      expect(document.activeElement).to.equal(standalone);
      expect(standalone.shadowRoot.activeElement).to.equal(input(standalone));
      submit(full, 'Stop from full chat');
      await flush();
      stop(full);
      await flush();
      expect(document.activeElement).to.equal(full);
      expect(full.shadowRoot.activeElement).to.equal(full._input);
      expect(full._input.shadowRoot.activeElement).to.equal(input(full));
      submit(full, 'Finish without moving focus');
      await flush();
      const addButton = standalone.shadowRoot.querySelector('.chat-add');
      addButton.focus();
      receive(AO_EVENT.TURN_COMPLETED);
      await flush();
      expect(document.activeElement).to.equal(standalone);
      expect(standalone.shadowRoot.activeElement).to.equal(addButton);
    });

    it(`${harness}: keeps the connection alive when either UI is removed and releases the final owner`, async () => {
      const [standalone, full] = await pair(harness);
      await ready(standalone, full);
      submit(standalone, 'Stay connected');
      await flush();
      const { controller } = standalone._session;
      let destroyed = 0;
      const destroy = controller.destroy.bind(controller);
      controller.destroy = () => {
        destroyed += 1;
        destroy();
      };
      full.remove();
      await flush();
      expect(destroyed).to.equal(0);
      expect(sockets[0].readyState).to.equal(1);
      receive(AO_EVENT.TEXT_DELTA, { content: 'Still live' });
      document.body.append(full);
      await ready(full);
      expect(full._controller).to.equal(controller);
      expect(full.messages.at(-1).content).to.equal('Still live');
      standalone.remove();
      await flush();
      expect(destroyed).to.equal(0);
      receive(AO_EVENT.TEXT_DONE, { content: 'Completed' });
      receive(AO_EVENT.TURN_COMPLETED);
      await flush();
      expect(full.messages.at(-1).content).to.equal('Completed');
      full.remove();
      await flush();
      expect(destroyed).to.equal(1);
      expect(sockets[0].readyState).to.equal(3);
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, {
        detail: { target: standalone, text: 'Disconnected', autoSend: true },
      }));
      await flush();
      expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    });
  });

  it('keeps drafts and attachments local until initialization accepts a submission', async () => {
    const pending = deferred();
    const started = deferred();
    patch(CoworkerChatController.prototype, '_fetchEpisodes', () => {
      episodeLoads += 1;
      started.resolve();
      return pending.promise;
    });
    patch(BaseChatController.prototype, '_uploadAttachment', async () => 'artifact');
    const [standalone, full] = await pair('coworker');
    await started.promise;
    await flush();
    const attachment = { id: 'file', label: 'File', dataBase64: 'ZmlsZQ==' };
    standalone.addItem(attachment);
    pills(full).add({ id: 'other', label: 'Other input' });
    submit(standalone, 'Not ready');
    expect(standalone.draft).to.equal('Not ready');
    expect(standalone.items).to.deep.equal([attachment]);
    expect(episodeLoads).to.equal(1);
    expect(sockets).to.have.length(0);
    pending.resolve([]);
    await ready(standalone, full);
    submit(standalone, standalone.draft);
    await flush();
    expect(standalone.items).to.deep.equal([]);
    expect(pills(full).items).to.have.length(1);
    expect(sockets[0].frames.find((frame) => frame.type === AO_FRAME.USER_INPUT).attachments)
      .to.deep.equal(['artifact']);
  });

  it('notifies the host only when a standalone submission is accepted', async () => {
    const pending = deferred();
    patch(CoworkerChatController.prototype, '_fetchEpisodes', () => pending.promise);
    const sent = [];
    const onSent = (e) => sent.push(e.detail);
    document.addEventListener(CHAT_EVENT.MESSAGE_SENT, onSent);
    originals.push(() => document.removeEventListener(CHAT_EVENT.MESSAGE_SENT, onSent));
    const standalone = await mount({ standalone: true });
    submit(standalone, 'Not ready');
    expect(sent).to.deep.equal([]);
    pending.resolve([]);
    await ready(standalone);
    submit(standalone, standalone.draft);
    await flush();
    expect(sent).to.deep.equal([{ org, site: 'site' }]);
  });

  it('marks only the standalone input for the gradient look', async () => {
    const [standalone, full] = await pair('coworker');
    expect(standalone.hasAttribute('standalone')).to.equal(true);
    expect(standalone.shadowRoot.querySelector('.chat-surface')).to.not.equal(null);
    expect(full._input.hasAttribute('standalone')).to.equal(false);
    expect(full._input.shadowRoot.querySelector('.chat-surface')).to.equal(null);
    const form = standalone.shadowRoot.querySelector('form');
    expect(form.hasAttribute('data-has-items')).to.equal(false);
    pills(standalone).add({ id: 'pill', label: 'Pill' });
    await flush();
    expect(form.hasAttribute('data-has-items')).to.equal(true);
    pills(standalone).clear();
    await flush();
    expect(form.hasAttribute('data-has-items')).to.equal(false);
  });

  it('shows the working status in the standalone input and the full chat while a reply runs', async () => {
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    const status = (chat) => composer(chat).shadowRoot.querySelector('.chat-working');
    expect(status(standalone)).to.equal(null);
    submit(standalone, 'Working check');
    await flush();
    expect(status(standalone).textContent).to.include('Working on your question');
    expect(input(standalone).hidden).to.equal(true);
    expect(composer(standalone).shadowRoot.querySelector('form').getAttribute('aria-busy')).to.equal('true');
    expect(status(full).textContent).to.include('Working on your question');
    receive(AO_EVENT.TURN_COMPLETED);
    await flush();
    expect(status(standalone)).to.equal(null);
    expect(status(full)).to.equal(null);
    expect(input(standalone).hidden).to.equal(false);
  });

  it('asks for input instead of showing the working status while the agent waits on the user', async () => {
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    const status = (chat) => composer(chat).shadowRoot.querySelector('.chat-working');
    const opened = [];
    const panelOpened = new Promise((resolve) => {
      const onOpen = (e) => {
        opened.push(e.detail);
        resolve();
      };
      document.addEventListener(PANEL_EVENT.OPEN, onOpen);
      originals.push(() => document.removeEventListener(PANEL_EVENT.OPEN, onOpen));
    });

    submit(standalone, 'Ask me');
    await flush();
    receive(AO_EVENT.USER_QUESTION, { questions: [] });
    await flush();
    expect(status(standalone).classList.contains('chat-awaiting-input')).to.equal(true);
    expect(status(standalone).textContent).to.not.include('Working on your question');
    expect(status(standalone).querySelector('.nx-loading-spinner')).to.equal(null);
    expect(input(standalone).hidden).to.equal(true);
    expect(composer(standalone).shadowRoot.querySelector('form').getAttribute('aria-busy')).to.equal('false');
    expect(status(full)).to.equal(null);
    expect(input(full).disabled).to.equal(true);

    status(standalone).querySelector('button').click();
    await panelOpened;
    await flush();
    expect(opened).to.deep.equal([{ section: 'chat' }]);

    receive(AO_EVENT.TURN_COMPLETED);
    await flush();
    expect(status(standalone)).to.equal(null);
    expect(input(standalone).hidden).to.equal(false);
  });

  it('asks for input while a tool permission is pending', async () => {
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    const status = (chat) => composer(chat).shadowRoot.querySelector('.chat-working');
    submit(standalone, 'Use a tool');
    await flush();
    receive(AO_EVENT.PERMISSION_REQUEST, { turn_id: 'turn', pending_calls: [{ id: 'call', name: 'tool' }] });
    await flush();
    expect(status(standalone).classList.contains('chat-awaiting-input')).to.equal(true);
    expect(status(full)).to.equal(null);
  });

  it('holds an auto-send during the initial access check and sends it once ready', async () => {
    const pending = deferred();
    accessWait = pending;
    const full = await mount();
    await full.setPrompt('Fix this check', { autoSend: true });
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
    expect(full._input.draft).to.equal('Fix this check');
    pending.resolve([]);
    await ready(full);
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(full.messages[0].content).to.equal('Fix this check');
    expect(full._input.draft).to.equal('');
  });

  it('rejects an auto-send prompt while a turn is running without sending the existing draft', async () => {
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    input(full).value = 'Unrelated draft';
    submit(standalone, 'From compact');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(await full.setPrompt('Apply change', { autoSend: true })).to.equal(false);
    expect(full._input.draft).to.equal('Unrelated draft');
    const toast = [...document.querySelectorAll('nx-toast')].at(-1);
    expect(toast?.message).to.equal('Wait for the current response to finish');
    expect(toast?.variant).to.equal('warning');
    toast?.remove();
    stop(standalone);
    await flush();
    expect(full.thinking).to.equal(false);
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(full._input.draft).to.equal('Unrelated draft');
  });

  it('resolves the same configured harness for a standalone input and full chat without host callbacks', async () => {
    const fetchDefault = window.fetch;
    window.fetch = (resource, options) => {
      const href = String(resource);
      if (href.startsWith('/') || href.startsWith(window.location.origin)) {
        return fetchDefault(resource, options);
      }
      return Promise.resolve(new Response(JSON.stringify({
        flags: { data: [{ key: 'ew.coworker', value: 'cma' }] },
      })));
    };
    // ew.coworker=cma alone isn't enough - the fallback resolution path (no
    // pre-supplied harnessConfig) also requires real IMS entitlement, same
    // as chat-ao.js's own flag+entitlement resolution.
    setMockIms({
      projectedProductContext: [{ prodCtx: { owningEntity: `configured-${org}`, serviceCode: REQUIRED_SERVICE_CODES[0] } }],
    });
    const context = { org: `configured-${org}` };
    const standalone = await mount({ standalone: true, resolveHarness: true, context });
    const full = await mount({ resolveHarness: true, context });
    await flush();
    await ready(standalone, full);
    expect(standalone._session).to.equal(full._session);
    expect(full._controller).to.be.instanceOf(CmaChatController);
    expect(standalone.harness).to.equal('cma');
    submit(standalone, 'Configured shared session');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(full.messages[0].content).to.equal('Configured shared session');
  });

  [false, true].forEach((declined) => {
    it(`replaces the inline question with its ${declined ? 'declined' : 'answered'} response`, async () => {
      const [standalone, full] = await pair('coworker');
      await ready(standalone, full);
      submit(standalone, 'Ask me');
      await flush();
      receive(AO_EVENT.USER_QUESTION, {
        questions: [{
          id: 'q1',
          header: 'Format',
          question: 'Which format?',
          required: true,
          options: [{ label: 'Short' }, { label: 'Long' }],
        }],
      });
      await flush();
      const log = full.shadowRoot.querySelector('[role="log"]');
      const card = log.querySelector('nx-question-card');
      expect(card).to.not.equal(null);
      await card.updateComplete;
      expect(full.shadowRoot.querySelector('.chat-form-wrap nx-question-card')).to.equal(null);
      expect(log.querySelector('.chat-thinking')).to.equal(null);
      expect(log.querySelector('.chat-waiting').textContent).to.include('Waiting for your response');
      expect(standalone.blocked).to.equal(true);

      if (declined) {
        card.shadowRoot.querySelector('button[type="button"]').click();
      } else {
        card.shadowRoot.querySelector('input[type="radio"]').click();
        await card.updateComplete;
        card.shadowRoot.querySelector('form').requestSubmit();
      }
      await flush();

      expect(log.querySelector('nx-question-card')).to.equal(null);
      expect(log.querySelector('.chat-waiting')).to.equal(null);
      expect(log.querySelector('.chat-thinking').textContent).to.equal('Thinking...');
      const response = log.querySelector('.question-response-card');
      expect(response.querySelector(`.question-response-${declined ? 'declined' : 'answered'}`))
        .to.not.equal(null);
      if (!declined) expect(response.textContent).to.include('Short');
      expect(frameCount(AO_FRAME.QUESTION_RESPONSE)).to.equal(1);
      const frame = sockets.flatMap((socket) => socket.frames)
        .find((entry) => entry.type === AO_FRAME.QUESTION_RESPONSE);
      expect(frame.declined).to.equal(declined);
    });
  });

  it('shares pending approvals, decisions, new-session and explicit resume with the standalone composer', async () => {
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    const { controller } = standalone._session;
    submit(standalone, 'Ask me');
    await flush();
    receive(AO_EVENT.USER_QUESTION, { questions: [] });
    await flush();
    expect(standalone.blocked).to.equal(true);
    expect(full.shadowRoot.querySelector('nx-question-card').pending).to.equal(full.pendingQuestion);
    await Promise.all([controller.answerQuestion(['yes']), full._controller.answerQuestion(['yes'])]);
    expect(frameCount(AO_FRAME.QUESTION_RESPONSE)).to.equal(1);
    receive(AO_EVENT.PLAN_APPROVAL_REQUEST, { turn_id: 'plan', plan_content: 'A plan' });
    await flush();
    expect(standalone.blocked).to.equal(false);
    expect(full.pendingPlanApproval.planContent).to.equal('A plan');
    await Promise.all([controller.respondToPlanApproval('approve'), full._controller.respondToPlanApproval('approve')]);
    expect(frameCount(AO_FRAME.RESUME)).to.equal(1);
    receive(AO_EVENT.PERMISSION_REQUEST, {
      turn_id: 'permission', pending_calls: [{ id: 'tool', name: 'write', arguments: {} }],
    });
    await flush();
    expect(standalone.blocked).to.equal(true);
    await Promise.all([controller.respondToPermission('tool', true), full._controller.respondToPermission('tool', true)]);
    expect(frameCount(AO_FRAME.PERMISSION_RESPONSE)).to.equal(1);
    receive(AO_EVENT.TURN_COMPLETED);
    await flush();
    full._handleNewSession();
    await flush();
    expect(standalone.blocked).to.equal(false);
    expect(full.messages).to.deep.equal([]);
    expect(controller._episodeId).to.equal(undefined);
    await full._controller.switchEpisode('resumed');
    await flush();
    expect(full.messages[0].content).to.equal('Resumed conversation');
    expect(standalone._session.controller._episodeId).to.equal('resumed');
    expect(standalone._session).to.equal(full._session);
  });

  it('isolates independent chats by org/site and harness, and rejoins when the input changes scope '
    + '(same org/site/harness shares a session regardless of mount order - there is no more activation-key '
    + 'dimension to separate them on, #192)', async () => {
    const [standalone, full] = await pair('coworker');
    const isolated = await mount({ standalone: true, isolated: true });
    const otherSite = await mount({ context: { site: 'another' } });
    const otherOrg = await mount({ standalone: true, context: { org: `${org}-another` } });
    const cma = await mount({ standalone: true, harness: 'cma' });
    const cmaSibling = await mount({ harness: 'cma' });
    await ready(standalone, full, isolated, otherSite, otherOrg, cma, cmaSibling);
    // Same org/site/harness (cma), neither isolated - must share, not duplicate.
    expect(cmaSibling._session).to.equal(cma._session);
    const sessions = [standalone, isolated, otherSite, otherOrg, cma]
      .map((chat) => chat._session);
    expect(new Set(sessions).size).to.equal(5);
    submit(isolated, 'Only isolated');
    await flush();
    expect(full.messages).to.deep.equal([]);
    expect(standalone.blocked).to.equal(false);
    stop(isolated);
    const previous = standalone._session;
    standalone.context = { org, site: 'site', path: '/other-view', view: 'edit' };
    expect(standalone._session).to.equal(previous);
    standalone.context = { org, site: 'another', path: '/other-view' };
    await ready(standalone);
    expect(standalone._session).to.equal(otherSite._session);
    expect(full._session).to.equal(previous);
  });

  it('preserves host callbacks instead of creating another session for a controlled input', async () => {
    const sent = [];
    const full = await mount();
    const controlled = await mount({
      standalone: true, onSubmit: (payload) => sent.push(payload),
    });
    await ready(full);
    expect(controlled._session).to.equal(undefined);
    submit(controlled, 'Use the host callback');
    expect(sent[0].text).to.equal('Use the host callback');
    expect(full.messages).to.deep.equal([]);
    expect(episodeLoads).to.equal(1);
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(0);
  });

  it('routes document prompts and context to one composer, without broadcasting into isolated sessions', async () => {
    const [standalone, full] = await Promise.all([
      mount({ standalone: true, addEvent: CHAT_EVENT.ADD_TO_CHAT }), mount(),
    ]);
    await ready(standalone, full);
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, {
      detail: { org, site: 'site', text: 'Once', autoSend: true },
    }));
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(full.messages[0].content).to.equal('Once');
    stop(full);
    await flush();
    const isolated = await mount({ standalone: true, isolated: true });
    await ready(isolated);
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, {
      detail: { target: standalone, id: 'local', label: 'Only standalone' },
    }));
    expect(standalone.items).to.have.length(1);
    expect(pills(full).items ?? []).to.have.length(0);
    expect(isolated.items).to.deep.equal([]);
    expect(isolated.blocked).to.equal(false);
    input(full).blur();
    input(standalone).blur();
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, {
      detail: { text: 'Ambiguous', autoSend: true },
    }));
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
  });

  it('cancels a standalone upload stopped from the full chat before a socket is created', async () => {
    const upload = deferred();
    patch(BaseChatController.prototype, '_uploadAttachment', () => upload.promise);
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    standalone.addItem({ id: 'file', label: 'File', dataBase64: 'ZmlsZQ==' });
    submit(standalone, 'Upload this');
    await flush();
    stop(full);
    upload.resolve('artifact');
    await flush();
    expect(sockets).to.have.length(0);
    expect(standalone.blocked).to.equal(false);
    expect(full.thinking).to.equal(false);
  });

  it('does not open a pending socket after the last input/chat subscriber disconnects', async () => {
    const connection = deferred();
    patch(BaseChatController.prototype, '_connectionInfo', () => connection.promise);
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    submit(standalone, 'Connect');
    await flush();
    standalone.remove();
    full.remove();
    connection.resolve({ authFrame: { type: AO_FRAME.AUTH }, wsBase: 'wss://chat.test' });
    await flush();
    expect(sockets).to.have.length(0);
  });

  it('accepts a new full-chat send after Stop while the compact input upload is still pending', async () => {
    const upload = deferred();
    patch(BaseChatController.prototype, '_uploadAttachment', () => upload.promise);
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    standalone.addItem({ id: 'file', label: 'File', dataBase64: 'ZmlsZQ==' });
    submit(standalone, 'Cancelled upload');
    await flush();
    stop(full);
    await flush();
    submit(full, 'Send after Stop');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(full.messages.at(-1).content).to.equal('Send after Stop');
    upload.resolve('artifact');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
    expect(standalone.blocked).to.equal(true);
  });

  it('resets both consumers during a slow resume without restoring stale history or leaving them loading', async () => {
    const messages = deferred();
    patch(CoworkerChatController.prototype, '_fetchEpisodeMessages', () => messages.promise);
    const [standalone, full] = await pair('coworker');
    await ready(standalone, full);
    const resume = full._controller.switchEpisode('slow');
    full._handleNewSession();
    messages.resolve([{ role: 'user', content: 'Stale history' }]);
    await resume;
    await flush();
    expect(full.loadingEpisode).to.equal(false);
    expect(full.messages).to.deep.equal([]);
    submit(standalone, 'Fresh start');
    await flush();
    expect(frameCount(AO_FRAME.USER_INPUT)).to.equal(1);
  });

  it('preserves Coworker auto-resume for the pair without attaching an isolated input', async () => {
    history = [{ id: 'existing', updated_at: new Date().toISOString() }];
    const standalone = await mount({ standalone: true });
    const full = await mount();
    const isolated = await mount({ standalone: true, isolated: true });
    await ready(standalone, full, isolated);
    expect(standalone._session).to.equal(full._session);
    expect(full.episodeId).to.equal('existing');
    expect(isolated._session.controller._episodeId).to.equal(undefined);
    expect(sockets).to.have.length(1);
  });

  it('preserves CMA resume across compact/full lifetimes without changing the existing storage key', async () => {
    const standalone = await mount({ standalone: true, harness: 'cma' });
    const isolated = await mount({ standalone: true, harness: 'cma', isolated: true });
    await ready(standalone, isolated);
    submit(standalone, 'Persist this session');
    await flush();
    const episodeId = standalone._session.controller._episodeId;
    expect(sessionStorage.getItem(`nx2:cma-episode:${org}/site`)).to.equal(episodeId);
    stop(standalone);
    standalone.remove();
    const full = await mount({ harness: 'cma' });
    await ready(full);
    expect(full.episodeId).to.equal(episodeId);
    expect(isolated._session.controller._episodeId).to.equal(undefined);
  });
});
