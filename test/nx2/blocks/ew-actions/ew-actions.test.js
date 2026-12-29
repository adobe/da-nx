import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { versions, aem, status as statusApi } from '../../../../nx2/utils/api.js';
import { VERSION_EVENT } from '../../../../nx2/utils/version-events.js';
import { BRANCH_EVENT } from '../../../../nx2/utils/branch-events.js';
import '../../../../nx2/blocks/ew-actions/ew-actions.js';

let seq = 0;
// Unique org/site per test avoids collisions with daConfig.js's module-level fetch cache.
function uniq(prefix) {
  seq += 1;
  return `${prefix}${Date.now()}${seq}`;
}

function installFetch(responsesByUrlSubstring) {
  const origFetch = window.fetch;
  // Sort longest-key-first: the org-level config URL is a substring of the
  // site-level one, so a naive first-match would always serve the org config.
  const entries = Object.entries(responsesByUrlSubstring).sort(([a], [b]) => b.length - a.length);
  window.fetch = async (url, opts) => {
    const match = entries.find(([key]) => url.includes(key));
    if (match) return new Response(JSON.stringify(match[1]), { status: 200 });
    if (url.includes('/ping/')) return new Response('', { status: 200 });
    if (url.includes('/sidekick/')) return new Response('{}', { status: 200 });
    if (url.startsWith(`${DA_ADMIN}/config/`)) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    return origFetch(url, opts);
  };
  return () => { window.fetch = origFetch; };
}

async function makeEl() {
  const el = document.createElement('nx-ew-actions');
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe('nx-ew-actions', () => {
  let el;
  let restoreFetch;
  let branchState;
  const reportBranch = (detail) => document.dispatchEvent(new CustomEvent(BRANCH_EVENT.STATE, {
    detail,
  }));
  const onBranchRequest = ({ detail }) => {
    if (branchState) reportBranch({ ...detail, ...branchState });
  };

  beforeEach(() => {
    branchState = { status: 'ready', branch: 'main' };
    document.addEventListener(BRANCH_EVENT.REQUEST, onBranchRequest);
  });

  afterEach(() => {
    el?.remove();
    restoreFetch?.();
    sinon.restore();
    document.removeEventListener(BRANCH_EVENT.REQUEST, onBranchRequest);
  });

  describe('canvas branch state', () => {
    const state = { org: 'Org', site: 'Site', path: 'Docs/Page' };
    const path = '/Org/Site/Docs/Page';
    let legacyEditor;

    beforeEach(() => { restoreFetch = installFetch({}); });
    afterEach(() => legacyEditor?.remove());

    it('observes an old host iframe without resolving config or guessing main', async () => {
      branchState = null;
      const clock = sinon.useFakeTimers();
      legacyEditor = document.createElement('ew-editor-wysiwyg');
      const shadow = legacyEditor.attachShadow({ mode: 'open' });
      const iframe = document.createElement('iframe');
      Object.defineProperty(iframe, 'src', {
        configurable: true,
        writable: true,
        value: 'https://legacy-feature--site--org.preview.da.live/Docs/Page?controller=parent',
      });
      shadow.append(iframe);
      document.body.append(legacyEditor);
      el = await makeEl();
      el._hashState = state;
      await el.updateComplete;
      await clock.tickAsync(100);
      expect(await el._branchPromise).to.equal('legacy-feature');
      iframe.src = 'https://main--site--org.stage-preview.da.live/Docs/Page';
      expect(el._readLegacyBranch()).to.equal('main');
      iframe.src = 'https://wrong--site--org.preview.da.live/old-document';
      expect(el._readLegacyBranch()).to.equal(undefined);
      iframe.src = 'https://wrong--other-site--org.preview.da.live/Docs/Page';
      expect(el._readLegacyBranch()).to.equal(undefined);
      iframe.src = 'https://wrong--site--org.preview.da.live.evil.example/Docs/Page';
      expect(el._readLegacyBranch()).to.equal(undefined);
      iframe.src = 'https://legacy-feature--site--org.preview.da.live/Docs/Page';
      reportBranch({ path, status: 'error', error: 'Config unavailable' });
      expect(el._readLegacyBranch()).to.equal(undefined);
    });

    ['navigate', 'disconnect'].forEach((reason) => {
      it(`silently cancels a deploy waiting on branch resolution when users ${reason}`, async () => {
        branchState = null;
        el = await makeEl();
        el._hashState = state;
        await el.updateComplete;
        const showError = sinon.spy(el, '_showActionError');
        const preview = sinon.spy(aem, 'preview');
        const deploying = el._runAemAction('preview');
        if (reason === 'navigate') {
          el._hashState = { ...state, path: 'destination' };
          await el.updateComplete;
        } else el.remove();
        await deploying;
        expect(showError.called).to.be.false;
        expect(preview.called).to.be.false;
        expect(el._busy).to.be.false;
      });
    });

    it('does not deploy if navigation races an already-resolving branch response', async () => {
      branchState = null;
      el = await makeEl();
      el._hashState = state;
      await el.updateComplete;
      const preview = sinon.spy(aem, 'preview');
      const showError = sinon.spy(el, '_showActionError');
      const deploying = el._runAemAction('preview');
      el._hashState = { ...state, path: 'destination' };
      reportBranch({ path, status: 'ready', branch: 'old-branch' });
      await deploying;
      expect(preview.called).to.be.false;
      expect(showError.called).to.be.false;
      expect(el._busy).to.be.false;
    });

    it('uses replayed state for branch URLs and preserves the canvas context path', async () => {
      branchState = { status: 'ready', branch: 'Feat/My_Branch' };
      el = await makeEl();
      el._hashState = state;
      await el.updateComplete;
      await el._branchPromise;
      expect(el._branchPath).to.equal(path);
      el._status = {
        webPath: '/docs/page',
        preview: { status: 200, url: 'https://custom.example/docs/page' },
        live: { status: 200, url: 'https://live.example/docs/page' },
      };
      expect(el._previewInfo.url).to.equal('https://feat-my-branch--site--org.aem.page/docs/page');
      expect(el._liveInfo.url).to.equal('https://feat-my-branch--site--org.aem.live/docs/page');
    });

    it('hides unknown URLs, ignores stale state, and accepts later ready state', async () => {
      branchState = null;
      el = await makeEl();
      el._hashState = state;
      await el.updateComplete;
      el._status = { webPath: '/docs/page', preview: { status: 200, url: 'https://main.example/page' } };
      expect(el._previewInfo.url).to.be.null;
      reportBranch({ path: '/other/site/page', status: 'ready', branch: 'wrong' });
      expect(el._branch).to.equal(undefined);
      reportBranch({ path, status: 'ready', branch: 'right' });
      expect(el._previewInfo.url).to.equal('https://right--site--org.aem.page/docs/page');
      reportBranch({ path, status: 'pending' });
      expect(el._previewInfo.url).to.be.null;
      reportBranch({ path, status: 'ready', branch: 'main' });
      expect(el._previewInfo.url).to.equal('https://main.example/page');
    });

    it('cancels navigation requests and stops listening when disconnected', async () => {
      branchState = null;
      el = await makeEl();
      el._hashState = state;
      await el.updateComplete;
      const stale = el._branchPromise.catch((error) => error);
      el._hashState = { ...state, path: 'Other' };
      await el.updateComplete;
      expect((await stale).name).to.equal('AbortError');
      reportBranch({ path, status: 'ready', branch: 'stale' });
      expect(el._branch).to.equal(undefined);
      const current = el._branchPromise.catch((error) => error);
      el.remove();
      expect((await current).name).to.equal('AbortError');
      reportBranch({ path: '/Org/Site/Other', status: 'ready', branch: 'disconnected' });
      expect(el._branch).to.equal(undefined);
    });

    it('fails closed if the host bridge never answers, then recovers from later state', async () => {
      branchState = null;
      const clock = sinon.useFakeTimers();
      const preview = sinon.spy(aem, 'preview');
      el = await makeEl();
      const showError = sinon.stub(el, '_showActionError').resolves();
      el._hashState = state;
      await el.updateComplete;
      const deploying = el._runAemAction('preview');
      await clock.tickAsync(3000);
      await deploying;
      expect(preview.called).to.be.false;
      expect(showError.calledOnce).to.be.true;
      reportBranch({ path, status: 'ready', branch: 'recovered' });
      expect(await el._branchPromise).to.equal('recovered');
    });

    ['preview', 'publish'].forEach((action) => {
      it(`opens the original canvas branch after ${action}, even if navigation occurs during save`, async () => {
        branchState = { status: 'ready', branch: 'original-branch' };
        const body = {
          webPath: '/docs/page',
          preview: { url: 'https://main.example/docs/page' },
          live: { url: 'https://live.example/docs/page' },
        };
        const preview = sinon.stub(aem, 'preview').callsFake(async () => new Response(JSON.stringify(body)));
        const publish = sinon.stub(aem, 'publish').callsFake(async () => new Response(JSON.stringify(body)));
        const open = sinon.stub(window, 'open');
        el = await makeEl();
        sinon.stub(el, '_saveVersion').resolves();
        el._hashState = state;
        await el.updateComplete;
        const editor = document.createElement('ew-editor-doc');
        editor.forceSave = async () => {
          branchState = { status: 'ready', branch: 'new-branch' };
          el._hashState = { ...state, path: 'New' };
          await el.updateComplete;
          await el._branchPromise;
          return { ok: true };
        };
        document.body.append(editor);
        try {
          await el._runAemAction(action);
          const tld = action === 'publish' ? 'live' : 'page';
          const href = `https://original-branch--site--org.aem.${tld}/docs/page`;
          expect(open.calledOnceWithExactly(href, href)).to.be.true;
          expect(preview.calledOnceWithExactly('/org/site/docs/page')).to.be.true;
          expect(publish.called).to.equal(action === 'publish');
          expect(el._branch).to.equal('new-branch');
        } finally {
          editor.remove();
        }
      });
    });
  });

  describe('standalone Forms fallback', () => {
    const state = { org: 'org', site: 'site', path: 'docs/page' };
    let originalHref;

    beforeEach(() => {
      originalHref = window.location.href;
      window.history.replaceState(null, '', '/form');
      restoreFetch = installFetch({ '/sidekick/': {} });
    });
    afterEach(() => window.history.replaceState(null, '', originalHref));

    ['preview', 'publish'].forEach((action) => {
      it(`uses main for ${action} without metadata or branch state`, async () => {
        branchState = null;
        const clock = sinon.useFakeTimers();
        const body = {
          webPath: '/docs/page',
          preview: { url: 'https://main.example/docs/page' },
          live: { url: 'https://live.example/docs/page' },
        };
        const preview = sinon.stub(aem, 'preview').callsFake(async () => new Response(JSON.stringify(body)));
        const publish = sinon.stub(aem, 'publish').callsFake(async () => new Response(JSON.stringify(body)));
        const open = sinon.stub(window, 'open');
        el = await makeEl();
        sinon.stub(el, '_saveVersion').resolves();
        el._hashState = state;
        await el.updateComplete;
        await clock.tickAsync(100);
        expect(await el._branchPromise).to.be.null;
        el._status = {
          webPath: '/docs/page',
          preview: { status: 200, url: body.preview.url },
          live: { status: 200, url: body.live.url },
        };
        expect(el._previewInfo.url).to.equal(body.preview.url);
        expect(el._liveInfo.url).to.equal(body.live.url);
        await el._runAemAction(action);
        const href = action === 'publish' ? body.live.url : body.preview.url;
        expect(preview.calledOnceWithExactly('/org/site/docs/page')).to.be.true;
        expect(publish.called).to.equal(action === 'publish');
        expect(open.calledOnceWithExactly(href, href)).to.be.true;
      });
    });

    ['pending', 'error'].forEach((status) => {
      it(`does not replace known ${status} branch state with main`, async () => {
        branchState = { status, error: 'Config unavailable' };
        const clock = sinon.useFakeTimers();
        const preview = sinon.spy(aem, 'preview');
        el = await makeEl();
        const showError = sinon.stub(el, '_showActionError').resolves();
        el._hashState = state;
        await el.updateComplete;
        const deploying = el._runAemAction('preview');
        await clock.tickAsync(3000);
        await deploying;
        expect(preview.called).to.be.false;
        expect(showError.calledOnce).to.be.true;
      });
    });
  });

  describe('structured content form save', () => {
    const state = { org: 'org', site: 'site', path: 'docs/page' };
    const body = {
      webPath: '/docs/page',
      preview: { url: 'https://main.example/docs/page' },
      live: { url: 'https://live.example/docs/page' },
    };
    let formEditor;

    beforeEach(() => {
      restoreFetch = installFetch({ '/sidekick/': {} });
      formEditor = document.createElement('ew-form-editor');
      document.body.append(formEditor);
    });
    afterEach(() => formEditor.remove());

    async function setup() {
      const preview = sinon.stub(aem, 'preview').callsFake(async () => new Response(JSON.stringify(body)));
      const publish = sinon.stub(aem, 'publish').callsFake(async () => new Response(JSON.stringify(body)));
      sinon.stub(window, 'open');
      el = await makeEl();
      sinon.stub(el, '_saveVersion').resolves();
      el._hashState = state;
      await el.updateComplete;
      return { preview, publish };
    }

    it('saves the form before the preflight gate and publish', async () => {
      formEditor.forceSave = sinon.stub().resolves({ ok: true });
      const { preview, publish } = await setup();
      el._enforcePreflight = true;
      const preflight = sinon.stub(el, 'requestPreflight').resolves({ status: 'success' });
      await el._runAemAction('publish');
      expect(formEditor.forceSave.calledOnce).to.be.true;
      sinon.assert.callOrder(formEditor.forceSave, preflight, preview, publish);
    });

    ['preview', 'publish'].forEach((action) => {
      it(`blocks ${action} with the save error when the form fails to save`, async () => {
        formEditor.forceSave = async () => ({ ok: false, error: 'Form save failed' });
        const { preview } = await setup();
        const showError = sinon.stub(el, '_showActionError').resolves();
        await el._runAemAction(action);
        expect(preview.called).to.be.false;
        expect(showError.calledOnceWithExactly(action, 'Form save failed')).to.be.true;
      });
    });

    it('deploys when the form editor cannot save yet', async () => {
      const { preview } = await setup();
      const showError = sinon.spy(el, '_showActionError');
      await el._runAemAction('preview');
      expect(preview.calledOnce).to.be.true;
      expect(showError.called).to.be.false;
    });
  });

  describe('metadata destinations', () => {
    const state = { org: 'org', site: 'site', path: 'docs/page' };
    const aemPath = '/org/site/docs/page';
    let meta;

    beforeEach(() => { restoreFetch = installFetch({ '/sidekick/': {} }); });
    afterEach(() => meta?.remove());

    ['preview', 'publish'].forEach((action) => {
      const kind = action === 'publish' ? 'live' : 'preview';
      const otherKind = kind === 'live' ? 'preview' : 'live';
      const href = `https://feature.example/${kind}${aemPath}`;

      ['missing', 'pending', 'error'].forEach((status) => {
        it(`uses the ${kind}-url destination for ${action} with ${status} branch state`, async () => {
          branchState = status === 'missing' ? null : { status, error: 'Config unavailable' };
          meta = document.createElement('meta');
          meta.name = `${kind}-url`;
          meta.content = `https://feature.example/${kind}/\${aemPath}`;
          document.head.append(meta);
          const body = {
            webPath: '/docs/page',
            preview: { url: 'https://main.example/docs/page' },
            live: { url: 'https://live.example/docs/page' },
          };
          const preview = sinon.stub(aem, 'preview').callsFake(async () => new Response(JSON.stringify(body)));
          const publish = sinon.stub(aem, 'publish').callsFake(async () => new Response(JSON.stringify(body)));
          const open = sinon.stub(window, 'open');
          el = await makeEl();
          sinon.stub(el, '_saveVersion').resolves();
          const showError = sinon.spy(el, '_showActionError');
          el._hashState = state;
          await el.updateComplete;
          el._status = {
            webPath: '/docs/page',
            preview: { status: 200, url: body.preview.url },
            live: { status: 200, url: body.live.url },
          };
          expect(el._env(kind).url).to.equal(href);
          expect(el._env(otherKind).url).to.be.null;
          await el._runAemAction(action);
          expect(preview.calledOnceWithExactly(aemPath)).to.be.true;
          expect(publish.called).to.equal(action === 'publish');
          expect(open.calledOnceWithExactly(href, href)).to.be.true;
          expect(showError.called).to.be.false;
          expect(el._busy).to.be.false;
        });
      });

      it(`does not let the ${kind}-url destination bypass the other action's branch requirement`, async () => {
        branchState = { status: 'error', error: 'Config unavailable' };
        meta = document.createElement('meta');
        meta.name = `${kind}-url`;
        meta.content = href;
        document.head.append(meta);
        const preview = sinon.spy(aem, 'preview');
        el = await makeEl();
        const showError = sinon.stub(el, '_showActionError').resolves();
        el._hashState = state;
        await el.updateComplete;
        await el._runAemAction(action === 'publish' ? 'preview' : 'publish');
        expect(preview.called).to.be.false;
        expect(showError.calledOnce).to.be.true;
      });
    });

    ['save', 'preflight'].forEach((failure) => {
      it(`still blocks metadata deployment when ${failure} fails`, async () => {
        branchState = null;
        const action = failure === 'preflight' ? 'publish' : 'preview';
        meta = document.createElement('meta');
        meta.name = action === 'publish' ? 'live-url' : 'preview-url';
        meta.content = 'https://feature.example/docs/page';
        document.head.append(meta);
        const preview = sinon.spy(aem, 'preview');
        const open = sinon.stub(window, 'open');
        el = await makeEl();
        const showError = sinon.stub(el, '_showActionError').resolves();
        el._hashState = state;
        await el.updateComplete;
        const editor = document.createElement('ew-editor-doc');
        editor.forceSave = async () => ({ ok: failure !== 'save', error: 'Save failed' });
        document.body.append(editor);
        if (failure === 'preflight') {
          el._enforcePreflight = true;
          sinon.stub(el, 'requestPreflight').resolves('error');
        }
        try {
          await el._runAemAction(action);
          expect(preview.called).to.be.false;
          expect(open.called).to.be.false;
          expect(showError.calledOnce).to.be.true;
        } finally {
          editor.remove();
        }
      });
    });
  });

  describe('version creation', () => {
    const path = '/org/site/page.html';

    it('notifies history only after the version is persisted', async () => {
      let finish;
      const create = sinon.stub(versions, 'create').returns(new Promise((resolve) => {
        finish = resolve;
      }));
      el = await makeEl();
      const notify = sinon.spy();
      el.addEventListener(VERSION_EVENT.CREATED, notify);
      const saving = el._saveVersion({ action: 'preview', path });
      expect(notify.called).to.be.false;
      finish(new Response('', { status: 201 }));
      await saving;
      expect(create.calledOnceWithExactly(path, { comment: 'Previewed' })).to.be.true;
      expect(notify.calledOnce).to.be.true;
      const event = notify.firstCall.args[0];
      expect(event.detail).to.deep.equal({ path });
      expect(event.bubbles).to.be.true;
      expect(event.composed).to.be.true;
    });

    it('records published versions with the same success notification', async () => {
      const create = sinon.stub(versions, 'create').resolves(new Response('', { status: 201 }));
      el = await makeEl();
      const notify = sinon.spy();
      el.addEventListener(VERSION_EVENT.CREATED, notify);
      await el._saveVersion({ action: 'publish', path });
      expect(create.calledOnceWithExactly(path, { comment: 'Published' })).to.be.true;
      expect(notify.calledOnce).to.be.true;
    });

    [500, 403].forEach((status) => {
      it(`logs HTTP ${status} without showing an alert or notifying history`, async () => {
        sinon.stub(versions, 'create').resolves(new Response('', { status }));
        el = await makeEl();
        const warn = sinon.stub(console, 'warn');
        const notify = sinon.spy();
        el.addEventListener(VERSION_EVENT.CREATED, notify);
        await el._saveVersion({ action: 'preview', path });
        expect(notify.called).to.be.false;
        expect(warn.calledOnce).to.be.true;
        expect(warn.firstCall.args[0]).to.equal('Error creating auto version (Previewed).');
        expect(warn.firstCall.args[1].message).to.equal(`Version creation failed (${status}).`);
        expect(document.querySelector('nx-toast')).to.be.null;
        expect(el._hasError).to.not.be.true;
      });
    });

    it('logs network failure without showing an alert or emitting a success notification', async () => {
      const error = new Error('network down');
      sinon.stub(versions, 'create').rejects(error);
      el = await makeEl();
      const warn = sinon.stub(console, 'warn');
      const notify = sinon.spy();
      el.addEventListener(VERSION_EVENT.CREATED, notify);
      await el._saveVersion({ action: 'publish', path });
      expect(notify.called).to.be.false;
      expect(warn.calledOnceWithExactly('Error creating auto version (Published).', error)).to.be.true;
      expect(document.querySelector('nx-toast')).to.be.null;
    });

    it('keeps the original document path when navigating during preview', async () => {
      restoreFetch = installFetch({ '/sidekick/': {} });
      sinon.stub(aem, 'preview').resolves(new Response(JSON.stringify({
        preview: { url: 'https://example.com/page' },
      }), { status: 200 }));
      sinon.stub(window, 'open');
      el = await makeEl();
      el._hashState = { org: 'org', site: 'site', path: 'page' };
      const editor = document.createElement('ew-editor-doc');
      editor.forceSave = async () => {
        el._hashState = { org: 'org', site: 'site', path: 'other' };
        return { ok: true };
      };
      document.body.append(editor);
      const save = sinon.stub(el, '_saveVersion').resolves();
      try {
        await el._runAemAction('preview');
        expect(save.calledOnceWithExactly({ action: 'preview', path })).to.be.true;
      } finally {
        editor.remove();
      }
    });
  });

  describe('_updateHidePublish', () => {
    it('does not hide publish when there is no open document', async () => {
      el = await makeEl();
      el._hashState = null;
      await el._updateHidePublish();
      expect(el._hidePublish).to.be.false;
    });

    it('hides publish when a matching editor.hidePublish config exists', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`${DA_ADMIN}/config/${org}/`]: { data: [{ key: 'editor.hidePublish', value: `/${org}/${site}/test` }] },
        [`${DA_ADMIN}/config/${org}/${site}/`]: { data: [] },
      });

      el = await makeEl();
      el._hashState = { org, site, path: '/test/page' };
      await el._updateHidePublish();

      expect(el._hidePublish).to.be.true;
    });

    it('keeps publish when the editor.hidePublish config does not match the path', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`${DA_ADMIN}/config/${org}/`]: { data: [{ key: 'editor.hidePublish', value: `/${org}/${site}/other` }] },
        [`${DA_ADMIN}/config/${org}/${site}/`]: { data: [] },
      });

      el = await makeEl();
      el._hashState = { org, site, path: '/test/page' };
      await el._updateHidePublish();

      expect(el._hidePublish).to.be.false;
    });

    it('ORs editor.hidePublish rows across org- and site-level configs', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`${DA_ADMIN}/config/${org}/`]: { data: [{ key: 'editor.hidePublish', value: `/${org}/${site}/other` }] },
        [`${DA_ADMIN}/config/${org}/${site}/`]: { data: [{ key: 'editor.hidePublish', value: `/${org}/${site}/test` }] },
      });

      el = await makeEl();
      el._hashState = { org, site, path: '/test/page' };
      await el._updateHidePublish();

      expect(el._hidePublish).to.be.true;
    });
  });

  describe('deploy URLs', () => {
    const urlLink = (element, kind) => element.shadowRoot.querySelector(`.deploy-card-${kind} .deploy-url-text`);

    it('links the selected environment URL to the page in a new tab', async () => {
      restoreFetch = installFetch({ '/sidekick/': {} });
      el = await makeEl();
      el._status = {
        webPath: '/docs/page',
        preview: { status: 200, url: 'https://main--site--org.aem.page/docs/page' },
        live: { status: 404 },
      };
      await el.updateComplete;

      const link = urlLink(el, 'preview');
      expect(link.tagName).to.equal('A');
      expect(link.getAttribute('href')).to.equal('https://main--site--org.aem.page/docs/page');
      expect(link.textContent).to.equal('https://main--site--org.aem.page/docs/page');
      expect(link.target).to.equal('_blank');
      expect(link.rel).to.include('noopener');
    });

    it('shows the production host instead of aem.live when one is configured', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`/sidekick/${org}/${site}/main/config.json`]: {
          host: 'www.example.com',
          previewHost: `main--${site}--${org}.aem.page`,
          liveHost: `main--${site}--${org}.aem.live`,
        },
      });
      el = await makeEl();
      el._hashState = { org, site, path: 'docs/page' };
      await el.updateComplete;
      expect(await el._branchPromise).to.be.null;
      await el._updateAemHrefs();
      el._status = {
        webPath: '/docs/page',
        preview: { status: 200, url: `https://main--${site}--${org}.aem.page/docs/page` },
        live: { status: 200, url: `https://main--${site}--${org}.aem.live/docs/page` },
      };
      el._selectTarget('live');
      await el.updateComplete;

      expect(el._previewInfo.url).to.equal(`https://main--${site}--${org}.aem.page/docs/page`);
      expect(el._liveInfo.url).to.equal('https://www.example.com/docs/page');
      expect(urlLink(el, 'live').getAttribute('href')).to.equal('https://www.example.com/docs/page');
    });
  });

  describe('Helix 6 documents without an extension', () => {
    const HLX6_KEY = 'hlx6-upgrade';
    let originalHref;
    let originalHlx6;

    // Opens `docs/page` in the given editor view and sends it to preview.
    const previewDoc = async ({
      hlx6 = true, editor = '/form#', view = 'form', ext = '', pingFails = false,
    } = {}) => {
      const org = uniq('org');
      const site = uniq('site');
      const data = editor ? [{ key: 'editor.path', value: `/${org}/${site}/docs=${editor}` }] : [];
      restoreFetch = installFetch({
        '/sidekick/': {},
        'api.aem.live': { data: [] },
        [`/${org}/sites/${site}/config/`]: { data },
        [`/config/${org}/${site}`]: { data },
      });
      if (pingFails) {
        const mockFetch = window.fetch;
        window.fetch = (url, opts) => (url.includes('/ping/')
          ? Promise.reject(new TypeError('Failed to fetch')) : mockFetch(url, opts));
      }
      if (hlx6) localStorage.setItem(HLX6_KEY, JSON.stringify({ [`/${org}/${site}`]: true }));
      window.history.replaceState(null, '', `/${view}#/${org}/${site}/docs/page${ext}`);
      const statusGet = sinon.stub(statusApi, 'get').resolves(new Response('{}'));
      const preview = sinon.stub(aem, 'preview').resolves(new Response(JSON.stringify({
        preview: { url: 'https://example.com/docs/page' },
      })));
      sinon.stub(window, 'open');
      el = await makeEl();
      const save = sinon.stub(el, '_saveVersion').resolves();
      await el._runAemAction('preview');
      return {
        docPath: `/${org}/${site}/docs/page`, preview, save, statusGet,
      };
    };

    beforeEach(() => {
      originalHref = window.location.href;
      originalHlx6 = localStorage.getItem(HLX6_KEY);
    });

    afterEach(() => {
      window.history.replaceState(null, '', originalHref);
      if (originalHlx6 === null) localStorage.removeItem(HLX6_KEY);
      else localStorage.setItem(HLX6_KEY, originalHlx6);
    });

    it('uses the .json document in the form editor when editor.path opens the form editor', async () => {
      const {
        docPath, preview, save, statusGet,
      } = await previewDoc();
      expect(preview.calledOnceWithExactly(`${docPath}.json`)).to.be.true;
      expect(save.calledOnceWithExactly({ action: 'preview', path: `${docPath}.json` })).to.be.true;
      expect(statusGet.calledWith(`${docPath}.json`)).to.be.true;
      expect(statusGet.calledWith(docPath)).to.be.false;
      expect(el._prepareDetails.fullpath).to.equal(`${docPath}.json`);
    });

    it('keeps a path that already has the .json extension', async () => {
      const { docPath, preview } = await previewDoc({ ext: '.json' });
      expect(preview.calledOnceWithExactly(`${docPath}.json`)).to.be.true;
    });

    it('keeps the hash path in another editor view', async () => {
      const { docPath, preview, save } = await previewDoc({ view: 'canvas' });
      expect(preview.calledOnceWithExactly(docPath)).to.be.true;
      expect(save.calledOnceWithExactly({ action: 'preview', path: `${docPath}.html` })).to.be.true;
    });

    it('keeps the hash path when editor.path does not open the form editor', async () => {
      const { docPath, preview } = await previewDoc({ editor: '/canvas#' });
      expect(preview.calledOnceWithExactly(docPath)).to.be.true;
    });

    it('keeps the hash path on a legacy site', async () => {
      const { docPath, preview } = await previewDoc({ hlx6: false });
      expect(preview.calledOnceWithExactly(docPath)).to.be.true;
    });

    it('keeps the hash path when the site type is not available', async () => {
      const { docPath, preview } = await previewDoc({ hlx6: false, pingFails: true });
      expect(preview.calledOnceWithExactly(docPath)).to.be.true;
    });
  });

  describe('render', () => {
    const cardTitles = (element) => [...element.shadowRoot.querySelectorAll('.deploy-card-title')]
      .map((n) => n.textContent.trim());

    it('shows both Preview and Publish cards when publish is not hidden', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`${DA_ADMIN}/config/${org}/`]: { data: [] },
        [`${DA_ADMIN}/config/${org}/${site}/`]: { data: [] },
      });

      el = await makeEl();
      el._hashState = { org, site, path: '/test/page' };
      await el._updateHidePublish();
      await el.updateComplete;

      expect(cardTitles(el)).to.deep.equal(['Preview', 'Preview & Publish']);
    });

    it('omits the Publish card (keeps Preview) when publish is hidden', async () => {
      const org = uniq('org');
      const site = uniq('site');
      restoreFetch = installFetch({
        [`${DA_ADMIN}/config/${org}/`]: { data: [{ key: 'editor.hidePublish', value: `/${org}/${site}/test` }] },
        [`${DA_ADMIN}/config/${org}/${site}/`]: { data: [] },
      });

      el = await makeEl();
      el._hashState = { org, site, path: '/test/page' };
      await el._updateHidePublish();
      await el.updateComplete;

      expect(cardTitles(el)).to.deep.equal(['Preview']);
      expect(el.shadowRoot.querySelector('.deploy-card-live')).to.equal(null);
    });
  });
});
