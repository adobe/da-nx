import { expect } from '@esm-bundle/chai';
import CmaChatController from '../../../../nx2/blocks/chat-ao/cma/controller.js';
import { CMA_BRIDGE_WS_BASE, CMA_BRIDGE_HTTP_BASE } from '../../../../nx2/blocks/chat-ao/cma/constants.js';
import { resetMockIms, setMockIms } from '../../mocks/ims.js';

function reset() {
  sessionStorage.clear();
  resetMockIms();
}

function makeController({ context = { org: 'o', site: 's' } } = {}) {
  const updates = [];
  const sent = [];
  const controller = new CmaChatController({ onUpdate: (u) => updates.push(u) });
  controller.setContext(context);
  // Keep tests off the network/socket.
  controller._ensureSocket = async () => { };
  controller._attach = async () => { };
  controller._resolveManifest = async () => ({ manifestId: 'experience-workspace', debugMode: false });
  controller._ws = { send: (msg) => sent.push(JSON.parse(msg)), close: () => { } };
  return { controller, updates, sent };
}

describe('cma-controller connection', () => {
  beforeEach(reset);
  afterEach(reset);

  it('routes the socket to the CMA bridge and carries x-site, no activation key', async () => {
    const { controller } = makeController({ context: { org: 'acme', site: 'www' } });

    const { authFrame, wsBase } = await controller._connectionInfo();

    expect(wsBase).to.equal(CMA_BRIDGE_WS_BASE);
    expect(authFrame).to.not.have.property('activationKey');
    expect(authFrame['x-site']).to.equal('acme/www');
    expect(authFrame.type).to.equal('AUTH');
  });

  it('does not advertise an A2UI component catalog on a new session', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('hello bridge');

    expect(sent[0].type).to.equal('USER_INPUT');
    expect(sent[0]).to.not.have.property('catalogUrl');
  });
});

describe('cma-controller reload resume', () => {
  beforeEach(reset);
  afterEach(reset);

  it('persists the episode id per site and identity on session-ready', async () => {
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller._resolveIdentityKey();
    controller._onSessionReady({ episode_id: 'ep-123' });
    expect(controller._episodeId).to.equal('ep-123');
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:test-user@AdobeID')).to.equal('ep-123');
    expect(controller._resuming).to.equal(false);
  });

  it('keeps per-site pointers isolated', async () => {
    const { controller } = makeController({ context: { org: 'o', site: 's1' } });
    await controller._resolveIdentityKey();
    controller._onSessionReady({ episode_id: 'ep-1' });
    controller.setContext({ org: 'o', site: 's2' });
    expect(controller._restoreEpisodeId()).to.equal(undefined);
  });

  it('keeps pointers isolated across identities in the same tab (shared sessionStorage)', async () => {
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    setMockIms({ userId: 'user-a' });
    await controller._resolveIdentityKey();
    controller._onSessionReady({ episode_id: 'ep-a' });
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:user-a')).to.equal('ep-a');

    // Same tab, no reload: a second identity signs in (e.g. a shared/test
    // profile switching accounts) and gets its own controller instance.
    resetMockIms();
    setMockIms({ userId: 'user-b' });
    const second = makeController({ context: { org: 'o', site: 's' } }).controller;
    await second._resolveIdentityKey();

    expect(second._restoreEpisodeId()).to.equal(undefined);
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:user-a')).to.equal('ep-a');
  });

  it('keeps no pointer when IMS returns no user id', async () => {
    setMockIms({ userId: '' });
    sessionStorage.setItem('nx2:cma-episode:o/s:', 'ep-shared');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });

    await controller.loadEpisodes();
    expect(controller._resuming).to.not.equal(true);

    controller._onSessionReady({ episode_id: 'ep-new' });
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:')).to.equal('ep-shared');
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('nx2:cma-episode:'))).to.have.length(1);
  });

  it('starts chat with no resume pointer when IMS rejects (e.g. a timeout)', async () => {
    setMockIms({ rejectError: new Error('IMS timeout') });
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-stored');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });

    await controller.loadEpisodes();

    expect(controller._resuming).to.not.equal(true);
    expect(controller._episodeId).to.equal(undefined);
  });

  it('resumes the stored session (no REST list) and marks the attempt', async () => {
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-stored');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });

    await controller.loadEpisodes();

    expect(controller._resuming).to.equal(true);
    expect(controller._episodeId).to.equal('ep-stored');
    expect(controller._messages).to.deep.equal([]);
  });

  it('does nothing special when there is no stored session', async () => {
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller.loadEpisodes();
    expect(controller._resuming).to.not.equal(true);
    expect(controller._episodeId).to.equal(undefined);
  });

  it('drops a rejected resume pointer and starts fresh', async () => {
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-dead');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller.loadEpisodes();
    expect(controller._resuming).to.equal(true);

    controller._onSessionError({ data: { message: 'gone' } });

    expect(controller._resuming).to.equal(false);
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:test-user@AdobeID')).to.equal(null);
    expect(controller._episodeId).to.equal(undefined);
  });

  it('recovers from the bridge ownership reject on resume (real ERROR frame shape)', async () => {
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-not-mine');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller.loadEpisodes();

    controller._onSessionError({ type: 'ERROR', message: 'Session does not belong to the calling user' });

    expect(controller._resuming).to.equal(false);
    expect(controller._episodeId).to.equal(undefined);
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:test-user@AdobeID')).to.equal(null);
    expect(controller._messages).to.deep.equal([]);
  });

  it('surfaces an ownership error during a live turn instead of wiping the conversation', async () => {
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller._resolveIdentityKey();
    controller._episodeId = 'ep-123';
    controller._messages = [{ role: 'user', content: 'earlier question' }];
    controller._thinking = true;

    controller._onSessionError({ type: 'ERROR', message: 'Session does not belong to the calling tenant' });

    expect(controller._episodeId).to.equal('ep-123');
    expect(controller._messages[0]).to.deep.equal({ role: 'user', content: 'earlier question' });
    expect(controller._messages.at(-1).content).to.match(/^Error: /);
  });

  it('a new chat started while identity resolves is not overridden by the old pointer', async () => {
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-old');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });

    const loading = controller.loadEpisodes();
    controller.startNewEpisode();
    await loading;

    expect(controller._resuming).to.not.equal(true);
    expect(controller._episodeId).to.equal(undefined);
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:test-user@AdobeID')).to.equal(null);
  });

  it('clears the resume pointer on an explicit new session', async () => {
    sessionStorage.setItem('nx2:cma-episode:o/s:test-user@AdobeID', 'ep-old');
    const { controller } = makeController({ context: { org: 'o', site: 's' } });
    await controller._resolveIdentityKey();
    controller.startNewEpisode();
    expect(sessionStorage.getItem('nx2:cma-episode:o/s:test-user@AdobeID')).to.equal(null);
  });
});

describe('cma-controller attachments', () => {
  function installUploadFetch(routes) {
    const calls = [];
    const origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), opts });
      const route = routes.find((r) => r.match(url.toString(), opts));
      if (!route) throw new Error(`unexpected fetch: ${url}`);
      return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 });
    };
    return { calls, restore: () => { window.fetch = origFetch; } };
  }

  beforeEach(() => {
    reset();
    setMockIms({
      projectedProductContext: [{ prodCtx: { owningEntity: 'tenant-123' } }],
    });
  });
  afterEach(reset);

  it('uploads an attachment to the CMA bridge files endpoint before sending', async () => {
    const { calls, restore } = installUploadFetch([
      {
        match: (url, opts) => url === `${CMA_BRIDGE_HTTP_BASE}/api/v1/files` && opts.method === 'POST',
        body: [{ id: 'file_1', filename: 'brief.pdf', mime_type: 'application/pdf' }],
        status: 201,
      },
    ]);
    const { controller, sent } = makeController();

    try {
      await controller.sendMessage('here is the brief', [], [
        { id: 'b1', fileName: 'brief.pdf', mediaType: 'application/pdf', dataBase64: btoa('brief-bytes') },
      ]);
    } finally {
      restore();
    }

    expect(sent[0].text).to.equal('here is the brief');
    expect(sent[0].attachments).to.deep.equal(['file_1']);
    expect(calls[0].opts.headers.authorization).to.equal('Bearer test-token');
    expect(calls[0].opts.headers['x-tenant-id']).to.equal('tenant-123');
  });

  it('prepends failed-upload text and omits attachments when bridge upload fails', async () => {
    const { restore } = installUploadFetch([
      {
        match: (url, opts) => url === `${CMA_BRIDGE_HTTP_BASE}/api/v1/files` && opts.method === 'POST',
        status: 502,
        body: { error: 'upload failed' },
      },
    ]);
    const { controller, sent } = makeController();

    try {
      await controller.sendMessage('please review', [], [
        { id: 'b2', fileName: 'brief.pdf', mediaType: 'application/pdf', dataBase64: btoa('brief-bytes') },
      ]);
    } finally {
      restore();
    }

    expect(sent[0].text).to.equal('[Attachments]\n- Attached file: brief.pdf — upload failed\nplease review');
    expect(sent[0]).to.not.have.property('attachments');
  });
});

describe('cma-controller error surfacing', () => {
  beforeEach(reset);
  afterEach(reset);

  it('stays silent on an idle error (no active turn)', () => {
    const { controller } = makeController();
    controller._onSessionError({ data: { message: 'idle' } });
    expect(controller._messages).to.deep.equal([]);
  });

  it('maps a not-provisioned error to tester-facing copy during a turn', () => {
    const { controller } = makeController();
    controller._thinking = true; // active turn => _blockedByActiveTurn
    controller._onSessionError({ data: { message: 'Tenant acme is not provisioned for the required product' } });
    const last = controller._messages.at(-1);
    expect(last.content).to.contain('isn\'t provisioned for the alternate assistant');
  });

  it('maps the bridge missing-tenant reject to a readable message', () => {
    const { controller } = makeController();
    controller._thinking = true;
    controller._onSessionError({ type: 'ERROR', message: 'x-tenant-id and x-user-id are required' });
    expect(controller._messages.at(-1).content).to.contain('isn\'t linked to an organization');
  });
});

describe('cma-controller never calls Agent Orchestrator', () => {
  let savedFetch;
  let urls;
  beforeEach(() => {
    resetMockIms();
    setMockIms({ projectedProductContext: [{ prodCtx: { owningEntity: 'org-1', serviceCode: 'dma_tartan' } }] });
    savedFetch = window.fetch;
    urls = [];
    window.fetch = async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ flags: { data: [] }, manifest_id: 'coworker-manifest' }), { status: 200 });
    };
  });
  afterEach(() => {
    window.fetch = savedFetch;
    resetMockIms();
  });

  it('resolves the manifest without the AO user override', async () => {
    const ctrl = new CmaChatController({ onUpdate: () => {} });
    ctrl.setContext({ org: 'o', site: 's' });
    const { manifestId } = await ctrl._resolveManifest('');
    expect(manifestId).to.not.equal('coworker-manifest');
    expect(urls.some((u) => u.includes('agent-orchestrator'))).to.equal(false);
    ctrl.destroy?.();
  });

  it('lists skills without an AO call and caches them per site', async () => {
    const ctrl = new CmaChatController({ onUpdate: () => {} });
    ctrl.setContext({ org: 'o', site: 's' });
    expect(ctrl._skillsCacheScope()).to.equal('cma--o/s');
    await ctrl._fetchSkills();
    expect(urls.some((u) => u.includes('agent-orchestrator'))).to.equal(false);
    ctrl.destroy?.();
  });
});

describe('cma-controller mcp_server_error', () => {
  const frame = (name, ctx = 'sess-1') => ({
    type: 'mcp_server_error', context_id: ctx, data: { mcp_server_name: name, message: 'raw upstream text' },
  });
  const withChat = () => {
    const made = makeController();
    made.controller._messages = [{ role: 'user', content: 'hi' }];
    return made;
  };

  beforeEach(reset);

  it('shows one notice per server per session, without ending the turn', () => {
    const { controller } = withChat();
    controller._thinking = true;
    controller._handleServerEvent(frame('workfront-mcp'));
    controller._handleServerEvent(frame('workfront-mcp'));
    expect(controller._messages).to.have.length(2);
    expect(controller._messages[1].content).to.include('"workfront-mcp" could not sign in');
    expect(controller._messages[1].content).to.not.include('raw upstream text');
    expect(controller._thinking).to.equal(true);
  });

  it('notices each server and each new session separately', () => {
    const { controller } = withChat();
    controller._handleServerEvent(frame('a'));
    controller._handleServerEvent(frame('b'));
    controller._handleServerEvent(frame('a', 'sess-2'));
    expect(controller._messages).to.have.length(4);
  });

  it('never puts a markdown-capable server name into the notice', () => {
    const { controller } = withChat();
    controller._handleServerEvent(frame('x](https://evil.example)![i](https://evil.example/p.png)'));
    const { content } = controller._messages[1];
    expect(content).to.match(/^An MCP server could not sign in/);
    expect(content).to.not.include('evil');
  });

  it('ignores a frame without a usable server name', () => {
    const { controller } = withChat();
    controller._handleServerEvent({ type: 'mcp_server_error', context_id: 'sess-1', data: {} });
    controller._handleServerEvent(frame('   '));
    controller._handleServerEvent(frame({ not: 'a string' }));
    expect(controller._messages).to.have.length(1);
  });

  it('holds a notice in an empty chat and shows it after the first user message', async () => {
    const { controller } = makeController();
    controller._handleServerEvent(frame('workfront-mcp'));
    expect(controller._messages).to.deep.equal([]);
    await controller.sendMessage('hello');
    expect(controller._messages[0]).to.include({ role: 'user', content: 'hello' });
    expect(controller._messages[1].content).to.include('"workfront-mcp" could not sign in');
  });

  it('a new chat forgets earlier notices and held ones', () => {
    const { controller } = makeController();
    controller._handleServerEvent(frame('held', undefined));
    controller._messages = [{ role: 'user', content: 'hi' }];
    controller._handleServerEvent(frame('a', undefined));
    controller.startNewEpisode();
    expect(controller._heldNotices).to.equal(undefined);
    controller._messages = [{ role: 'user', content: 'again' }];
    controller._handleServerEvent(frame('a', undefined));
    expect(controller._messages).to.have.length(2);
  });
});
