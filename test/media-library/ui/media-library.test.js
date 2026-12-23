import { expect } from '@esm-bundle/chai';
import { setViewport } from '@web/test-runner-commands';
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
  let originalView;

  beforeEach(() => {
    clearMediaHashRuntimeHost();
    originalState = getAppState();
    originalFetch = window.fetch;
    originalImsSession = localStorage.getItem('nx-ims');
    originalHref = window.location.href;
    originalView = localStorage.getItem('media-library-view');
    localStorage.removeItem('media-library-view');
    window.history.replaceState({}, '', '/apps/media-library#/org/site');
    el = document.createElement('nx-media-library');
    el.sitePath = '/org/site';
  });

  afterEach(() => {
    el.remove();
    clearMediaHashRuntimeHost();
    window.history.replaceState({}, '', originalHref);
    window.fetch = originalFetch;
    if (originalView === null) {
      localStorage.removeItem('media-library-view');
    } else {
      localStorage.setItem('media-library-view', originalView);
    }
    if (originalImsSession === null) {
      localStorage.removeItem('nx-ims');
    } else {
      localStorage.setItem('nx-ims', originalImsSession);
    }
    updateAppState(originalState);
    sinon.restore();
  });

  it('restores the Multiple file names report from its URL', () => {
    el.attachShadow({ mode: 'open' });
    window.history.replaceState({}, '', '/apps/media-library?filter=multipleFileNames#/org/site');
    el._hydrateStateFromUrl();
    expect(getAppState().selectedFilterType).to.equal('multipleFileNames');
  });

  it('selects the filename report from Reports and preserves the existing No References action', async () => {
    await import('../../../nx/blocks/media-library/ui/views/sidebar/sidebar.js');
    const sidebar = document.createElement('nx-media-sidebar');
    sidebar.isIndexExpanded = true;
    sidebar.addEventListener('filter', (event) => el.handleFilter(event));
    document.body.append(sidebar);
    try {
      await sidebar.updateComplete;
      const reports = [...sidebar.shadowRoot.querySelectorAll('.report-btn')];
      const filenames = reports.find((button) => button.textContent.trim() === 'Multiple file names');
      expect(filenames).not.to.equal(undefined);
      filenames.click();
      await sidebar.updateComplete;
      expect(getAppState().selectedFilterType).to.equal('multipleFileNames');
      expect(filenames.getAttribute('aria-pressed')).to.equal('true');
      const noReferences = reports.find((button) => button.textContent.trim() === 'No References');
      noReferences.click();
      await sidebar.updateComplete;
      expect(getAppState().selectedFilterType).to.equal('noReferences');
      expect(filenames.getAttribute('aria-pressed')).to.equal('false');
      expect(noReferences.getAttribute('aria-pressed')).to.equal('true');
    } finally {
      sidebar.remove();
    }
  });

  it('restores List preference without rendering Grid while the List renderer loads', async () => {
    localStorage.setItem('media-library-view', JSON.stringify('list'));
    el = document.createElement('nx-media-library');
    el.sitePath = '/org/site';
    el._hasHydrated = true;
    el.siteAuthInfo = { requiresAuth: false };
    sinon.stub(el, 'initialize');
    const ready = Promise.withResolvers();
    el._listViewPromise = ready.promise;
    const loading = sinon.spy(el, 'loadListView');
    document.body.append(el);
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('nx-media-grid')).to.equal(null);
    updateAppState({
      isValidating: false,
      sitePathValid: true,
      isLoadingData: false,
      isIndexing: false,
      selectedFilterType: 'fragments',
      mediaData: [{ url: '/fragments/card', hash: '/fragments/card', type: 'fragment' }],
    });
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('[role="status"]').textContent.trim())
      .to.equal('Loading List view...');
    expect(el.shadowRoot.querySelector('nx-media-grid')).to.equal(null);
    const topbar = el.shadowRoot.querySelector('nx-media-topbar');
    await topbar.updateComplete;
    expect(topbar.shadowRoot.querySelector('[aria-label="List view"]').getAttribute('aria-pressed'))
      .to.equal('true');
    ready.resolve(await import('../../../nx/blocks/media-library/ui/views/grid/list.js'));
    await loading.firstCall.returnValue;
    await el.updateComplete;
    const grid = el.shadowRoot.querySelector('nx-media-grid');
    await grid.updateComplete;
    expect(grid.shadowRoot.querySelector('[role="table"]').getAttribute('aria-rowcount')).to.equal('2');
    expect(grid.shadowRoot.querySelector('.media-card')).to.equal(null);
  });

  [
    { view: 'grid', width: 800 },
    { view: 'list', width: 800 },
    { view: 'grid', width: 560 },
    { view: 'list', width: 560 },
  ].forEach(({ view, width }) => {
    it(`keeps the toolbar visible when focusing ${view} inside a ${width}px app shell`, async () => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      await setViewport({ width, height: 720 });
      const bodyClass = document.body.className;
      const outer = document.createElement('main');
      outer.style.cssText = 'height: 400px; overflow: hidden;';
      const section = document.createElement('div');
      section.className = 'section';
      const block = document.createElement('div');
      block.className = 'nx-media-library';
      section.append(block);
      outer.append(section);
      document.body.classList.add('nx-app');
      document.body.append(outer);
      try {
        sinon.stub(el, 'initialize');
        el._hasHydrated = true;
        el._viewMode = view;
        if (view === 'list') {
          el._listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
        }
        el.siteAuthInfo = { requiresAuth: false };
        block.append(el);
        await el.updateComplete;
        updateAppState({
          isValidating: false,
          sitePathValid: true,
          isLoadingData: false,
          isIndexing: false,
          selectedFilterType: 'fragments',
          searchQuery: '',
          selectedDocument: null,
          selectedFolder: null,
          mediaData: Array.from({ length: 60 }, (_, i) => ({
            url: `/fragments/item-${i}`, hash: `/fragments/item-${i}`, type: 'fragment',
          })),
        });
        await el.updateComplete;
        const grid = el.shadowRoot.querySelector('nx-media-grid');
        expect(grid, el.shadowRoot.textContent).not.to.equal(null);
        await grid.updateComplete;
        expect(el.getBoundingClientRect().height).to.be.closeTo(outer.clientHeight, 1);
        const scroller = grid.shadowRoot.querySelector('#grid-scroller');
        expect(scroller.getBoundingClientRect().bottom)
          .to.be.at.most(outer.getBoundingClientRect().bottom + 1);
        scroller.focus();
        expect(outer.scrollTop).to.equal(0);
      } finally {
        el.remove();
        outer.remove();
        document.body.className = bodyClass;
        await setViewport(viewport);
      }
    });
  });

  it('normalizes legacy links from progressive chunks and background updates', async () => {
    sinon.stub(el, 'initialize');
    el._hasHydrated = true;
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = { requiresAuth: false };
    const expected = [
      'https://da.live/#/org/site/fragments/a',
      'https://example.com/fragments/b',
    ];
    const entries = expected.map((url) => ({
      url: `https://main--site--org.aem.page${url}`,
      hash: url,
      type: 'fragment',
    }));
    window.fetch = sinon.stub().callsFake(async (href, options) => {
      if (href.endsWith('/index-meta.json')) {
        return Response.json({ data: [{ chunked: true, chunkCount: 2 }] });
      }
      const match = href.match(/\/index-(\d+)\.json$/);
      if (match) {
        const index = Number(match[1]);
        return Response.json({ media: { data: [entries[index]] } });
      }
      return originalFetch(href, options);
    });
    const updates = [];
    const applyData = el.setMediaData.bind(el);
    sinon.stub(el, 'setMediaData').callsFake(async (items) => {
      await applyData(items);
      updates.push(getAppState().mediaData.map((item) => item.url));
    });
    await el.loadMediaData();
    expect(updates).to.deep.equal([[expected[0]], expected]);
    await el.setMediaData(entries);
    expect(getAppState().mediaData.map((item) => item.url)).to.deep.equal(expected);
  });

  it('remembers view changes and shares ordering across views and details without refiltering', async () => {
    const mediaData = [
      { url: '/media_a.png', hash: 'a', name: 'Alpha.png', timestamp: 1, modifiedTimestamp: 100 },
      { url: '/media_b.png', hash: 'b', name: 'Beta.png', timestamp: 2 },
    ];
    el._appState = {
      ...originalState,
      mediaData,
      isIndexing: false,
      isProgressiveLoading: false,
      isLoadingData: false,
    };
    el._filteredDataCache = mediaData;
    expect(el.displayMediaData).to.deep.equal([mediaData[1], mediaData[0]]);
    el.handleSortChange({ detail: { key: 'name', direction: 'asc' } });
    expect(el.displayMediaData).to.deep.equal(mediaData);
    expect(el.filteredMediaData).to.equal(mediaData);
    const ordered = el.displayMediaData;
    await el.handleViewChange({ detail: { value: 'list' } });
    expect(el.displayMediaData).to.equal(ordered);
    expect(el.filteredMediaData).to.equal(mediaData);
    expect(JSON.parse(localStorage.getItem('media-library-view'))).to.equal('list');
    await el.handleViewChange({ detail: { value: 'grid' } });
    expect(el.displayMediaData).to.equal(ordered);
    expect(el.filteredMediaData).to.equal(mediaData);
    expect(JSON.parse(localStorage.getItem('media-library-view'))).to.equal('grid');
    const modal = { show: sinon.spy() };
    await el.handleMediaClick.call({
      _appState: el._appState,
      displayMediaData: el.displayMediaData,
      shadowRoot: { querySelector: () => modal },
    }, { detail: { media: mediaData[0] } });
    expect(modal.show.firstCall.args[0].navigationItems).to.deep.equal(mediaData);
  });

  [
    { flag: 'isIndexing', key: 'updated', direction: 'desc' },
    { flag: 'isBackgroundRefreshInProgress', key: 'name', direction: 'asc' },
  ].forEach(({ flag, key, direction }) => {
    it(`keeps the selected result order when ${flag} starts and finishes`, () => {
      const mediaData = [
        { url: '/media_z.png', hash: 'z', name: 'Z.png', timestamp: 1, modifiedTimestamp: 100 },
        { url: '/media_a.png', hash: 'a', name: 'A.png', timestamp: 2 },
      ];
      el._appState = {
        ...originalState,
        mediaData,
        isIndexing: false,
        isBackgroundRefreshInProgress: false,
        isProgressiveLoading: false,
        isLoadingData: false,
      };
      el._filteredDataCache = mediaData;
      el._sort = { key, direction };
      const ordered = el.displayMediaData;
      expect(ordered).to.deep.equal([mediaData[1], mediaData[0]]);
      [true, false].forEach((busy) => {
        el._appState = { ...el._appState, [flag]: busy };
        el._displayDataCache = null;
        expect(el.sortingDisabled).to.equal(busy);
        expect(el.displayMediaData).to.deep.equal(ordered);
      });
    });
  });

  it('defers custom ordering and ignores sort changes while progressive results are arriving', () => {
    const mediaData = [{ url: '/media_z.png', name: 'Z.png' }, { url: '/media_a.png', name: 'A.png' }];
    el._appState = { ...originalState, mediaData, isProgressiveLoading: true };
    el._filteredDataCache = mediaData;
    const display = el.displayMediaData;
    el.handleSortChange({ detail: { key: 'name', direction: 'asc' } });
    expect(el.displayMediaData).to.equal(display);
  });

  it('resolves a deep-linked preview before processed library data is ready', () => {
    const media = { url: '/media_test.jpg', type: 'image' };
    window.history.replaceState({}, '', '/apps/media-library?media=%2Fmedia_test.jpg#/org/site');
    const modal = { show: sinon.spy() };
    const context = {
      _hasHydrated: false,
      _previewChecked: true,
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
    { error: 'Failed to verify authentication.', status: 0 },
    { requiresAuth: true, authFailed: true, status: 401 },
  ].forEach((authInfo) => {
    it(`blocks all previews when authentication ${authInfo.error ? 'is inconclusive' : 'fails'} (${authInfo.status})`, async () => {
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
        expect(el.shadowRoot.textContent).to.include(authInfo.status
          ? 'The preview site returned an error (503).'
          : 'may be blocking *.preview.da.live');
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

  it('hides image links that no upload matches yet', async () => {
    sinon.stub(el, 'initialize');
    sinon.stub(el, 'checkPreviewAccess').resolves(true);
    document.body.append(el);
    await el.setMediaData([
      { hash: '/media/photo.png', url: 'https://main--site--org.aem.page/media/photo.png', type: 'image', operation: 'auditlog-parsed', doc: '/a.md' },
      { hash: '1', url: 'https://main--site--org.aem.page/media_1.png', type: 'image', operation: 'ingest', doc: '' },
    ]);

    expect(getAppState().mediaData.map(({ hash }) => hash)).to.deep.equal(['1']);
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

  ['click', 'deep link'].forEach((entry) => {
    [200, 403].forEach((status) => {
      it(`defers SVG-only List authentication until details ${entry} and handles ${status}`, async () => {
        sinon.stub(el, 'initialize');
        el._hasHydrated = true;
        el._viewMode = 'list';
        el._listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
        document.body.append(el);
        await el.updateComplete;
        el.siteAuthInfo = { requiresAuth: false };
        el._previewGeneration = 1;
        updateAppState({
          isValidating: false,
          sitePathValid: true,
          isLoadingData: false,
          org: 'org',
          repo: 'site',
          selectedFilterType: 'icons',
          selectedMediaKey: null,
        });
        const media = { url: '/media_icon.svg', hash: 'media_icon.svg', type: 'image' };
        const fetchStub = sinon.stub().callsFake(async (url) => {
          if (url.includes('gimme_cookie')) return new Response(null, { status: 200 });
          return new Response(null, {
            status: url.includes('.preview.da.live/') ? status : 401,
          });
        });
        window.fetch = fetchStub;
        await el.setMediaData([media]);
        await el.updateComplete;
        expect(fetchStub.called).to.equal(false);
        const modal = el.shadowRoot.querySelector('nx-media-info');
        const show = sinon.stub(Object.getPrototypeOf(modal), 'show');
        if (entry === 'click') {
          await el.handleMediaClick({ detail: { media } });
        } else {
          updateAppState({ selectedMediaKey: 'media_icon.svg' });
          await el._attemptModalResolution();
        }
        expect(fetchStub.getCalls().some((call) => call.args[0].includes('gimme_cookie')))
          .to.equal(true);
        if (status === 200) {
          expect(show.calledOnce).to.equal(true);
          expect(show.firstCall.args[0].usePreviewDaLive).to.equal(true);
        } else {
          expect(show.called).to.equal(false);
          expect(el.siteAuthInfo.authFailed).to.equal(true);
        }
      });
    });
  });

  it('verifies deferred SVG previews when switching from List to Grid', async () => {
    sinon.stub(el, 'initialize');
    el._viewMode = 'list';
    document.body.append(el);
    await el.updateComplete;
    el.siteAuthInfo = { requiresAuth: false };
    updateAppState({ selectedFilterType: 'icons' });
    window.fetch = sinon.stub().resolves(new Response(null, { status: 200 }));
    await el.setMediaData([{ url: '/media_icon.svg', hash: 'media_icon.svg', type: 'image' }]);
    expect(window.fetch.called).to.equal(false);
    await el.handleViewChange({ detail: { value: 'grid' } });
    expect(window.fetch.called).to.equal(true);
    expect(el._previewChecked).to.equal(true);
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
