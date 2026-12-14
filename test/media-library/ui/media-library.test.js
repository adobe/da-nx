import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../nx/blocks/media-library/media-library.js';
import { getAppState, updateAppState } from '../../../nx/blocks/media-library/core/state.js';
import { clearMediaHashRuntimeHost } from '../../../nx/blocks/media-library/core/urls.js';

describe('media-library startup', () => {
  let el;
  let originalState;
  let originalFetch;
  let originalImsSession;
  let originalHref;

  beforeEach(() => {
    clearMediaHashRuntimeHost();
    originalState = getAppState();
    originalFetch = window.fetch;
    originalImsSession = localStorage.getItem('nx-ims');
    originalHref = window.location.href;
    window.history.replaceState({}, '', '/apps/media-library#/org/site');
    el = document.createElement('nx-media-library');
    el.sitePath = '/org/site';
  });

  afterEach(() => {
    el.remove();
    clearMediaHashRuntimeHost();
    window.history.replaceState({}, '', originalHref);
    window.fetch = originalFetch;
    if (originalImsSession === null) {
      localStorage.removeItem('nx-ims');
    } else {
      localStorage.setItem('nx-ims', originalImsSession);
    }
    updateAppState(originalState);
    sinon.restore();
  });

  it('resolves a deep-linked preview before processed library data is ready', () => {
    const media = { url: '/media_test.jpg', type: 'image' };
    window.history.replaceState({}, '', '/apps/media-library?media=%2Fmedia_test.jpg#/org/site');
    const modal = { show: sinon.spy() };
    const context = {
      _hasHydrated: false,
      siteAuthInfo: { requiresAuth: true },
      shadowRoot: { querySelector: () => modal },
    };
    updateAppState({
      selectedMediaKey: null, mediaData: [], progressiveMediaData: [], org: 'org', repo: 'site',
    });
    el._attemptModalResolution.call(context, { mediaData: [media], referencesLoading: true });
    expect(modal.show.calledOnce).to.equal(true);
    expect(modal.show.firstCall.args[0]).to.include({
      media, referencesLoading: true, usePreviewDaLive: true,
    });
    expect(modal.show.firstCall.args[0].usageData).to.equal(undefined);
  });

  it('updates an open preview when its references become ready', () => {
    const media = { url: '/media_test.jpg', type: 'image' };
    const usageData = [{ ...media, doc: '/page.md' }];
    const modal = {
      media,
      referencesLoading: true,
      show: sinon.spy(),
      shadowRoot: { querySelector: () => ({ open: true }) },
    };
    const context = { shadowRoot: { querySelector: () => modal } };
    updateAppState({
      selectedMediaKey: '/media_test.jpg',
      mediaData: [media],
      usageIndex: new Map([['/media_test.jpg', usageData]]),
    });
    el._attemptModalResolution.call(context);
    expect(modal.referencesLoading).to.equal(false);
    expect(modal.usageData).to.equal(usageData);
    expect(modal.show.called).to.equal(false);
  });

  it('does not open a deep-linked preview while authentication is being checked', () => {
    const media = { url: '/media_test.jpg', type: 'image' };
    const modal = { show: sinon.spy() };
    updateAppState({
      isValidating: true,
      selectedMediaKey: '/media_test.jpg',
      mediaData: [media],
    });
    el._attemptModalResolution.call({ shadowRoot: { querySelector: () => modal } });
    expect(modal.show.called).to.equal(false);
  });

  it('keeps loading instead of showing site-not-found during sign-in redirect', async () => {
    localStorage.removeItem('nx-ims');
    window.fetch = sinon.stub().resolves(new Response(null, { status: 401 }));
    await el.initialize();
    expect(getAppState().isValidating).to.equal(true);
    expect(getAppState().validationError).to.equal(null);
  });

  [
    { error: 'Failed to verify authentication.', status: 503 },
    { requiresAuth: true, authFailed: true, status: 401 },
  ].forEach((authInfo) => {
    it(`blocks all previews when authentication ${authInfo.error ? 'is inconclusive' : 'fails'}`, async () => {
      sinon.stub(el, 'initialize');
      el.siteAuthInfo = authInfo;
      document.body.append(el);
      await el.updateComplete;
      updateAppState({
        isValidating: false,
        sitePathValid: true,
        mediaData: [
          { url: '/media_test.jpg', type: 'image' },
          { url: 'https://example.com/external.jpg', type: 'image' },
        ],
        selectedMediaKey: '/media_test.jpg',
      });
      await el.updateComplete;

      if (authInfo.authFailed) {
        expect(el.shadowRoot.textContent).to.include('Unable to access previews');
        expect(el.shadowRoot.textContent)
          .to.include('Check your access with your site administrator, then retry.');
        expect(el.shadowRoot.querySelector('.preview-auth-state a').href)
          .to.equal('https://main--site--org.aem.page/');
      } else {
        expect(el.shadowRoot.textContent).to.include('Unable to verify preview access');
        expect(el.shadowRoot.textContent).to.include('Check your connection and select Refresh to try again.');
        expect(el.shadowRoot.textContent).not.to.include(authInfo.error);
        expect(el.shadowRoot.querySelector('.preview-auth-state a')).to.equal(null);
      }
      expect(el.shadowRoot.querySelector('.preview-auth-state button').textContent).to.equal('Refresh');
      expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info, img, video, iframe')).to.equal(null);

      const modal = { show: sinon.spy() };
      el._attemptModalResolution.call({
        siteAuthInfo: authInfo,
        shadowRoot: { querySelector: () => modal },
      });
      expect(modal.show.called).to.equal(false);
    });
  });

  [
    { checkStatus: 503 },
    { checkStatus: 401, loginStatus: 401 },
    { checkStatus: 401, loginStatus: 403 },
    { checkStatus: 401, loginStatus: 503 },
    { checkStatus: 401, loginStatus: 'network' },
  ].forEach(({ checkStatus, loginStatus }) => {
    it(`retries authentication with Refresh after ${loginStatus || checkStatus}`, async () => {
      window.history.replaceState({}, '', '/nx/public/plugins/media-library/media-library.html#/org/site');
      const startup = sinon.stub(el, 'initialize');
      const load = sinon.stub(el, 'loadMediaData').callsFake(() => el.setMediaData([
        { url: '/image.png', type: 'image', doc: '' },
      ]));
      const fetchStub = sinon.stub().callsFake(async (url) => {
        if (url.includes('/list/')) return Response.json([{ name: 'index.html' }]);
        if (url.includes('gimme_cookie')) {
          if (loginStatus === 'network') throw new TypeError('Network unavailable');
          return new Response(null, { status: loginStatus });
        }
        return new Response(null, { status: checkStatus });
      });
      window.fetch = fetchStub;
      document.body.append(el);
      await el.updateComplete;
      startup.restore();

      await el.initialize();
      await el.updateComplete;
      expect(load.calledOnce).to.equal(true);
      expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info')).to.equal(null);
      expect(el.shadowRoot.textContent).to.include(
        loginStatus === 401 || loginStatus === 403
          ? 'Unable to access previews'
          : 'Unable to verify preview access',
      );

      fetchStub.callsFake(async (url) => {
        if (url.includes('/list/')) return Response.json([{ name: 'index.html' }]);
        const status = loginStatus && url.includes('.aem.page/image.png') ? 401 : 200;
        return new Response(null, { status });
      });
      const retry = sinon.spy(el, 'initialize');
      el.shadowRoot.querySelector('.preview-auth-state button').click();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info')).to.equal(null);
      await retry.firstCall.returnValue;
      await el.updateComplete;
      expect(load.calledTwice).to.equal(true);
      expect(el.siteAuthInfo.requiresAuth).to.equal(!!loginStatus);
      expect(!!el.siteAuthInfo.authFailed).to.equal(false);
      expect(el.shadowRoot.querySelector('.preview-auth-state')).to.equal(null);
      expect(el.shadowRoot.querySelector('nx-media-info')).not.to.equal(null);
    });
  });

  it('hides the grid before the first protected image is checked and reports denial on 401', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = { requiresAuth: true };
    el._previewGeneration = 1;
    updateAppState({ isValidating: false, sitePathValid: true, mediaData: [] });
    let respond;
    window.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('gimme_cookie')) return new Response(null, { status: 200 });
      if (url.includes('.preview.da.live/')) return new Response(null, { status: 401 });
      return new Promise((resolve) => { respond = resolve; });
    });
    const loading = el.setMediaData([{ url: 'https://main--site--org.aem.page/image.png', type: 'image' }]);
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info')).to.equal(null);
    respond(new Response(null, { status: 401 }));
    await loading;
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('Unable to access previews');
    expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info')).to.equal(null);
  });

  it('blocks the grid when a later protected image reports denied access', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    el.siteAuthInfo = { requiresAuth: true };
    updateAppState({ isValidating: false, sitePathValid: true });
    await el.updateComplete;
    el.handlePreviewAccessError({ detail: { authFailed: true, status: 403 } });
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('Unable to access previews');
    expect(el.shadowRoot.querySelector('nx-media-grid, nx-media-info')).to.equal(null);
  });

  it('checks progressive indexing images before rendering the grid', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = { requiresAuth: true };
    el._previewGeneration = 1;
    let respond;
    window.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('gimme_cookie')) return new Response(null, { status: 200 });
      if (url.includes('.preview.da.live/')) return new Response(null, { status: 403 });
      return new Promise((resolve) => { respond = resolve; });
    });
    updateAppState({
      isValidating: false,
      sitePathValid: true,
      isIndexing: true,
      mediaData: [],
      progressiveMediaData: [{ url: 'https://main--site--org.aem.page/image.png', type: 'image' }],
    });
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('nx-media-grid')).to.equal(null);
    respond(new Response(null, { status: 403 }));
    await el._previewCheckPromise;
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('Unable to access previews');
    expect(el.shadowRoot.querySelector('nx-media-grid')).to.equal(null);
  });

  it('rechecks the image on Refresh and restores the library when access succeeds', async () => {
    window.history.replaceState({}, '', '/nx/public/plugins/media-library/media-library.html#/org/site');
    const startup = sinon.stub(el, 'initialize');
    sinon.stub(el, 'loadMediaData').callsFake(() => el.setMediaData([
      { url: 'https://main--site--org.aem.page/image.png', type: 'image', doc: '' },
    ]));
    let imageStatus = 401;
    window.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('/list/')) return Response.json([{ name: 'index.html' }]);
      if (url.includes('gimme_cookie')) return new Response(null, { status: 200 });
      if (url.includes('.preview.da.live/image.png')) return new Response(null, { status: imageStatus });
      return new Response(null, { status: 401 });
    });
    document.body.append(el);
    await el.updateComplete;
    startup.restore();
    await el.initialize();
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('Unable to access previews');

    imageStatus = 200;
    const retry = sinon.spy(el, 'initialize');
    el.shadowRoot.querySelector('.preview-auth-state button').click();
    await retry.firstCall.returnValue;
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.preview-auth-state')).to.equal(null);
    expect(el._previewChecked).to.equal(true);
    expect(getAppState().mediaData).to.have.lengthOf(1);
  });

  it('skips missing and external images and checks the next site image', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = {};
    el._previewGeneration = 1;
    window.fetch = sinon.stub().callsFake(async (url) => (
      new Response(null, { status: url.includes('/missing.png') ? 404 : 200 })
    ));
    await el.setMediaData([
      { url: 'https://example.com/image.png', type: 'image' },
      { url: '/missing.png', type: 'image' },
      { url: '/available.png', type: 'image' },
    ]);
    expect(el._previewChecked).to.equal(true);
    expect(el.siteAuthInfo.requiresAuth).to.equal(false);
    expect(window.fetch.callCount).to.equal(2);
    expect(window.fetch.secondCall.args[0]).to.include('/available.png');
  });

  it('does not block a library containing only external media', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = {};
    el._previewGeneration = 1;
    window.fetch = sinon.stub();
    await el.setMediaData([{ url: 'https://example.com/image.png', type: 'image' }]);
    expect(window.fetch.called).to.equal(false);
    expect(getAppState().mediaData).to.have.lengthOf(1);
    expect(el._previewChecking).to.equal(false);
  });

  it('loads public hashed previews without requesting Sidekick config or preview login', async () => {
    const startup = sinon.stub(el, 'initialize');
    sinon.stub(el, 'loadMediaData').callsFake(() => el.setMediaData([
      { url: '/media_test.png', type: 'image' },
    ]));
    window.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('/list/')) return Response.json([{ name: 'index.html' }]);
      if (url.includes('/source/')) return Response.json({ media: { data: [] } });
      return new Response(null, { status: 200 });
    });
    document.body.append(el);
    await el.updateComplete;
    startup.restore();
    await el.initialize();
    expect(el.siteAuthInfo.requiresAuth).to.equal(false);
    expect(window.fetch.getCalls().some((call) => (
      call.args[0] === 'https://main--site--org.aem.page/media_test.png'
    ))).to.equal(true);
    expect(window.fetch.getCalls().some((call) => (
      call.args[0].includes('/index.md')
      || call.args[0].includes('/sidekick/')
      || call.args[0].includes('gimme_cookie')
    ))).to.equal(false);
  });

  it('ignores a preview check completed for a previous site', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = {};
    el._previewGeneration = 1;
    let respond;
    window.fetch = sinon.stub().returns(new Promise((resolve) => { respond = resolve; }));
    const loading = el.setMediaData([{ url: '/image.png', type: 'image' }]);
    el._previewGeneration = 2;
    el.siteAuthInfo = {};
    respond(new Response(null, { status: 503 }));
    await loading;
    expect(el.siteAuthInfo).to.deep.equal({});
  });

  it('checks newly arrived images when an earlier concurrent check found only missing images', async () => {
    sinon.stub(el, 'initialize');
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = {};
    el._previewGeneration = 1;
    let respond;
    window.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('/missing.png')) return new Promise((resolve) => { respond = resolve; });
      return new Response(null, { status: 200 });
    });
    const first = el.checkPreviewAccess([{ url: '/missing.png' }]);
    const second = el.checkPreviewAccess([{ url: '/available.png' }]);
    respond(new Response(null, { status: 404 }));
    await Promise.all([first, second]);
    expect(window.fetch.callCount).to.equal(2);
    expect(el._previewChecked).to.equal(true);
  });
});
