import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setConfig } from '../../../../nx2/scripts/nx.js';
import { registerPanelSection, PANEL_EVENT } from '../../../../nx2/utils/panel.js';
import { CHAT_EVENT } from '../../../../nx2/utils/chat.js';
import { hashChange } from '../../../../nx2/utils/utils.js';
import { setupPanels } from '../../../../nx/blocks/shell/panels.js';
import decorate from '../../../../nx/blocks/shell/shell.js';
import { createHostActions } from '../../../../nx/utils/sdk.js';
import { resetMockIms, setMockIms } from '../../../nx2/mocks/ims.js';

const CAPABILITIES = { chatTurnCompleted: 1, stopChat: 1, chatPromptRefused: 1 };

const pause = () => new Promise((resolve) => { setTimeout(resolve, 10); });

async function waitFor(predicate) {
  for (let i = 0; i < 300; i += 1) {
    if (predicate()) return;
    await pause();
  }
  throw new Error('Timed out waiting for the shell panel.');
}

describe('nx2 fullscreen shell', () => {
  let originalUrl;
  let originalTitle;
  let originalEWUserEnabled;
  let block;
  let prompt;
  let log;
  let configs;
  const ports = [];
  const connections = [];

  before(async () => {
    await setConfig();
    await import('../../../../nx2/blocks/chat-ao/chat-ao.js');
    await import('../../../../nx2/blocks/chat/chat.js');
  });

  beforeEach(async () => {
    // A signed-in user with an IMS org: CMA needs one (resolveHarness).
    setMockIms({ projectedProductContext: [{ prodCtx: { owningEntity: 'org-1' } }] });
    sinon.spy(hashChange, 'subscribe');
    originalUrl = window.location.href;
    originalTitle = document.title;
    originalEWUserEnabled = localStorage.getItem('nx2:ew-user-enabled');
    localStorage.removeItem('nx2:ew-user-enabled');
    history.replaceState(null, '', '/app/adobe/demo/tools/open-chat/open-chat?nxver=2&ref=local');
    log = sinon.spy();
    await setConfig({ log });
    const Chat = customElements.get('nx-chat-ao');
    sinon.stub(Chat.prototype, '_initController');
    sinon.stub(Chat.prototype, '_loadConfig');
    sinon.stub(Chat.prototype, '_loadCoworkerNav');
    prompt = sinon.stub(Chat.prototype, 'setPrompt');
    configs = new Map();
    configs.set('/config/adobe/', {
      body: { flags: { data: [{ key: 'ew.enabled', value: 'true' }] } },
    });

    const fetch = window.fetch.bind(window);
    sinon.stub(window, 'fetch').callsFake((resource, options) => {
      if (String(resource).includes('/ping/')) {
        return Promise.resolve(new Response(''));
      }
      if (String(resource).includes('/config/')) {
        const config = configs.get(new URL(resource, window.location.origin).pathname);
        return Promise.resolve(new Response(
          JSON.stringify(config?.body ?? { flags: { data: [] } }),
          { status: config?.status ?? 200 },
        ));
      }
      return fetch(resource, options);
    });
    sinon.stub(HTMLIFrameElement.prototype, 'src').set(function setSrc(value) {
      this.dataset.appSrc = value;
    });
    const meta = document.createElement('meta');
    meta.name = 'template';
    meta.content = 'app-frame';
    meta.dataset.shellTest = '';
    document.head.append(meta);
    const main = document.createElement('main');
    main.dataset.shellTest = '';
    main.innerHTML = '<div class="section"><div class="block-content"><div class="nx-shell"></div></div></div>';
    document.body.append(main);
    block = main.querySelector('.nx-shell');
  });

  afterEach(() => {
    resetMockIms();
    hashChange.subscribe.returnValues.forEach((unsubscribe) => unsubscribe());
    connections.forEach((connection) => connection.destroy());
    connections.length = 0;
    ports.forEach((port) => port.close());
    ports.length = 0;
    document.querySelectorAll('[data-shell-test], aside.panel, .disclaimer').forEach((el) => el.remove());
    localStorage.removeItem('nx-panels');
    if (originalEWUserEnabled === null) localStorage.removeItem('nx2:ew-user-enabled');
    else localStorage.setItem('nx2:ew-user-enabled', originalEWUserEnabled);
    document.body.style.removeProperty('--app-frame-areas');
    document.body.style.removeProperty('--app-frame-columns');
    history.replaceState(null, '', originalUrl);
    document.title = originalTitle;
    sinon.restore();
  });

  async function connectPanels(context) {
    const panels = await setupPanels(context);
    const connection = panels.connect({ postMessage() {} });
    connections.push(connection);
    return connection.onMessage;
  }

  async function connectApp({ beforeHandshake } = {}) {
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await decorate(block);
    expect(log.called).to.equal(false);
    const iframe = block.querySelector('iframe');
    expect(iframe).to.exist;
    const send = sinon.stub(iframe.contentWindow, 'postMessage');
    await beforeHandshake?.({ clock, iframe, send });
    await clock.tickAsync(750);
    clock.restore();
    expect(send.called).to.equal(true);
    send.getCalls().forEach((call) => ports.push(call.args[2][0]));
    return {
      iframe, port: send.firstCall.args[2][0], message: send.firstCall.args[0], send,
    };
  }

  [true, false].forEach((enabled) => {
    it(`waits for selected-site flags before advertising chat support: ${enabled}`, async () => {
      const org = `handshake-${enabled}`;
      let release;
      const pending = new Promise((resolve) => { release = resolve; });
      window.fetch.withArgs(sinon.match((resource) => String(resource).includes(`/config/${org}/`)))
        .callsFake(async () => {
          await pending;
          return Response.json({ flags: { data: [{ key: 'ew.enabled', value: String(enabled) }] } });
        });
      const { message } = await connectApp({
        beforeHandshake: async ({ clock, send }) => {
          history.replaceState(null, '', `${window.location.href}#/${org}/site`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          await clock.tickAsync(750);
          expect(send.called).to.equal(false);
          release();
          await clock.tickAsync(0);
        },
      });
      expect(message.context.hash).to.equal(`#/${org}/site`);
      expect(message.capabilities).to.deep.equal(enabled ? CAPABILITIES : {});
    });
  });

  it('initializes the latest target without waiting for a superseded availability check', async () => {
    window.fetch.withArgs(sinon.match((resource) => String(resource).includes('/config/handshake-superseded/')))
      .returns(new Promise(() => {}));
    const { message } = await connectApp({
      beforeHandshake: async ({ clock, send }) => {
        const base = window.location.href.split('#')[0];
        history.replaceState(null, '', `${base}#/handshake-superseded/site`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await clock.tickAsync(750);
        expect(send.called).to.equal(false);
        history.replaceState(null, '', `${base}#/adobe/latest-site`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await clock.tickAsync(0);
      },
    });
    expect(message.context.hash).to.equal('#/adobe/latest-site');
    expect(message.capabilities).to.deep.equal(CAPABILITIES);
  });

  it('does not send an old handshake when the iframe reloads while flags are pending', async () => {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    window.fetch.withArgs(sinon.match((resource) => String(resource).includes('/config/handshake-reload/')))
      .callsFake(async () => {
        await pending;
        return Response.json({ flags: { data: [{ key: 'ew.enabled', value: 'true' }] } });
      });
    const { iframe: loadedIframe, message } = await connectApp({
      beforeHandshake: async ({ clock, iframe, send }) => {
        history.replaceState(null, '', `${window.location.href}#/handshake-reload/site`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await clock.tickAsync(750);
        expect(send.called).to.equal(false);
        iframe.dispatchEvent(new Event('load'));
        release();
        await clock.tickAsync(0);
        expect(send.called).to.equal(false);
      },
    });
    expect(message.context.hash).to.equal('#/handshake-reload/site');
    expect(loadedIframe.contentWindow.postMessage.calledOnce).to.equal(true);
    expect(message.capabilities).to.deep.equal(CAPABILITIES);
  });

  it('preserves the app URL and SDK handshake when hosted by nx2', async () => {
    const {
      iframe, message, port, send,
    } = await connectApp();
    expect(send.firstCall.args[1]).to.equal('http://localhost:3000');
    expect(iframe.dataset.appSrc).to.equal('http://localhost:3000/tools/open-chat/open-chat.html?nxver=2&ref=local');
    expect(message.ready).to.equal(true);
    expect(message.token).to.equal('test-token');
    expect(message).to.not.have.property('imsOrg');
    expect(message.context.org).to.equal('adobe');
    expect(message.context.repo).to.equal('demo');
    expect(message.context.path).to.equal('tools/open-chat/open-chat');
    expect(message.capabilities).to.deep.equal(CAPABILITIES);
    expect(document.querySelector('aside.panel')).to.equal(null);
    port.postMessage({ action: 'setTitle', details: 'Fullscreen demo' });
    await waitFor(() => document.title === 'Fullscreen demo');
    expect(document.adoptedStyleSheets.some((sheet) => sheet.path?.includes('/shell/shell.css'))).to.equal(true);
  });

  [
    { hash: '/adobe/demo/selected', expected: '#/adobe/demo/selected' },
    { hash: '', expected: '' },
  ].forEach(({ hash, expected }) => {
    it(`sets the host hash through the fullscreen SDK: ${hash || '(empty)'}`, async () => {
      history.replaceState(null, '', `${window.location.href}#/adobe/demo/original`);
      const { port } = await connectApp();
      const { origin, pathname, search } = window.location;
      port.postMessage({ action: 'setHash', details: hash });
      await waitFor(() => window.location.hash === expected);
      expect(window.location.origin).to.equal(origin);
      expect(window.location.pathname).to.equal(pathname);
      expect(window.location.search).to.equal(search);
    });
  });

  it('opens chat and sends the first prompt after the chat is mounted', async () => {
    const { port } = await connectApp();
    port.postMessage({ action: 'setPrompt', details: { text: 'Hello', autoSend: true } });
    await waitFor(() => prompt.called);
    const aside = document.querySelector('aside.panel[data-section="chat"]');
    expect(aside.hidden).to.equal(false);
    expect(prompt.firstCall.args[0]).to.equal('Hello');
    expect(prompt.firstCall.args[1].autoSend).to.equal(true);
    expect(aside.querySelector('nx-chat-ao')._context).to.deep.equal({
      org: 'adobe', site: 'demo', path: null, view: 'browse',
    });
    expect(document.body.style.getPropertyValue('--app-frame-columns')).to.contain('400px');
  });

  it('gives the legacy chat its context and prompt when ew.coworker is false', async () => {
    const Legacy = customElements.get('nx-chat');
    sinon.stub(Legacy.prototype, '_ensureController');
    const legacyPrompt = sinon.stub(Legacy.prototype, 'setPrompt');
    history.replaceState(null, '', `${window.location.href}#/legacy-org/legacy-site/page`);
    configs.set('/config/legacy-org/', {
      body: {
        flags: {
          data: [
            { key: 'ew.enabled', value: 'true' },
            { key: 'ew.coworker', value: 'false' },
          ],
        },
      },
    });
    const { port } = await connectApp();
    port.postMessage({ action: 'setPrompt', details: { text: 'Legacy', autoSend: true } });
    await waitFor(() => legacyPrompt.called);
    const aside = document.querySelector('aside.panel[data-section="chat"]');
    expect(aside.querySelector('nx-chat-ao')).to.equal(null);
    expect(aside.querySelector('nx-chat')._context).to.include({
      org: 'legacy-org', site: 'legacy-site', path: 'page', view: 'browse',
    });
    expect(legacyPrompt.firstCall.args[0]).to.equal('Legacy');
    expect(legacyPrompt.firstCall.args[1].autoSend).to.equal(true);
    expect(prompt.called).to.equal(false);
  });

  it('delivers turn completion through the fullscreen SDK subscription', async () => {
    const { port, message } = await connectApp();
    const actions = createHostActions({ port, capabilities: message.capabilities });
    const received = sinon.spy();
    const unsubscribe = actions.subscribeChatTurnCompleted(received);
    try {
      await pause();
      const detail = {
        org: 'target-org', site: 'target-site', path: 'page', status: 'completed',
      };
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
      await waitFor(() => received.called);
      expect(received.firstCall.args).to.deep.equal([detail]);
      unsubscribe();
      await pause();
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
      await pause();
      expect(received.calledOnce).to.equal(true);
    } finally {
      unsubscribe();
    }
  });

  it('cleans up subscriptions when an app connection is replaced', async () => {
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const oldPort = { postMessage: sinon.spy() };
    const oldConnection = panels.connect(oldPort);
    connections.push(oldConnection);
    oldConnection.onMessage({ action: 'subscribeChatTurnCompleted' });
    oldConnection.onMessage({ action: 'subscribeChatTurnCompleted' });
    const detail = { status: 'aborted' };
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    expect(oldPort.postMessage.calledOnce).to.equal(true);
    oldConnection.destroy();
    const nextPort = { postMessage: sinon.spy() };
    const nextConnection = panels.connect(nextPort);
    connections.push(nextConnection);
    nextConnection.onMessage({ action: 'subscribeChatTurnCompleted' });
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    expect(oldPort.postMessage.calledOnce).to.equal(true);
    expect(nextPort.postMessage.calledOnceWithExactly({
      action: 'chatTurnCompleted', detail,
    })).to.equal(true);
  });

  it('aborts only the prompts of the app that asked to stop', async () => {
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const [first, second] = [0, 1].map(() => panels.connect({ postMessage() {} }));
    connections.push(first, second);
    const sendPrompt = async (connection, text) => {
      const { callCount } = prompt;
      connection.onMessage({ action: 'setPrompt', details: { text, autoSend: true } });
      await waitFor(() => prompt.callCount > callCount);
      return prompt.lastCall.args[1].signal;
    };
    const own = await sendPrompt(first, 'First');
    const other = await sendPrompt(second, 'Second');
    first.onMessage({ action: 'stopChat' });
    expect(own.aborted).to.equal(true);
    expect(other.aborted).to.equal(false);
    const next = await sendPrompt(first, 'Third');
    expect(next.aborted).to.equal(false);
    first.destroy();
    expect(next.aborted).to.equal(false);
  });

  it('drops a prompt that is stopped while the chat is still opening', async () => {
    const onMessage = await connectPanels({ org: 'adobe', repo: 'demo' });
    onMessage({ action: 'setPrompt', details: { text: 'Hello', autoSend: true } });
    onMessage({ action: 'stopChat' });
    await waitFor(() => document.querySelector('aside.panel nx-chat-ao'));
    await pause();
    expect(prompt.called).to.equal(false);
  });

  it('tells the app when the chat refuses its prompt', async () => {
    const { port, message } = await connectApp();
    const actions = createHostActions({ port, capabilities: message.capabilities });
    const refused = sinon.spy();
    const unsubscribe = actions.subscribeChatPromptRefused(refused);
    prompt.onFirstCall().resolves(true);
    prompt.onSecondCall().resolves(false);
    port.postMessage({ action: 'setPrompt', details: { text: 'First', autoSend: true } });
    await waitFor(() => prompt.calledOnce);
    port.postMessage({ action: 'setPrompt', details: { text: 'Second', autoSend: true } });
    await waitFor(() => refused.called);
    expect(refused.args).to.deep.equal([[{ text: 'Second' }]]);
    unsubscribe();
  });

  it('uses the target-site hash instead of the app hosting repository', async () => {
    history.replaceState(null, '', `${window.location.href}#/target-org/target-site/page`);
    configs.set('/config/target-org/', {
      body: { flags: { data: [{ key: 'ew.enabled', value: 'true' }] } },
    });
    const { port } = await connectApp();
    port.postMessage({ action: 'setPrompt', details: { text: 'Target site' } });
    await waitFor(() => prompt.called);
    const chat = document.querySelector('aside.panel nx-chat-ao');
    expect(chat._context).to.include({
      org: 'target-org', site: 'target-site', path: 'page', view: 'browse',
    });
    expect(prompt.firstCall.args[0]).to.equal('Target site');
    expect(prompt.firstCall.args[1].autoSend).to.equal(false);
  });

  it('supports setPrompt and reopens the same chat after closing it', async () => {
    const { port } = await connectApp();
    port.postMessage({ action: 'setPrompt', details: { text: 'First' } });
    await waitFor(() => prompt.calledOnce);
    const aside = document.querySelector('aside.panel');
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.CLOSE, { detail: { section: 'chat' } }));
    expect(aside.hidden).to.equal(true);
    port.postMessage({ action: 'setPrompt', details: { text: 'Second' } });
    await waitFor(() => prompt.calledTwice);
    expect(aside.hidden).to.equal(false);
    expect(document.querySelectorAll('aside.panel').length).to.equal(1);
    expect(prompt.secondCall.args[0]).to.equal('Second');
  });

  it('reopening a chat panel without a chat element does not throw', async () => {
    const errors = [];
    const onRejection = (event) => {
      errors.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', onRejection);
    try {
      const { port } = await connectApp();
      port.postMessage({ action: 'showPanel', details: 'chat' });
      await waitFor(() => document.querySelector('aside.panel nx-chat-ao'));
      const aside = document.querySelector('aside.panel[data-section="chat"]');
      document.dispatchEvent(new CustomEvent(PANEL_EVENT.CLOSE, { detail: { section: 'chat' } }));
      aside.querySelector('nx-chat-ao').remove();
      document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'chat' } }));
      await waitFor(() => !aside.hidden);
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(errors).to.deep.equal([]);
    } finally {
      window.removeEventListener('unhandledrejection', onRejection);
    }
  });

  it('removes open chat and blocks SDK commands after navigating to a disabled site', async () => {
    configs.set('/config/adobe/navigation-disabled/', {
      body: { flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } },
    });
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const port = { postMessage: sinon.spy() };
    const connection = panels.connect(port);
    connections.push(connection);
    connection.onMessage({ action: 'subscribeChatTurnCompleted' });
    connection.onMessage({ action: 'setPrompt', details: { text: 'Before navigation' } });
    await waitFor(() => prompt.calledOnce);

    history.replaceState(null, '', `${window.location.href}#/adobe/navigation-disabled`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await pause();
    expect(document.querySelector('aside.panel')).to.equal(null);
    expect(panels.capabilities).to.deep.equal({});
    expect(document.body.style.getPropertyValue('--app-frame-columns')).not.to.contain('400px');
    connection.onMessage({ action: 'setPrompt', details: { text: 'Blocked' } });
    connection.onMessage({ action: 'showPanel', details: 'chat' });
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'chat' } }));
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, {
      detail: { status: 'completed' },
    }));
    await pause();
    expect(prompt.calledOnce).to.equal(true);
    expect(port.postMessage.args).to.deep.equal([
      [{ action: 'chatPromptRefused', detail: { text: 'Blocked' } }],
    ]);
    expect(document.querySelector('aside.panel')).to.equal(null);
  });

  it('enables chat after navigating from a disabled target back to the app host', async () => {
    history.replaceState(null, '', `${window.location.href}#/legacy-navigation/site`);
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const connection = panels.connect({ postMessage() {} });
    connections.push(connection);
    expect(panels.capabilities).to.deep.equal({});

    history.replaceState(null, '', window.location.href.split('#')[0]);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => panels.capabilities.chatTurnCompleted === 1);
    connection.onMessage({ action: 'setPrompt', details: { text: 'Enabled again' } });
    await waitFor(() => prompt.calledOnce);
    expect(document.querySelector('aside.panel nx-chat-ao')._context).to.include({
      org: 'adobe', site: 'demo',
    });
  });

  it('keeps chat open with the new context when navigating between enabled sites', async () => {
    const onMessage = await connectPanels({ org: 'adobe', repo: 'demo' });
    onMessage({ action: 'setPrompt', details: { text: 'Before navigation' } });
    await waitFor(() => prompt.calledOnce);
    history.replaceState(null, '', `${window.location.href}#/adobe/navigation-enabled/page`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => document.querySelector('aside.panel:not([hidden]) nx-chat-ao'));
    expect(document.querySelector('aside.panel nx-chat-ao')._context).to.include({
      org: 'adobe', site: 'navigation-enabled', path: 'page',
    });
    expect(prompt.calledOnce).to.equal(true);
  });

  it('ignores a stale availability check after another site navigation', async () => {
    let release;
    const { fetch } = window;
    fetch.withArgs(sinon.match((resource) => String(resource).includes('/config/navigation-slow/')))
      .returns(new Promise((resolve) => { release = resolve; }));
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const connection = panels.connect({ postMessage() {} });
    connections.push(connection);
    const base = window.location.href.split('#')[0];
    history.replaceState(null, '', `${base}#/navigation-slow/site`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(panels.capabilities).to.deep.equal({});
    connection.onMessage({ action: 'setPrompt', details: { text: 'Still checking' } });
    expect(prompt.called).to.equal(false);

    history.replaceState(null, '', `${base}#/legacy-navigation-latest/site`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await pause();
    release(new Response(JSON.stringify({
      flags: { data: [{ key: 'ew.enabled', value: 'true' }] },
    })));
    await pause();
    expect(panels.capabilities).to.deep.equal({});
    connection.onMessage({ action: 'showPanel', details: 'chat' });
    await pause();
    expect(document.querySelector('aside.panel')).to.equal(null);
  });

  it('stops checking hash navigation when the app connection is destroyed', async () => {
    const panels = await setupPanels({ org: 'adobe', repo: 'demo' });
    const connection = panels.connect({ postMessage() {} });
    connections.push(connection);
    connection.destroy();
    window.fetch.resetHistory();
    history.replaceState(null, '', `${window.location.href}#/disconnected-navigation/site`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await pause();
    expect(window.fetch.called).to.equal(false);
  });

  it('opens chat without a prompt through showPanel', async () => {
    const { port } = await connectApp();
    port.postMessage({ action: 'showPanel', details: 'chat' });
    await waitFor(() => document.querySelector('aside.panel nx-chat-ao'));
    expect(prompt.called).to.equal(false);
  });

  it('opens other registered panels through showPanel', async () => {
    const { port } = await connectApp();
    registerPanelSection('demo-tools', {
      position: 'after',
      getContent: async () => document.createElement('div'),
    });
    port.postMessage({ action: 'showPanel', details: 'demo-tools' });
    await waitFor(() => document.querySelector('aside.panel[data-section="demo-tools"]'));
    expect(prompt.called).to.equal(false);
  });

  it('reports malformed chat commands without opening a panel', async () => {
    const onMessage = await connectPanels({ org: 'adobe', repo: 'demo' });
    onMessage({ action: 'setPrompt', details: { text: 42 } });
    expect(log.calledOnce).to.equal(true);
    expect(document.querySelector('aside.panel')).to.equal(null);
  });

  it('does not forward unrelated SDK commands as chat prompts', async () => {
    const listener = sinon.spy();
    document.addEventListener(PANEL_EVENT.OPEN, listener);
    const onMessage = await connectPanels({ org: 'adobe', repo: 'demo' });
    onMessage({ action: 'setTitle', details: 'Title' });
    document.removeEventListener(PANEL_EVENT.OPEN, listener);
    expect(listener.called).to.equal(false);
  });

  async function assertChatBlocked({ org, site }) {
    const panels = await setupPanels({ org, repo: site });
    expect(panels.capabilities).to.deep.equal({});
    const port = { postMessage: sinon.spy() };
    const connection = panels.connect(port);
    connections.push(connection);
    const { onMessage } = connection;
    onMessage({ action: 'subscribeChatTurnCompleted' });
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, {
      detail: { status: 'completed' },
    }));
    expect(port.postMessage.called).to.equal(false);
    const open = sinon.spy();
    document.addEventListener(PANEL_EVENT.OPEN, open);
    try {
      onMessage({ action: 'setPrompt', details: { text: 'Blocked', autoSend: true } });
      expect(port.postMessage.args).to.deep.equal([
        [{ action: 'chatPromptRefused', detail: { text: 'Blocked' } }],
      ]);
      onMessage({ action: 'showPanel', details: 'chat' });
      expect(open.called).to.equal(false);
      expect(prompt.called).to.equal(false);
      expect(log.called).to.equal(false);
      expect(document.querySelector('aside.panel')).to.equal(null);
    } finally {
      document.removeEventListener(PANEL_EVENT.OPEN, open);
    }
    return onMessage;
  }

  it('silently blocks chat disabled in the app org config', async () => {
    history.replaceState(null, '', '/app/chat-disabled-org/demo/tools/app');
    configs.set('/config/chat-disabled-org/', {
      body: {
        flags: {
          data: [
            { key: 'ew.enabled', value: 'true' },
            { key: 'ew.disableChat', value: 'true' },
          ],
        },
      },
    });
    await assertChatBlocked({ org: 'chat-disabled-org', site: 'demo' });
  });

  it('silently blocks chat disabled in the app site config without a target hash', async () => {
    history.replaceState(null, '', '/app/adobe/chat-disabled-site/tools/app');
    configs.set('/config/adobe/chat-disabled-site/', {
      body: { flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } },
    });
    await assertChatBlocked({ org: 'adobe', site: 'chat-disabled-site' });
  });

  it('enables chat for a hash site even when the app hosting site disables it', async () => {
    history.replaceState(null, '', '/app/adobe/disabled-host/tools/app?ref=local#/exp-workspace/frescopa');
    configs.set('/config/adobe/disabled-host/', {
      body: { flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } },
    });
    configs.set('/config/exp-workspace/', {
      body: { flags: { data: [{ key: 'ew.enabled', value: 'true' }] } },
    });
    const { port, message } = await connectApp();
    expect(message.capabilities).to.deep.equal(CAPABILITIES);
    port.postMessage({ action: 'setPrompt', details: { text: 'Target site' } });
    await waitFor(() => prompt.called);
    expect(document.querySelector('aside.panel nx-chat-ao')._context).to.include({
      org: 'exp-workspace', site: 'frescopa', path: null, view: 'browse',
    });
  });

  it('blocks chat when the hash site disables it even though the app host enables it', async () => {
    history.replaceState(null, '', '/app/adobe/demo/tools/app#/target-org/disabled-target');
    configs.set('/config/target-org/', {
      body: { flags: { data: [{ key: 'ew.enabled', value: 'true' }] } },
    });
    configs.set('/config/target-org/disabled-target/', {
      body: { flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } },
    });
    await assertChatBlocked({ org: 'adobe', site: 'demo' });
  });

  it('honors the hash org flag when targeting a document', async () => {
    history.replaceState(null, '', '/app/adobe/demo/tools/app#/disabled-target-org/site/page');
    configs.set('/config/disabled-target-org/', {
      body: {
        flags: {
          data: [
            { key: 'ew.enabled', value: 'true' },
            { key: 'ew.disableChat', value: 'true' },
          ],
        },
      },
    });
    await assertChatBlocked({ org: 'adobe', site: 'demo' });
  });

  [401, 403].forEach((status) => {
    it(`inherits org EW enablement when the app site config returns ${status}`, async () => {
      const site = `chat-denied-${status}`;
      history.replaceState(null, '', `/app/adobe/${site}/tools/app`);
      configs.set(`/config/adobe/${site}/`, { status });
      const panels = await setupPanels({ org: 'adobe', repo: site });
      expect(panels.capabilities).to.deep.equal(CAPABILITIES);
      const connection = panels.connect({ postMessage() {} });
      connections.push(connection);
      connection.onMessage({ action: 'setPrompt', details: { text: 'Hello' } });
      await waitFor(() => prompt.called);
    });
  });

  it('blocks chat for a hash site without EW enablement even when the app host enables EW', async () => {
    history.replaceState(null, '', '/app/adobe/demo/tools/app#/legacy-target-org/site');
    await assertChatBlocked({ org: 'adobe', site: 'demo' });
  });

  it('blocks chat when site-level EW disablement overrides the enabled org', async () => {
    history.replaceState(null, '', '/app/adobe/ew-disabled-site/tools/app');
    configs.set('/config/adobe/ew-disabled-site/', {
      body: { flags: { data: [{ key: 'ew.enabled', value: 'false' }] } },
    });
    await assertChatBlocked({ org: 'adobe', site: 'ew-disabled-site' });
  });

  it('allows browser EW opt-in for a hash site without site EW enablement', async () => {
    history.replaceState(null, '', '/app/adobe/demo/tools/app#/opted-in-org/site');
    localStorage.setItem('nx2:ew-user-enabled', 'true');
    const { port, message } = await connectApp();
    expect(message.capabilities).to.deep.equal(CAPABILITIES);
    port.postMessage({ action: 'setPrompt', details: { text: 'Opted-in site' } });
    await waitFor(() => prompt.called);
    expect(document.querySelector('aside.panel nx-chat-ao')._context).to.include({
      org: 'opted-in-org', site: 'site', path: null, view: 'browse',
    });
  });

  ['/app', '/app/adobe', '/apps/adobe/demo'].forEach((path) => {
    it(`silently blocks chat outside a site-app URL: ${path}`, async () => {
      history.replaceState(null, '', path);
      await assertChatBlocked({ org: 'adobe', site: 'demo' });
    });
  });

  it('keeps other registered panels usable when chat is disabled', async () => {
    history.replaceState(null, '', '/app/adobe/chat-disabled-tools/tools/app');
    configs.set('/config/adobe/chat-disabled-tools/', {
      body: { flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } },
    });
    const onMessage = await assertChatBlocked({ org: 'adobe', site: 'chat-disabled-tools' });
    registerPanelSection('allowed-tools', {
      position: 'after',
      getContent: async () => document.createElement('div'),
    });
    onMessage({ action: 'showPanel', details: 'allowed-tools' });
    await waitFor(() => document.querySelector('aside.panel[data-section="allowed-tools"]'));
  });
});
