import { expect } from '@esm-bundle/chai';
import CoworkerChatController from '../../../../nx2/blocks/chat-ao/coworker/controller.js';
import {
  AO_HTTP_BASE, AO_COMPONENT_CATALOG_URL,
} from '../../../../nx2/blocks/chat-ao/coworker/constants.js';
import { AO_MANIFEST_ID } from '../../../../nx2/blocks/chat-ao/ao-constants.js';
import { setMockIms, resetMockIms } from '../../mocks/ims.js';

const APPLICATION = {
  id: 'da.live',
  name: 'Experience Workspace',
  description: 'Experience Workspace, built on da.live: an intelligent authoring surface '
    + 'where humans and AI agents collaborate to build, edit, and optimize digital experiences.',
};

function makeController() {
  const updates = [];
  const sent = [];
  const controller = new CoworkerChatController({ onUpdate: (u) => updates.push(u) });
  controller._ensureSocket = async () => { };
  controller._fetchEpisodeContext = async () => null;
  controller._resolveManifest = async () => ({ manifestId: AO_MANIFEST_ID, debugMode: false });
  controller._ws = { send: (msg) => sent.push(JSON.parse(msg)) };
  return { controller, updates, sent };
}

describe('ao-controller live tasks', () => {
  [false, true].forEach((metadataOnly) => {
    it(`replaces the latest snapshot with consecutive reused IDs and subjects${metadataOnly ? ' from metadata' : ' from live events'}`, () => {
      const { controller, updates } = makeController();
      const old = ['1', '2'].map((id) => ({
        id, subject: 'Review the page', status: 'pending', description: `Old ${id}`,
      }));
      const fresh = old.map((task) => ({ ...task, description: `New ${task.id}` }));
      const receive = (type, turnId, data) => controller._handleServerEvent({
        type, turn_id: turnId, data,
      });
      const snapshots = [old, fresh.slice(0, 1), fresh];
      snapshots.forEach((tasks, index) => {
        const turnId = index ? 't2' : 't1';
        const toolCallId = `create-${index}`;
        receive('tool_call_start', turnId, {
          tool_call_id: toolCallId, tool_name: 'task_create', arguments: { subject: old[0].subject },
        });
        if (!metadataOnly) receive('task_list_update', turnId, { items: tasks });
        receive('tool_call_end', turnId, {
          tool_call_id: toolCallId,
          success: true,
          ...(metadataOnly && { metadata: { type: 'task_list_update', items: tasks } }),
        });
        expect(updates.at(-1).tasks).to.deep.equal(tasks);
      });
      const completed = fresh.map((task) => ({ ...task, status: 'completed' }));
      receive('tool_call_start', 't3', {
        tool_call_id: 'update-latest', tool_name: 'task_update', arguments: { task_id: '2' },
      });
      receive('tool_call_end', 't3', {
        tool_call_id: 'update-latest',
        success: true,
        metadata: { type: 'task_list_update', items: completed },
      });
      expect(updates.at(-1).tasks).to.deep.equal(completed);
    });
  });

  it('handles standalone task_list_update frames without tool-call metadata', () => {
    const { controller, updates } = makeController();
    const task = { id: '1', subject: 'Inspect the page', status: 'pending' };
    const receive = (items) => controller._handleServerEvent({
      type: 'task_list_update', turn_id: 't1', data: { items },
    });

    receive([task]);
    expect(updates.at(-1).tasks).to.deep.equal([task]);
    receive([{ ...task, status: 'in_progress', active_form: 'Inspecting the page' }]);
    expect(updates.at(-1).tasks[0].status).to.equal('in_progress');
    receive([{ ...task, status: 'completed', result: 'Page inspected' }]);
    expect(updates.at(-1).tasks[0].result).to.equal('Page inspected');
    expect(controller._messages).to.deep.equal([]);
    receive([]);
    expect(updates.at(-1).tasks).to.deep.equal([]);
  });

  it('ignores malformed and interrupted live task updates', () => {
    const { controller, updates } = makeController();
    const tasks = [{ id: '1', subject: 'Inspect the page', status: 'pending' }];
    controller._handleServerEvent({ type: 'task_list_update', data: { items: tasks } });
    controller._handleServerEvent({ type: 'task_list_update', data: { items: null } });
    controller._handleServerEvent({ type: 'task_list_update' });
    controller._interrupting = true;
    controller._handleServerEvent({ type: 'task_list_update', data: { items: [] } });
    expect(updates).to.have.length(1);
    expect(updates[0].tasks).to.deep.equal(tasks);
  });
});

describe('ao-controller sendMessage', () => {
  it('publishes authoritative task snapshots, retains them across unrelated tools, and clears on a new episode', () => {
    const { controller, updates } = makeController();
    const tasks = [{ id: '1', subject: 'Update the page', status: 'pending' }];
    const finish = (metadata) => controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tc1', success: true, metadata },
    });

    finish({ type: 'task_list_update', items: tasks });
    expect(updates.at(-1).tasks).to.deep.equal(tasks);
    finish({ type: 'task_list_update', items: null });
    finish({ type: 'another_tool', items: [] });
    expect(updates.at(-1).tasks).to.deep.equal(tasks);

    const completed = [{ ...tasks[0], status: 'completed', result: 'Page updated' }];
    finish({ type: 'task_list_update', items: completed });
    expect(updates.at(-1).tasks).to.deep.equal(completed);
    finish({ type: 'task_list_update', items: [] });
    expect(updates.at(-1).tasks).to.deep.equal([]);

    finish({ type: 'task_list_update', items: tasks });
    controller._ws.close = () => {};
    controller.startNewEpisode();
    expect(updates.at(-1).tasks).to.equal(undefined);
  });

  it('sends USER_INPUT without waiting on any ready signal', async () => {
    const { controller, updates, sent } = makeController();

    await controller.sendMessage('hello AO');

    const { clientMessageId } = controller._messages[0];
    expect(clientMessageId).to.be.a('string').with.length.above(0);
    expect(controller._messages).to.deep.equal([{ role: 'user', content: 'hello AO', clientMessageId }]);
    expect(updates[0].thinking).to.equal(true);
    expect(sent).to.deep.equal([
      {
        type: 'USER_INPUT',
        text: 'hello AO',
        manifestId: AO_MANIFEST_ID,
        debugMode: false,
        clientMessageId,
        catalogUrl: AO_COMPONENT_CATALOG_URL,
        client_context: { application: APPLICATION },
      },
    ]);
  });

  it('advertises the component catalog only on a new session\'s first USER_INPUT', async () => {
    const { controller, sent } = makeController();
    controller._episodeId = 'existing-episode';

    await controller.sendMessage('hello again');

    expect(sent[0].type).to.equal('USER_INPUT');
    expect(sent[0]).to.not.have.property('catalogUrl');
  });

  it('never sends AUTH itself — that is _ensureSocket\'s job, once per connection, not per message', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('first');
    await controller.sendMessage('second');

    expect(sent.filter((f) => f.type === 'AUTH')).to.have.length(0);
  });

  it('is a no-op while a turn is already in flight', async () => {
    const { controller, sent } = makeController();
    controller._thinking = true;

    await controller.sendMessage('hello again');

    expect(sent).to.have.length(0);
  });

  it('is still a no-op while a question is pending — that flow stays blocking', async () => {
    const { controller, sent } = makeController();
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };

    await controller.sendMessage('hello again');

    expect(sent).to.have.length(0);
  });

  it('is allowed while only a plan approval is pending — that flow is non-blocking', async () => {
    const { controller, sent } = makeController();
    controller._thinking = true;
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };
    controller._episodeId = 'e1';

    await controller.sendMessage('looks good, go ahead');

    expect(sent).to.deep.equal([
      {
        type: 'USER_INPUT',
        text: 'looks good, go ahead',
        manifestId: AO_MANIFEST_ID,
        debugMode: false,
        clientMessageId: sent[0].clientMessageId,
        client_context: { application: APPLICATION },
      },
    ]);
    expect(sent[0].clientMessageId).to.be.a('string').with.length.above(0);
  });

  it('carries selected context items as focused_resources, not the shown message', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('what does this do?', [
      { type: 'block', blockName: 'hero', id: 'a' },
      { type: 'text', innerHTML: '<p>hello <b>world</b></p>', id: 'b' },
    ]);

    expect(controller._messages).to.deep.equal([{
      role: 'user',
      content: 'what does this do?',
      clientMessageId: controller._messages[0].clientMessageId,
      selectionContext: [
        { type: 'block', blockName: 'hero' },
        { type: 'text', innerHTML: '<p>hello <b>world</b></p>' },
      ],
    }]);
    expect(sent[0].text).to.equal('what does this do?');
    expect(sent[0].client_context.focused_resources).to.deep.equal([
      { type: 'block', id: 'a', name: 'hero' },
      { type: 'text-selection', name: 'hello world' },
    ]);
  });

  it('carries the current document as a focused resource, with org/site spelled out rather than embedded in id', async () => {
    const { controller, sent } = makeController();
    controller.setContext({ org: 'adobe', site: 'da-live', path: '/docs/foo' });

    await controller.sendMessage('what does this do?');

    expect(sent[0].text).to.equal('what does this do?');
    expect(sent[0].client_context).to.deep.equal({
      application: APPLICATION,
      focused_resources: [{
        type: 'document',
        id: 'adobe/da-live/docs/foo',
        name: '/docs/foo',
        description: 'Organization: adobe, Site: da-live',
      }],
    });
  });

  it('normalizes the id separator when path has no leading slash', async () => {
    const { controller, sent } = makeController();
    controller.setContext({ org: 'adobe', site: 'da-live', path: 'docs/foo' });

    await controller.sendMessage('what does this do?');

    expect(sent[0].client_context.focused_resources[0].id).to.equal('adobe/da-live/docs/foo');
  });

  it('still sends the da.live application, but no focused_resources, when no context has been set and nothing is selected', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('hello AO');

    expect(sent[0].text).to.equal('hello AO');
    expect(sent[0].client_context).to.deep.equal({ application: APPLICATION });
  });

  it('is a no-op for an empty message', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('');

    expect(sent).to.have.length(0);
  });

  it('surfaces a socket failure as an assistant error and clears thinking', async () => {
    const { controller, updates } = makeController();
    controller._ensureSocket = async () => { throw new Error('AO WebSocket error'); };

    await controller.sendMessage('hello AO');

    expect(controller._messages.at(-1)).to.deep.equal({
      role: 'assistant', content: 'Error: AO WebSocket error',
    });
    expect(updates.at(-1).thinking).to.equal(false);
  });

  describe('with attachments', () => {
    // Real uploadAttachment()/aoContext() run against a stubbed fetch — only the
    // network boundary is faked, so the actual upload sequencing and
    // failed-uploads text building both get genuinely exercised.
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

    beforeEach(() => setMockIms());
    afterEach(() => resetMockIms());

    it('uploads an attachment before sending, replacing it with an artifactId', async () => {
      const { calls, restore } = installUploadFetch([
        {
          match: (url, opts) => url === `${AO_HTTP_BASE}/api/v1/files/upload` && opts.method === 'POST',
          body: { file_id: 'file-1', upload_url: 'https://blob.example/upload-1' },
        },
        {
          match: (url, opts) => url === 'https://blob.example/upload-1' && opts.method === 'PUT',
        },
        {
          match: (url, opts) => url === `${AO_HTTP_BASE}/api/v1/files/file-1/finalize` && opts.method === 'POST',
          body: { artifact_id: 'artifact-1' },
        },
      ]);
      const { controller, sent } = makeController();

      try {
        await controller.sendMessage('here is the design', [], [
          { id: 'a1', fileName: 'design.png', mediaType: 'image/png', dataBase64: btoa('image-bytes') },
        ]);
      } finally {
        restore();
      }

      expect(sent[0].text).to.equal('here is the design');
      expect(sent[0].attachments).to.deep.equal(['artifact-1']);
      expect(calls[0].opts.headers.authorization).to.equal('Bearer test-token');
      expect(JSON.parse(calls[0].opts.body)).to.deep.equal({
        filename: 'design.png', content_type: 'image/png', scope: 'user',
      });
    });

    it('prepends failed-upload text and omits the attachment when the upload fails — e.g. a .fig file', async () => {
      const { restore } = installUploadFetch([
        {
          match: (url, opts) => url === `${AO_HTTP_BASE}/api/v1/files/upload` && opts.method === 'POST',
          body: { file_id: 'file-2', upload_url: 'https://blob.example/upload-2' },
        },
        {
          match: (url, opts) => url === 'https://blob.example/upload-2' && opts.method === 'PUT',
          status: 500,
        },
      ]);
      const { controller, sent } = makeController();

      try {
        await controller.sendMessage('here is the mockup', [], [
          { id: 'f1', fileName: 'homepage.fig', mediaType: 'application/octet-stream', dataBase64: btoa('fig-bytes') },
        ]);
      } finally {
        restore();
      }

      expect(sent[0].text).to.equal('[Attachments]\n- Attached file: homepage.fig — upload failed\nhere is the mockup');
      expect(sent[0]).to.not.have.property('attachments');
    });
  });

  // Tier coverage lives in manifest.test.js; bypasses makeController()'s default stub.
  describe('_resolveManifest', () => {
    let origFetch;

    afterEach(() => {
      if (origFetch) window.fetch = origFetch;
      origFetch = null;
    });

    it('the ?nx-chat-ao-manifest=<name> query override wins without any network', async () => {
      const { controller } = makeController();
      delete controller._resolveManifest;
      origFetch = window.fetch;
      window.fetch = async () => { throw new Error('should not have been called'); };

      const result = await controller._resolveManifest('?nx-chat-ao-manifest=dev-manifest');

      expect(result).to.deep.equal({ manifestId: 'dev-manifest', debugMode: true });
    });

    it('falls back to the fixed default when nothing else resolves', async () => {
      const { controller } = makeController();
      delete controller._resolveManifest;
      origFetch = window.fetch;
      window.fetch = async () => new Response(JSON.stringify({ manifest_id: null }), {
        status: 200,
      });

      const result = await controller._resolveManifest('');

      expect(result).to.deep.equal({ manifestId: AO_MANIFEST_ID, debugMode: false });
    });
  });

  it('sends manifestId and debugMode together when _resolveManifest finds an override', async () => {
    const { controller, sent } = makeController();
    controller._resolveManifest = async () => ({ manifestId: 'staging-manifest', debugMode: true });

    await controller.sendMessage('hello AO');

    expect(sent[0].manifestId).to.equal('staging-manifest');
    expect(sent[0].debugMode).to.equal(true);
  });

  it('sends the fixed default manifestId with debugMode false on the default resolution path', async () => {
    const { controller, sent } = makeController();

    await controller.sendMessage('hello AO');

    expect(sent[0].manifestId).to.equal(AO_MANIFEST_ID);
    expect(sent[0].debugMode).to.equal(false);
  });
});

describe('ao-controller cross-client user messages', () => {
  it('appends a message sent from another client attached to the same episode', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({
      type: 'user_message',
      data: { text: 'update the headline', client_message_id: 'from-coworker-ui' },
    });

    expect(controller._messages).to.deep.equal([{ role: 'user', content: 'update the headline' }]);
    expect(updates).to.have.length(1);
  });

  it('skips its own echo — a user_message whose clientMessageId matches one already rendered locally', async () => {
    const { controller, updates } = makeController();
    await controller.sendMessage('hello AO');
    const { clientMessageId } = controller._messages[0];
    const updateCountAfterSend = updates.length;

    controller._handleServerEvent({
      type: 'user_message',
      data: { text: 'hello AO', client_message_id: clientMessageId },
    });

    expect(controller._messages).to.have.length(1); // not duplicated
    expect(updates).to.have.length(updateCountAfterSend); // no extra update for the no-op
  });

  it('still appends when client_message_id is missing, rather than risking a false-positive dedup match', () => {
    const { controller } = makeController();

    controller._handleServerEvent({
      type: 'user_message',
      data: { text: 'no id on this one' },
    });

    expect(controller._messages).to.deep.equal([{ role: 'user', content: 'no id on this one' }]);
  });
});

describe('ao-controller streamed text', () => {
  it('accumulates TEXT_DELTA into streamingText', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({ type: 'text_delta', data: { content: 'Hel' } });
    controller._handleServerEvent({ type: 'text_delta', data: { content: 'lo' } });

    expect(updates.at(-1).streamingText).to.equal('Hello');
  });

  it('finalizes TEXT_DONE into a message and clears streamingText', () => {
    const { controller, updates } = makeController();
    controller._streaming = 'Hello';

    controller._handleServerEvent({ type: 'text_done', data: { content: 'Hello there' } });

    expect(controller._messages).to.deep.equal([{ role: 'assistant', content: 'Hello there' }]);
    expect(updates.at(-1).streamingText).to.equal(undefined);
  });
});

describe('ao-controller turn lifecycle', () => {
  it('clears thinking on TURN_COMPLETED', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;

    controller._handleServerEvent({ type: 'turn_completed' });

    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('clears a pending plan approval when the suspended turn is aborted server-side (e.g. via INTERRUPT)', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };

    controller._handleServerEvent({ type: 'turn_aborted' });

    expect(controller._pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).pendingPlanApproval).to.equal(undefined);
  });

  it('surfaces a session-level error as an assistant message', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;

    controller._handleServerEvent({ type: 'error', data: { message: 'model unavailable' } });

    expect(controller._messages).to.deep.equal([
      { role: 'assistant', content: 'Error: model unavailable' },
    ]);
    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('swallows a session-level error silently when not thinking — e.g. a background warmSession ATTACH failing', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({ type: 'error', data: { message: 'not active' } });

    expect(controller._messages).to.deep.equal([]);
    expect(updates).to.have.length(0);
  });

  it('swallows a session-level error while a turn is merely suspended on a pending question — AO legitimately reports the episode as idle while waiting on the user', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };

    controller._handleServerEvent({
      type: 'error',
      data: { message: 'Cannot ATTACH to episode 1: not active (state=idle); send a message to start a turn.' },
    });

    expect(controller._messages).to.deep.equal([]);
    expect(controller._pendingQuestion).to.not.equal(undefined);
    expect(updates).to.have.length(0);
  });
});

describe('ao-controller ui artifacts', () => {
  it('appends a uiArtifact message on UI_ARTIFACT_CREATED', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({
      type: 'ui_artifact_created',
      data: {
        artifact: {
          id: 'artifact-1',
          a2ui_surface: { components: [{ type: 'Markdown', props: { content: 'hi' } }] },
          text_fallback: 'hi',
          display_hints: { title: 'Summary' },
        },
      },
    });

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      uiArtifact: {
        id: 'artifact-1',
        components: [{ type: 'Markdown', props: { content: 'hi' } }],
        textFallback: 'hi',
        title: 'Summary',
      },
    }]);
    expect(updates).to.have.length(1);
  });

  it('is a no-op when the event carries no artifact', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({ type: 'ui_artifact_created', data: {} });

    expect(controller._messages).to.deep.equal([]);
    expect(updates).to.have.length(0);
  });
});

describe('ao-controller tool-call activity', () => {
  it('appends a detected toolCall message on tool_call_detected, with no arguments yet', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({
      type: 'tool_call_detected',
      data: { tool_call_id: 'tc1', tool_name: 'search_content' },
    });

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      toolCall: { toolCallId: 'tc1', toolName: 'search_content', status: 'detected' },
    }]);
    expect(updates).to.have.length(1);
  });

  it('upgrades a detected toolCall to running on tool_call_start, patching in place rather than appending', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_detected',
      data: { tool_call_id: 'tc1', tool_name: 'search_content' },
    });

    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: { query: 'hero' } },
    });

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      toolCall: {
        toolCallId: 'tc1', toolName: 'search_content', status: 'running', arguments: { query: 'hero' },
      },
    }]);
    expect(updates).to.have.length(2);
  });

  it('appends a running toolCall message on tool_call_start', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: { query: 'hero' } },
    });

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      toolCall: {
        toolCallId: 'tc1', toolName: 'search_content', status: 'running', arguments: { query: 'hero' },
      },
    }]);
    expect(updates).to.have.length(1);
  });

  it('patches the same toolCall entry in place on tool_call_end, rather than appending a second row', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: { query: 'hero' } },
    });

    controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tc1', result: { matches: 3 }, success: true, duration_s: 1.2 },
    });

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      toolCall: {
        toolCallId: 'tc1',
        toolName: 'search_content',
        status: 'success',
        arguments: { query: 'hero' },
        result: { matches: 3 },
        durationS: 1.2,
      },
    }]);
    expect(updates).to.have.length(2);
  });

  it('marks the toolCall as failed when tool_call_end reports success: false', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: {} },
    });

    controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tc1', result: null, success: false },
    });

    expect(controller._messages[0].toolCall.status).to.equal('error');
  });

  it('leaves other messages untouched when patching a toolCall by id', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: {} },
    });
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc2', tool_name: 'read_file', arguments: {} },
    });

    controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tc1', result: 'done', success: true },
    });

    expect(controller._messages[1].toolCall).to.deep.equal({
      toolCallId: 'tc2', toolName: 'read_file', status: 'running', arguments: {},
    });
  });

  it('surfaces metadata.skill_title as a friendly title on tool_call_start, e.g. for a skill tool call', () => {
    const { controller } = makeController();

    controller._handleServerEvent({
      type: 'tool_call_start',
      data: {
        tool_call_id: 'tc1',
        tool_name: 'skill',
        arguments: { skill_name: 'aem-sites-da-page-update' },
        metadata: { skill_name: 'aem-sites-da-page-update', skill_title: 'AEM Sites DA Page Update' },
      },
    });

    expect(controller._messages[0].toolCall.title).to.equal('AEM Sites DA Page Update');
  });

  it('carries the title through to tool_call_end without needing it repeated', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: {
        tool_call_id: 'tc1',
        tool_name: 'skill',
        arguments: {},
        metadata: { skill_title: 'AEM Sites DA Page Update' },
      },
    });

    controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tc1', result: 'a long skill body...', success: true, duration_s: 0.03 },
    });

    expect(controller._messages[0].toolCall.title).to.equal('AEM Sites DA Page Update');
  });

  it('picks up the title from tool_call_end when tool_call_start had none', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'skill', arguments: {} },
    });

    controller._handleServerEvent({
      type: 'tool_call_end',
      data: {
        tool_call_id: 'tc1', result: 'done', success: true, metadata: { skill_title: 'Late Title' },
      },
    });

    expect(controller._messages[0].toolCall.title).to.equal('Late Title');
  });

  it('omits title entirely for tool calls with no skill metadata', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tc1', tool_name: 'search_content', arguments: {} },
    });

    expect(controller._messages[0].toolCall).to.not.have.property('title');
  });
});

describe('ao-controller hydrateToolCall', () => {
  function makeControllerWithSummary(toolCall) {
    const { controller, updates } = makeController();
    controller._messages = [{ role: 'assistant', toolCall }];
    return { controller, updates };
  }

  it('nests the real tool call inside the same summary row, keeping its position and identity', async () => {
    const { controller, updates } = makeControllerWithSummary({
      toolCallId: 't1:summary', status: 'summary', summaryText: 'Used 1 tool', turnId: 't1',
    });
    let requestedTurnId;
    controller._fetchTurnEvents = async (turnId) => {
      requestedTurnId = turnId;
      return [
        { type: 'assistant_message', tool_calls: [{ id: 'real-tc1', name: 'skill', arguments: '{}' }] },
        {
          type: 'tool_result',
          tool_call_id: 'real-tc1',
          result: 'full body',
          status: 'success',
          duration_s: 0.05,
          metadata: { skill_title: 'AEM Sites DA Page Update' },
        },
      ];
    };

    await controller.hydrateToolCall('t1:summary');

    expect(requestedTurnId).to.equal('t1');
    expect(controller._messages).to.have.length(1);
    expect(controller._messages[0].toolCall).to.deep.equal({
      toolCallId: 't1:summary', // kept stable so the <details> element identity/open-state survives
      status: 'summary',
      summaryText: 'Used 1 tool', // unchanged — swapping this out mid-expand read as broken
      turnId: 't1',
      calls: [{
        toolCallId: 'real-tc1',
        toolName: 'skill',
        arguments: {},
        result: 'full body',
        status: 'success',
        durationS: 0.05,
        title: 'AEM Sites DA Page Update',
      }],
    });
    expect(updates).to.have.length(2); // loadingCalls: true, then the hydrated result
  });

  it('marks loadingCalls true synchronously, and clears it once the fetch resolves', async () => {
    const { controller, updates } = makeControllerWithSummary({
      toolCallId: 't1:summary', status: 'summary', summaryText: 'Used 1 tool', turnId: 't1',
    });
    let resolveFetch;
    controller._fetchTurnEvents = () => new Promise((resolve) => { resolveFetch = resolve; });

    const pending = controller.hydrateToolCall('t1:summary');
    expect(controller._messages[0].toolCall.loadingCalls).to.equal(true);
    expect(updates).to.have.length(1);

    resolveFetch([
      { type: 'assistant_message', tool_calls: [{ id: 'tc1', name: 'skill', arguments: '{}' }] },
      { type: 'tool_result', tool_call_id: 'tc1', result: 'r', status: 'success' },
    ]);
    await pending;

    expect(controller._messages[0].toolCall).to.not.have.property('loadingCalls');
    expect(updates).to.have.length(2);
  });

  it('leaves summaryText untouched once multiple calls are hydrated', async () => {
    const { controller } = makeControllerWithSummary({
      toolCallId: 't1:summary', status: 'summary', summaryText: 'Used 2 tools', turnId: 't1',
    });
    controller._fetchTurnEvents = async () => [
      {
        type: 'assistant_message',
        tool_calls: [{ id: 'tc1', name: 'read_file', arguments: '{}' }, { id: 'tc2', name: 'skill', arguments: '{}' }],
      },
      { type: 'tool_result', tool_call_id: 'tc1', result: 'a-result', status: 'success' },
      { type: 'tool_result', tool_call_id: 'tc2', result: 'b-result', status: 'success' },
    ];

    await controller.hydrateToolCall('t1:summary');

    expect(controller._messages[0].toolCall.summaryText).to.equal('Used 2 tools');
    expect(controller._messages[0].toolCall.calls.map((c) => c.toolCallId)).to.deep.equal(['tc1', 'tc2']);
  });

  it('leaves sibling messages untouched when hydrating one summary row', async () => {
    const { controller } = makeController();
    controller._messages = [
      { role: 'assistant', content: 'before' },
      {
        role: 'assistant',
        toolCall: { toolCallId: 't1:summary', status: 'summary', summaryText: 'Used 1 tool', turnId: 't1' },
      },
      { role: 'assistant', content: 'after' },
    ];
    controller._fetchTurnEvents = async () => [
      { type: 'assistant_message', tool_calls: [{ id: 'tc1', name: 'skill', arguments: '{}' }] },
      { type: 'tool_result', tool_call_id: 'tc1', result: 'a-result', status: 'success' },
    ];

    await controller.hydrateToolCall('t1:summary');

    expect(controller._messages).to.have.length(3);
    expect(controller._messages[0].content).to.equal('before');
    expect(controller._messages[2].content).to.equal('after');
    expect(controller._messages[1].toolCall.calls).to.have.length(1);
  });

  it('is a no-op for a toolCallId that is not pending hydration (already hydrated or unknown)', async () => {
    const { controller, updates } = makeControllerWithSummary({
      toolCallId: 't1:summary', toolName: 'skill', status: 'success', result: 'already hydrated',
    });
    let called = false;
    controller._fetchTurnEvents = async () => {
      called = true;
      return [];
    };

    await controller.hydrateToolCall('t1:summary');
    await controller.hydrateToolCall('does-not-exist');

    expect(called).to.equal(false);
    expect(updates).to.have.length(0);
    expect(controller._messages[0].toolCall.result).to.equal('already hydrated');
  });

  it('still clears loadingCalls (leaving `calls` unset) when the turn\'s events yield no tool calls', async () => {
    const { controller, updates } = makeControllerWithSummary({
      toolCallId: 't1:summary', status: 'summary', summaryText: 'Used 1 tool', turnId: 't1',
    });
    controller._fetchTurnEvents = async () => [];

    await controller.hydrateToolCall('t1:summary');

    expect(controller._messages[0].toolCall.status).to.equal('summary');
    expect(controller._messages[0].toolCall).to.not.have.property('calls');
    expect(controller._messages[0].toolCall).to.not.have.property('loadingCalls');
    expect(updates).to.have.length(2); // loadingCalls: true, then cleared
  });
});

describe('ao-controller episodes', () => {
  it('loadEpisodes hydrates the latest episode and its messages', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [
      { id: '2', title: 'Latest' }, { id: '1', title: 'Older' },
    ];
    controller._fetchEpisodeMessages = async (id) => [{ role: 'user', content: `hi from ${id}` }];

    await controller.loadEpisodes();

    expect(controller._episodeId).to.equal('2');
    expect(controller._messages).to.deep.equal([{ role: 'user', content: 'hi from 2' }]);
    expect(updates.at(-1).episodes).to.deep.equal([
      { id: '2', title: 'Latest' }, { id: '1', title: 'Older' },
    ]);
    expect(updates.at(-1).episodeId).to.equal('2');
  });

  it('loadEpisodes hydrates a pending question left over from a suspended turn', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Latest' }];
    controller._fetchEpisodeMessages = async () => [];
    controller._fetchEpisodeContext = async () => ({
      type: 'question', turnId: 't1', context: 'Please confirm.', questions: [{ id: '1' }],
    });

    await controller.loadEpisodes();

    expect(controller._pendingQuestion).to.deep.equal({
      type: 'question', turnId: 't1', context: 'Please confirm.', questions: [{ id: '1' }],
    });
    expect(controller._pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).pendingQuestion).to.deep.equal(controller._pendingQuestion);
    expect(updates.at(-1).thinking).to.equal(true);
  });

  it('loadEpisodes hydrates a pending plan approval left over from a suspended turn', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Latest' }];
    controller._fetchEpisodeMessages = async () => [];
    controller._fetchEpisodeContext = async () => ({
      type: 'plan', turnId: 't1', planContent: '# Plan', planFilePath: '.ao/plans/x.md',
    });

    await controller.loadEpisodes();

    expect(controller._pendingPlanApproval).to.deep.equal({
      type: 'plan', turnId: 't1', planContent: '# Plan', planFilePath: '.ao/plans/x.md',
    });
    expect(controller._pendingQuestion).to.equal(undefined);
    expect(updates.at(-1).pendingPlanApproval).to.deep.equal(controller._pendingPlanApproval);
    expect(updates.at(-1).thinking).to.equal(true);
  });

  it('loadEpisodes hydrates a pending permission request left over from a suspended turn, with a fresh empty decisions map', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Latest' }];
    controller._fetchEpisodeMessages = async () => [];
    controller._fetchEpisodeContext = async () => ({
      type: 'permission',
      turnId: 't1',
      calls: [{ toolCallId: 'tc1', toolName: 'da__da_copy_content', arguments: {} }],
    });

    await controller.loadEpisodes();

    expect(controller._pendingPermission).to.deep.equal({
      turnId: 't1',
      calls: [{ toolCallId: 'tc1', toolName: 'da__da_copy_content', arguments: {} }],
      decisions: {},
    });
    expect(controller._pendingQuestion).to.equal(undefined);
    expect(controller._pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).pendingPermission).to.deep.equal(controller._pendingPermission);
    expect(updates.at(-1).thinking).to.equal(true);
  });

  it('loadEpisodes is a no-op hydration when there are no prior episodes', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [];

    await controller.loadEpisodes();

    expect(controller._episodeId).to.equal(undefined);
    expect(updates.at(-1).episodes).to.deep.equal([]);
  });

  it('loadEpisodes leaves an episode more than 24h stale unloaded and surfaces it as staleEpisode', async () => {
    const { controller, updates } = makeController();
    const staleUpdatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Old chat', updated_at: staleUpdatedAt }];
    const fetchMessages = () => { throw new Error('should not fetch messages for a stale episode'); };
    controller._fetchEpisodeMessages = fetchMessages;

    await controller.loadEpisodes();

    expect(controller._episodeId).to.equal(undefined);
    expect(controller._staleEpisode).to.deep.equal({ id: '2', title: 'Old chat', updated_at: staleUpdatedAt });
    expect(updates.at(-1).staleEpisode).to.deep.equal(controller._staleEpisode);
  });

  it('loadEpisodes still auto-loads an episode updated less than 24h ago', async () => {
    const { controller, updates } = makeController();
    const freshUpdatedAt = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Recent chat', updated_at: freshUpdatedAt }];
    controller._fetchEpisodeMessages = async () => [];

    await controller.loadEpisodes();

    expect(controller._episodeId).to.equal('2');
    expect(controller._staleEpisode).to.equal(undefined);
    expect(updates.at(-1).staleEpisode).to.equal(undefined);
  });

  it('switchEpisode resumes a staleEpisode left over from loadEpisodes and clears it', async () => {
    const { controller } = makeController();
    controller._ws = { close: () => { controller._ws = null; } };
    const staleUpdatedAt = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    controller._fetchEpisodes = async () => [{ id: '2', title: 'Old chat', updated_at: staleUpdatedAt }];
    controller._fetchEpisodeMessages = async (id) => [{ role: 'assistant', content: `from ${id}` }];
    await controller.loadEpisodes();
    expect(controller._staleEpisode).to.not.equal(undefined);

    await controller.switchEpisode('2');

    expect(controller._episodeId).to.equal('2');
    expect(controller._staleEpisode).to.equal(undefined);
    expect(controller._messages).to.deep.equal([{ role: 'assistant', content: 'from 2' }]);
  });

  it('switchEpisode hydrates the picked episode and resets the socket', async () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._ws = { close: () => { controller._ws = null; } };
    controller._fetchEpisodeMessages = async (id) => [{ role: 'assistant', content: `from ${id}` }];

    await controller.switchEpisode('2');

    expect(controller._episodeId).to.equal('2');
    expect(controller._ws).to.equal(null);
    expect(updates.at(-1).messages).to.deep.equal([{ role: 'assistant', content: 'from 2' }]);
  });

  it('_loadEpisode also attaches for live listening, not just once the user starts typing', async () => {
    const { controller } = makeController();
    const warmed = [];
    controller.warmSession = async () => { warmed.push(controller._episodeId); };
    controller._fetchEpisodeMessages = async () => [];

    await controller._loadEpisode('1');

    expect(warmed).to.deep.equal(['1']);
  });

  it('switchEpisode is a no-op for the already-active episode or mid-turn', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    let called = false;
    controller._fetchEpisodeMessages = async () => {
      called = true;
      return [];
    };

    await controller.switchEpisode('1');
    expect(called).to.equal(false);

    controller._thinking = true;
    await controller.switchEpisode('2');
    expect(called).to.equal(false);
  });

  it('switchEpisode is allowed while a question is pending — it is suspended, not actively streaming', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    controller._ws = { close: () => { controller._ws = null; } };
    controller._fetchEpisodeMessages = async (id) => [{ role: 'assistant', content: `from ${id}` }];

    await controller.switchEpisode('2');

    expect(controller._episodeId).to.equal('2');
    expect(controller._pendingQuestion).to.equal(undefined);
  });

  it('switchEpisode is allowed while a plan approval is pending — it is suspended, not actively streaming', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };
    controller._ws = { close: () => { controller._ws = null; } };
    controller._fetchEpisodeMessages = async (id) => [{ role: 'assistant', content: `from ${id}` }];

    await controller.switchEpisode('2');

    expect(controller._episodeId).to.equal('2');
    expect(controller._pendingPlanApproval).to.equal(undefined);
  });

  it('startNewEpisode clears the active episode so the next send starts fresh', () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._messages = [{ role: 'user', content: 'hi' }];
    controller._ws = { close: () => {} };

    controller.startNewEpisode();

    expect(controller._episodeId).to.equal(undefined);
    expect(controller._ws).to.equal(null);
    expect(updates.at(-1).messages).to.deep.equal([]);
  });

  it('startNewEpisode is allowed while a question is pending, and clears it', () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    controller._ws = { close: () => {} };

    controller.startNewEpisode();

    expect(controller._episodeId).to.equal(undefined);
    expect(controller._pendingQuestion).to.equal(undefined);
    expect(updates.at(-1).pendingQuestion).to.equal(undefined);
    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('startNewEpisode is allowed while a plan approval is pending, and clears it', () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };
    controller._ws = { close: () => {} };

    controller.startNewEpisode();

    expect(controller._episodeId).to.equal(undefined);
    expect(controller._pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('startNewEpisode still refuses to abandon an actively streaming turn', () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    let closed = false;
    controller._ws = { close: () => { closed = true; } };

    controller.startNewEpisode();

    expect(closed).to.equal(false);
    expect(controller._episodeId).to.equal('1');
  });

  it('captures the episode id from SESSION_READY and refreshes the episode list on a new episode', async () => {
    const { controller, updates } = makeController();
    controller._fetchEpisodes = async () => [{ id: '3', title: 'Brand new' }];

    controller._handleServerEvent({ type: 'SESSION_READY', episode_id: '3' });

    expect(controller._episodeId).to.equal('3');
    await Promise.resolve();
    expect(updates.at(-1).episodes).to.deep.equal([{ id: '3', title: 'Brand new' }]);
  });

  it('does not wipe a known episode list when the refresh fetch itself fails (returns [])', async () => {
    const { controller, updates } = makeController();
    controller._episodes = [{ id: '1', title: 'Existing episode' }];
    controller._fetchEpisodes = async () => []; // e.g. a transient network/auth failure

    controller._handleServerEvent({ type: 'SESSION_READY', episode_id: '2' });
    await Promise.resolve();

    expect(controller._episodes).to.deep.equal([{ id: '1', title: 'Existing episode' }]);
    expect(updates).to.have.length(0);
  });

  it('swallows a rejected background episode-list refresh', async () => {
    const { controller } = makeController();
    controller._refreshEpisodeList = async () => { throw new Error('network down'); };

    controller._handleServerEvent({ type: 'SESSION_READY', episode_id: '2' });
    await new Promise((resolve) => { setTimeout(resolve); });

    expect(controller._episodeId).to.equal('2');
  });

  it('ignores a SESSION_READY that repeats the already-active episode id', () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._fetchEpisodes = async () => { throw new Error('should not refetch'); };

    controller._handleServerEvent({ type: 'SESSION_READY', episode_id: '1' });

    expect(controller._episodeId).to.equal('1');
    expect(updates).to.have.length(0);
  });

  it('patches the matching episode title on EPISODE_TITLE_UPDATED', () => {
    const { controller, updates } = makeController();
    controller._episodes = [{ id: '1', title: null }, { id: '2', title: 'Other episode' }];

    controller._handleServerEvent({
      type: 'episode_title_updated',
      data: { episode_id: '1', title: 'Generated title' },
    });

    expect(updates.at(-1).episodes).to.deep.equal([
      { id: '1', title: 'Generated title' },
      { id: '2', title: 'Other episode' },
    ]);
  });

  it('inserts a new entry at the front when the episode isn\'t in the list yet, rather than dropping the title', () => {
    const { controller, updates } = makeController();
    controller._episodes = [{ id: '1', title: 'Existing episode' }];

    controller._handleServerEvent({
      type: 'episode_title_updated',
      data: { episode_id: 'brand-new', title: 'Generated title' },
    });

    expect(updates.at(-1).episodes).to.deep.equal([
      { id: 'brand-new', title: 'Generated title' },
      { id: '1', title: 'Existing episode' },
    ]);
  });

  it('is a genuine no-op when the episode is unknown and there is no title to insert', () => {
    const { controller, updates } = makeController();
    controller._episodes = [{ id: '1', title: null }];

    controller._handleServerEvent({
      type: 'episode_title_updated',
      data: { episode_id: 'unknown-id', title: null },
    });

    expect(controller._episodes).to.deep.equal([{ id: '1', title: null }]);
    expect(updates).to.have.length(0);
  });
});

describe('ao-controller skills', () => {
  it('getSkills starts out empty when nothing is cached', () => {
    const { controller } = makeController();
    expect(controller.getSkills()).to.deep.equal([]);
  });

  it('loadSkills refreshes the list from the API', async () => {
    const { controller } = makeController();
    controller._loadCachedSkills = async () => null;
    controller._fetchSkills = async () => ['writeBlog', 'summarize'];

    await controller.loadSkills();

    expect(controller.getSkills()).to.deep.equal(['writeBlog', 'summarize']);
  });

  it('loadSkills leaves the current list in place on a failed fetch', async () => {
    const { controller } = makeController();
    controller._skills = ['writeBlog'];
    controller._loadCachedSkills = async () => null;
    controller._fetchSkills = async () => null;

    await controller.loadSkills();

    expect(controller.getSkills()).to.deep.equal(['writeBlog']);
  });

  it('loadSkills retains the tenant cache when the fresh request fails', async () => {
    const { controller } = makeController();
    controller._loadCachedSkills = async () => ['writeBlog'];
    controller._fetchSkills = async () => null;

    await controller.loadSkills();

    expect(controller.getSkills()).to.deep.equal(['writeBlog']);
  });
});

describe('ao-controller stop', () => {
  it('stop sends an INTERRUPT frame when the socket is open', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._ws.readyState = WebSocket.OPEN;
    const sent = [];
    controller._ws.send = (msg) => sent.push(JSON.parse(msg));

    controller.stop();

    expect(sent).to.deep.equal([{ type: 'INTERRUPT' }]);
    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('stop is a no-op send when there is no open socket, but still clears thinking', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._ws = null;

    controller.stop();

    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('clears a pending question left over from a suspended turn once the abort completes', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    controller._ws.readyState = WebSocket.OPEN;

    controller.stop();

    expect(controller._pendingQuestion).to.equal(undefined);
    expect(updates.at(-1).pendingQuestion).to.equal(undefined);
  });

  it('clears a pending plan approval left over from a suspended turn once the abort completes', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };
    controller._ws.readyState = WebSocket.OPEN;

    controller.stop();

    expect(controller._pendingPlanApproval).to.equal(undefined);
    expect(updates.at(-1).pendingPlanApproval).to.equal(undefined);
  });

  it('clears a pending permission request left over from a suspended turn once the abort completes', () => {
    const { controller, updates } = makeController();
    controller._thinking = true;
    controller._pendingPermission = { turnId: 't1', calls: [{ toolCallId: 'tc1' }], decisions: {} };
    controller._ws.readyState = WebSocket.OPEN;

    controller.stop();

    expect(controller._pendingPermission).to.equal(undefined);
    expect(updates.at(-1).pendingPermission).to.equal(undefined);
  });
});

describe('ao-controller user questions', () => {
  const sampleEvent = {
    type: 'user_question',
    turn_id: 't1',
    context_id: 'c1',
    data: {
      turn_id: 't1',
      tool_call_id: 'tooluse_1',
      context: 'This is an example of how I pause and ask for your approval.',
      questions: [{
        id: '1',
        header: 'Publish page',
        multi_select: false,
        options: [{ label: 'Approve' }, { label: 'Decline' }],
        question: "I'm about to publish the page. Should I proceed?",
        required: true,
      }],
    },
  };

  it('surfaces a USER_QUESTION event as pendingQuestion', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent(sampleEvent);

    expect(updates.at(-1).pendingQuestion).to.deep.equal({
      turnId: 't1',
      context: 'This is an example of how I pause and ask for your approval.',
      questions: sampleEvent.data.questions,
    });
  });

  it('answerQuestion sends QUESTION_RESPONSE directly over an already-open socket, and clears pendingQuestion', async () => {
    const { controller, updates, sent } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;

    await controller.answerQuestion([{ question_id: '1', selected_options: ['Approve'] }]);

    expect(sent).to.deep.equal([{
      type: 'QUESTION_RESPONSE',
      turn_id: 't1',
      answers: [{ question_id: '1', selected_options: ['Approve'] }],
      declined: false,
    }]);
    expect(updates.at(-1).pendingQuestion).to.equal(undefined);
  });

  it('declineQuestion sends QUESTION_RESPONSE with declined: true and no answers, over an open socket', async () => {
    const { controller, sent } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;

    await controller.declineQuestion();

    expect(sent).to.deep.equal([{
      type: 'QUESTION_RESPONSE', turn_id: 't1', answers: [], declined: true,
    }]);
  });

  it('answerQuestion replaces the question card with a questionResponse summary, optimistically', async () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;

    await controller.answerQuestion([{ question_id: '1', selected_options: ['Approve'] }]);

    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      questionResponse: {
        context: 'This is an example of how I pause and ask for your approval.',
        questions: sampleEvent.data.questions,
        answers: [{ question_id: '1', selected_options: ['Approve'] }],
        declined: false,
      },
    }]);
  });

  it('declineQuestion replaces the question card with a declined questionResponse summary', async () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;

    await controller.declineQuestion();

    expect(controller._messages[0].questionResponse.declined).to.equal(true);
    expect(controller._messages[0].questionResponse.answers).to.deep.equal([]);
  });

  it('never renders a generic tool-call card for ask_user_question — it gets its own summary instead', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'tool_call_detected',
      data: { tool_call_id: 'tooluse_1', tool_name: 'ask_user_question' },
    });
    controller._handleServerEvent({
      type: 'tool_call_start',
      data: { tool_call_id: 'tooluse_1', tool_name: 'ask_user_question', arguments: {} },
    });
    controller._handleServerEvent({
      type: 'tool_call_end',
      data: { tool_call_id: 'tooluse_1', result: 'User answers: ...', success: true },
    });

    expect(controller._messages).to.deep.equal([]);
  });

  it('a USER_QUESTION_RESPONSE event from another client replaces this client\'s own pending question card', () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);

    controller._handleServerEvent({
      type: 'user_question_response',
      turn_id: 't1',
      data: { turn_id: 't1', answers: [{ question_id: '1', selected_options: ['Decline'] }] },
    });

    expect(controller._pendingQuestion).to.equal(undefined);
    expect(controller._messages).to.deep.equal([{
      role: 'assistant',
      questionResponse: {
        context: sampleEvent.data.context,
        questions: sampleEvent.data.questions,
        answers: [{ question_id: '1', selected_options: ['Decline'] }],
        declined: false,
      },
    }]);
  });

  it('treats an empty answers list on USER_QUESTION_RESPONSE as declined, since the event carries no explicit flag', () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);

    controller._handleServerEvent({
      type: 'user_question_response',
      turn_id: 't1',
      data: { turn_id: 't1', answers: [] },
    });

    expect(controller._messages[0].questionResponse.declined).to.equal(true);
  });

  it('ignores a USER_QUESTION_RESPONSE once this client already answered its own pendingQuestion', async () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;
    await controller.answerQuestion([{ question_id: '1', selected_options: ['Approve'] }]);

    controller._handleServerEvent({
      type: 'user_question_response',
      turn_id: 't1',
      data: { turn_id: 't1', answers: [{ question_id: '1', selected_options: ['Approve'] }] },
    });

    // Still just the one optimistic summary — the echo didn't add a second.
    expect(controller._messages).to.have.length(1);
  });

  it('ignores a USER_QUESTION_RESPONSE for a different turn than the one currently pending', () => {
    const { controller } = makeController();
    controller._handleServerEvent(sampleEvent);

    controller._handleServerEvent({
      type: 'user_question_response',
      turn_id: 'some-other-turn',
      data: { turn_id: 'some-other-turn', answers: [] },
    });

    expect(controller._pendingQuestion).to.not.equal(undefined);
    expect(controller._messages).to.deep.equal([]);
  });

  it('answerQuestion is a no-op when there is no pending question', async () => {
    const { controller, sent } = makeController();

    await controller.answerQuestion([{ question_id: '1', selected_options: ['Approve'] }]);

    expect(sent).to.have.length(0);
  });

  it('answerQuestion resumes via RESUME when a question was hydrated with no live socket', async () => {
    // Mirrors switching to / reloading an episode left mid-question: the WS
    // is only opened lazily, so there's no live connection to send a plain
    // QUESTION_RESPONSE over — AO also rejects it as an invalid first op.
    const { controller, sent } = makeController();
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    controller._ws = null;
    controller._ensureSocket = async () => {
      controller._ws = { send: (msg) => sent.push(JSON.parse(msg)) };
    };

    await controller.answerQuestion([{ question_id: '1', selected_options: ['Approve'] }]);

    expect(sent).to.deep.equal([{
      type: 'RESUME',
      turn_id: 't1',
      data: {
        type: 'question-response',
        answers: [{ question_id: '1', selected_options: ['Approve'] }],
        declined: false,
      },
    }]);
  });

  it('declineQuestion resumes via RESUME when a question was hydrated with no live socket', async () => {
    const { controller, sent } = makeController();
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    controller._ws = null;
    controller._ensureSocket = async () => {
      controller._ws = { send: (msg) => sent.push(JSON.parse(msg)) };
    };

    await controller.declineQuestion();

    expect(sent).to.deep.equal([{
      type: 'RESUME',
      turn_id: 't1',
      data: { type: 'question-response', answers: [], declined: true },
    }]);
  });
});

describe('ao-controller plan approval', () => {
  const sampleEvent = {
    type: 'plan_approval_request',
    turn_id: 't1',
    context_id: 'c1',
    data: {
      turn_id: 't1',
      plan_file_path: '.ao/plans/x.md',
      plan_content: '# Plan\n\n## Todos\n\n- [ ] Do the thing\n',
    },
  };

  it('surfaces a PLAN_APPROVAL_REQUEST event as pendingPlanApproval', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent(sampleEvent);

    expect(updates.at(-1).pendingPlanApproval).to.deep.equal({
      turnId: 't1',
      planContent: sampleEvent.data.plan_content,
      planFilePath: '.ao/plans/x.md',
    });
  });

  it('respondToPlanApproval sends a RESUME frame with a plan-response part, and clears pendingPlanApproval', async () => {
    const { controller, updates, sent } = makeController();
    controller._handleServerEvent(sampleEvent);

    await controller.respondToPlanApproval('reject', 'needs more detail');

    expect(sent).to.deep.equal([{
      type: 'RESUME',
      turn_id: 't1',
      data: {
        type: 'plan-response', decision: 'reject', feedback: 'needs more detail', edited_plan_content: null,
      },
    }]);
    expect(updates.at(-1).pendingPlanApproval).to.equal(undefined);
  });

  it('respondToPlanApproval is a no-op when there is no pending plan approval', async () => {
    const { controller, sent } = makeController();

    await controller.respondToPlanApproval('approve');

    expect(sent).to.have.length(0);
  });

  it('respondToPlanApproval always uses RESUME, even with no live socket — unlike questions, it has no direct response frame to fall back to', async () => {
    const { controller, sent } = makeController();
    controller._pendingPlanApproval = { turnId: 't1', planContent: '# Plan', planFilePath: null };
    controller._ws = null;
    controller._ensureSocket = async () => {
      controller._ws = { send: (msg) => sent.push(JSON.parse(msg)) };
    };

    await controller.respondToPlanApproval('approve');

    expect(sent).to.deep.equal([{
      type: 'RESUME',
      turn_id: 't1',
      data: {
        type: 'plan-response', decision: 'approve', feedback: '', edited_plan_content: null,
      },
    }]);
  });

  it('clears a stale pendingPlanApproval once text streams again, even without an explicit decision — e.g. AO resolving it via conversational_resume', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent(sampleEvent);

    controller._handleServerEvent({ type: 'text_delta', data: { content: 'Sure' } });

    expect(updates.at(-1).pendingPlanApproval).to.equal(undefined);
  });
});

describe('ao-controller permission requests', () => {
  const sampleEvent = {
    type: 'permission_request',
    turn_id: 't1',
    context_id: 'c1',
    data: {
      turn_id: 't1',
      pending_calls: [{
        id: 'tooluse_1',
        name: 'da__da_copy_content',
        arguments: { sourcePath: '/coffee', destinationPath: '/drafts/coffee-2' },
        needs_permission: true,
      }],
    },
  };

  it('surfaces a PERMISSION_REQUEST event as pendingPermission', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent(sampleEvent);

    expect(updates.at(-1).pendingPermission).to.deep.equal({
      turnId: 't1',
      calls: [{
        toolCallId: 'tooluse_1',
        toolName: 'da__da_copy_content',
        arguments: { sourcePath: '/coffee', destinationPath: '/drafts/coffee-2' },
      }],
      decisions: {},
    });
  });

  it('respondToPermission sends PERMISSION_RESPONSE directly over an already-open socket, and clears pendingPermission', async () => {
    const { controller, updates, sent } = makeController();
    controller._handleServerEvent(sampleEvent);
    controller._ws.readyState = WebSocket.OPEN;

    await controller.respondToPermission('tooluse_1', true);

    expect(sent).to.deep.equal([{
      type: 'PERMISSION_RESPONSE',
      turn_id: 't1',
      decisions: { tooluse_1: { tool_call_id: 'tooluse_1', approved: true } },
    }]);
    expect(updates.at(-1).pendingPermission).to.equal(undefined);
  });

  it('resumes via RESUME when responding with no live socket — a bare PERMISSION_RESPONSE is rejected as an invalid first op', async () => {
    const { controller, sent } = makeController();
    controller._pendingPermission = {
      turnId: 't1',
      calls: [{ toolCallId: 'tooluse_1', toolName: 'da__da_copy_content', arguments: {} }],
      decisions: {},
    };
    controller._ws = null;
    controller._ensureSocket = async () => {
      controller._ws = { send: (msg) => sent.push(JSON.parse(msg)) };
    };

    await controller.respondToPermission('tooluse_1', false);

    expect(sent).to.deep.equal([{
      type: 'RESUME',
      turn_id: 't1',
      data: {
        type: 'permission-response',
        decisions: { tooluse_1: { tool_call_id: 'tooluse_1', approved: false } },
      },
    }]);
  });

  it('collects decisions locally and sends nothing until every pending call has one', async () => {
    const { controller, updates, sent } = makeController();
    controller._handleServerEvent({
      type: 'permission_request',
      turn_id: 't1',
      data: {
        turn_id: 't1',
        pending_calls: [
          { id: 'a', name: 'tool_a', arguments: {}, needs_permission: true },
          { id: 'b', name: 'tool_b', arguments: {}, needs_permission: true },
        ],
      },
    });
    controller._ws.readyState = WebSocket.OPEN;

    await controller.respondToPermission('a', true);

    expect(sent).to.have.length(0); // still waiting on 'b'
    expect(updates.at(-1).pendingPermission.decisions).to.deep.equal({ a: true });

    await controller.respondToPermission('b', false);

    expect(sent).to.deep.equal([{
      type: 'PERMISSION_RESPONSE',
      turn_id: 't1',
      decisions: {
        a: { tool_call_id: 'a', approved: true },
        b: { tool_call_id: 'b', approved: false },
      },
    }]);
    expect(updates.at(-1).pendingPermission).to.equal(undefined);
  });

  it('respondToPermission is a no-op when there is no pending permission request', async () => {
    const { controller, sent } = makeController();

    await controller.respondToPermission('tooluse_1', true);

    expect(sent).to.have.length(0);
  });

  it('a pending permission request does not block switching episodes — it is suspended, not actively streaming', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._handleServerEvent(sampleEvent);
    controller._ws = { close: () => { controller._ws = null; } };
    controller._fetchEpisodeMessages = async (id) => [{ role: 'assistant', content: `from ${id}` }];

    await controller.switchEpisode('2');

    expect(controller._episodeId).to.equal('2');
    expect(controller._pendingPermission).to.equal(undefined);
  });
});

describe('ao-controller warmSession', () => {
  it('warms the current episode once, then opens the socket and attaches', async () => {
    const { controller, sent } = makeController();
    controller._episodeId = '1';
    const warmed = [];
    let socketCalls = 0;
    controller._fetchWarmSession = (id) => { warmed.push(id); };
    controller._ensureSocket = async () => { socketCalls += 1; };

    await controller.warmSession();
    await controller.warmSession();

    expect(warmed).to.deep.equal(['1']);
    expect(socketCalls).to.equal(1);
    expect(sent).to.deep.equal([{ type: 'ATTACH' }]);
  });

  it('is a no-op when there is no active episode', async () => {
    const { controller } = makeController();
    const warmed = [];
    controller._fetchWarmSession = (id) => { warmed.push(id); };

    await controller.warmSession();

    expect(warmed).to.have.length(0);
  });

  it('is a no-op while a turn is already in flight', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    const warmed = [];
    controller._fetchWarmSession = (id) => { warmed.push(id); };

    await controller.warmSession();

    expect(warmed).to.have.length(0);
  });

  it('warms again after switching to a different episode', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    const warmed = [];
    controller._fetchWarmSession = (id) => { warmed.push(id); };

    await controller.warmSession();
    controller._episodeId = '2';
    await controller.warmSession();

    expect(warmed).to.deep.equal(['1', '2']);
  });

  it('swallows a failed connection attempt — sendMessage retries normally later', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._fetchWarmSession = async () => {};
    controller._ensureSocket = async () => { throw new Error('AO WebSocket error'); };

    await controller.warmSession(); // rejecting would fail this test
  });

  it('swallows a failed HTTP warm-up without opening the socket', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._fetchWarmSession = async () => { throw new Error('network down'); };
    let socketCalls = 0;
    controller._ensureSocket = async () => { socketCalls += 1; };

    await controller.warmSession();

    expect(socketCalls).to.equal(0);
  });
});

describe('ao-controller connection recovery', () => {
  it('reattaches on a dropped socket rather than declaring the turn dead', async () => {
    const { controller, sent, updates } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._messages = [{ role: 'user', content: 'update the headline' }];

    await controller._recoverFromClose();

    expect(sent).to.deep.equal([{ type: 'ATTACH' }]);
    // Still waiting on the turn's remaining events — not declared dead.
    expect(controller._thinking).to.equal(true);
    expect(controller._messages).to.deep.equal([{ role: 'user', content: 'update the headline' }]);
    expect(updates).to.have.length(0);
  });

  it('surfaces an error and ends the turn only when reattaching itself fails mid-turn', async () => {
    const { controller, updates } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._ensureSocket = async () => { throw new Error('AO WebSocket error'); };

    await controller._recoverFromClose();

    expect(controller._messages.at(-1)).to.deep.equal({
      role: 'assistant', content: 'Error: AO WebSocket error',
    });
    expect(controller._thinking).to.equal(false);
    expect(updates.at(-1).thinking).to.equal(false);
  });

  it('_shouldReattachOnClose is true only while a turn is in flight, not destroyed', () => {
    const { controller } = makeController();
    controller._thinking = true;
    expect(controller._shouldReattachOnClose()).to.equal(true);

    controller._thinking = false;
    expect(controller._shouldReattachOnClose()).to.equal(false);

    controller._thinking = true;
    controller._destroyed = true;
    expect(controller._shouldReattachOnClose()).to.equal(false);
  });

  it('_shouldReattachOnClose is false while suspended on a pending question, even though _thinking is still true', () => {
    const { controller } = makeController();
    controller._thinking = true;
    controller._pendingQuestion = { turnId: 't1', context: null, questions: [] };
    expect(controller._shouldReattachOnClose()).to.equal(false);
  });

  it('reattachIfIdle attaches when idle with no live socket', async () => {
    const { controller, sent, updates } = makeController();
    controller._episodeId = '1';
    controller._thinking = false;

    await controller.reattachIfIdle();

    expect(sent).to.deep.equal([{ type: 'ATTACH' }]);
    expect(updates).to.have.length(0);
  });

  it('reattachIfIdle is a no-op while a turn is in flight — _recoverFromClose owns that case', async () => {
    const { controller, sent } = makeController();
    controller._episodeId = '1';
    controller._thinking = true;
    controller._ws = null;

    await controller.reattachIfIdle();

    expect(sent).to.have.length(0);
  });

  it('reattachIfIdle is a no-op when the socket is already open', async () => {
    const { controller, sent } = makeController();
    controller._episodeId = '1';
    controller._thinking = false;
    controller._ws = { readyState: WebSocket.OPEN, send: () => sent.push('should-not-send') };

    await controller.reattachIfIdle();

    expect(sent).to.have.length(0);
  });

  it('reattachIfIdle fails silently — a background reconnect failure should not interrupt the user', async () => {
    const { controller } = makeController();
    controller._episodeId = '1';
    controller._thinking = false;
    controller._ensureSocket = async () => { throw new Error('AO WebSocket error'); };

    await controller.reattachIfIdle(); // throwing would fail this test

    expect(controller._messages).to.deep.equal([]);
  });

  it('is a no-op when there is no active episode to reattach to', async () => {
    const { controller, sent, updates } = makeController();

    await controller._recoverFromClose();

    expect(sent).to.have.length(0);
    expect(updates).to.have.length(0);
  });
});

describe('ao-controller socket coalescing', () => {
  it('_ensureSocket shares one in-flight connection attempt across concurrent callers', async () => {
    const { controller } = makeController();
    delete controller._ensureSocket; // use the real implementation, not makeController's stub
    let connectCalls = 0;
    let resolveConnect;
    controller._connect = () => {
      connectCalls += 1;
      return new Promise((resolve) => { resolveConnect = resolve; });
    };

    const first = controller._ensureSocket();
    const second = controller._ensureSocket();
    resolveConnect();
    await Promise.all([first, second]);

    expect(connectCalls).to.equal(1);
  });

  it('a later call reconnects once the in-flight attempt has settled', async () => {
    const { controller } = makeController();
    delete controller._ensureSocket;
    let connectCalls = 0;
    controller._connect = async () => { connectCalls += 1; };

    await controller._ensureSocket();
    await controller._ensureSocket();

    expect(connectCalls).to.equal(2);
  });
});

describe('ao-controller share-conversation offer', () => {
  const sampleOfferEvent = {
    type: 'share_conversation_offer',
    turn_id: 't1',
    context_id: 'c1',
    data: {
      tool_use_id: 'ctu_1',
      reason: 'Repeated failed attempts at the same export task.',
    },
  };

  it('surfaces a SHARE_CONVERSATION_OFFER event as pendingShareOffer, without setting thinking', () => {
    const { controller, updates } = makeController();

    controller._handleServerEvent(sampleOfferEvent);

    expect(updates.at(-1).pendingShareOffer).to.deep.equal({
      turnId: 't1',
      toolUseId: 'ctu_1',
      reason: 'Repeated failed attempts at the same export task.',
    });
    expect(updates.at(-1).thinking).to.not.equal(true);
  });

  it('dismissShareOffer clears pendingShareOffer', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent(sampleOfferEvent);

    controller.dismissShareOffer();

    expect(updates.at(-1).pendingShareOffer).to.equal(undefined);
  });

  it('is not a blocking state: sendMessage is still allowed while an offer is pending', async () => {
    const { controller, sent } = makeController();
    controller._handleServerEvent(sampleOfferEvent);
    controller._episodeId = 'e1';
    controller._ws.readyState = WebSocket.OPEN;

    await controller.sendMessage('still here, trying again');

    expect(sent).to.have.length(1);
  });

  it('is cleared by a full reset (startNewEpisode) but NOT by a normal turn completion', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent(sampleOfferEvent);

    controller._handleServerEvent({ type: 'turn_completed', turn_id: 't1', data: {} });
    expect(updates.at(-1).pendingShareOffer).to.deep.equal({
      turnId: 't1',
      toolUseId: 'ctu_1',
      reason: 'Repeated failed attempts at the same export task.',
    });

    controller._ws.close = () => {};
    controller.startNewEpisode();
    expect(updates.at(-1).pendingShareOffer).to.equal(undefined);
  });
});

describe('ao-controller share-conversation offer on episode load', () => {
  it('_loadEpisode clears a pending offer from the previous episode', async () => {
    const { controller, updates } = makeController();
    controller.warmSession = async () => {};
    controller._fetchEpisodeMessages = async () => [];
    controller._handleServerEvent({
      type: 'share_conversation_offer', turn_id: 't1', data: { tool_use_id: 'c1', reason: '' },
    });

    await controller._loadEpisode('2');

    expect(controller._pendingShareOffer).to.equal(undefined);
    expect(updates.at(-1).pendingShareOffer).to.equal(undefined);
  });
});

describe('ao-controller share-conversation offer acceptance', () => {
  it('markShareOfferAccepted keeps the offer, marked accepted, for remounted views', () => {
    const { controller, updates } = makeController();
    controller._handleServerEvent({
      type: 'share_conversation_offer', turn_id: 't1', data: { tool_use_id: 'c1', reason: '' },
    });

    controller.markShareOfferAccepted('c1');

    expect(updates.at(-1).pendingShareOffer).to.deep.include({ toolUseId: 'c1', accepted: true });
  });

  it('markShareOfferAccepted ignores a late accept for an offer that was replaced', () => {
    const { controller } = makeController();
    controller._handleServerEvent({
      type: 'share_conversation_offer', turn_id: 't2', data: { tool_use_id: 'c2', reason: '' },
    });

    controller.markShareOfferAccepted('c1');

    expect(controller._pendingShareOffer.accepted).to.equal(undefined);
  });

  it('ignores an offer event without a tool_use_id', () => {
    const { controller } = makeController();
    controller._handleServerEvent({ type: 'share_conversation_offer', turn_id: 't1', data: { reason: '' } });
    expect(controller._pendingShareOffer).to.equal(undefined);
  });
});
