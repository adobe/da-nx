import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { render } from 'da-lit';
import { setImsDetails } from '../../../../nx/utils/daFetch.js';
import '../../../../nx/blocks/loc/views/rollout/rollout.js';
import { getBlockHashes } from '../../../../nx/public/loc/regional-diff.js';

const SMART_SITE = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'smart-overwrite' }] } };
const SOURCE = '<body><header></header><main><div><h1>Fedex Netherlands</h1></div></main><footer></footer></body>';

describe('nx-loc-rollout partial rollout', () => {
  let originalFetch;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method && opts.method !== 'GET') {
        const ok = !url.includes('/en-to/');
        return {
          ok, status: ok ? 200 : 400, headers, text: async () => '',
        };
      }
      if (url.includes('/langstore/en/')) return { ok: true, status: 200, headers, text: async () => SOURCE };
      return { ok: false, status: 404, headers, text: async () => '' };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  it('persists successful destinations and leaves the language retryable', async () => {
    const lang = {
      code: 'en',
      name: 'English',
      location: '/langstore/en',
      locales: [{ code: '/en-nl' }, { code: '/en-to' }],
      rollout: { status: 'not started' },
    };
    const el = document.createElement('nx-loc-rollout');
    el.project = {
      org: 'org',
      site: 'site',
      title: 'Proj',
      options: { 'source.language': { location: '/' }, 'rollout.conflict.behavior': 'overwrite' },
      urls: [{ suppliedPath: '/page' }],
    };
    el._langs = [lang];
    const actions = [];
    el.addEventListener('action', (e) => actions.push(e.detail.data));

    await el.handleRolloutLang(lang);

    expect(el._errors).to.have.length(1);
    expect(el._errors[0].error).to.include('/org/site/en-to/page.html');
    expect(lang.rollout).to.deep.equal({ status: 'not started', saved: 1 });
    expect(actions).to.have.length(1);
    expect(actions[0].langs[0].locales.map((locale) => locale.saved)).to.deep.equal([1, 0]);
  });
});

describe('nx-loc-rollout smart overwrite', () => {
  let originalFetch;
  const DEST_PAGE = '<body><header></header><main><div><h1>Fedex Netherlands</h1><p>Local</p></div></main><footer></footer></body>';
  let destPages;
  let sourcePage;
  let siteConfig;

  beforeEach(() => {
    setImsDetails('test-token');
    destPages = { '/en-nl/page.html': DEST_PAGE };
    sourcePage = SOURCE;
    siteConfig = undefined;
    originalFetch = globalThis.fetch;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method && opts.method !== 'GET') return { ok: true, status: 200, headers, json: async () => ({}), text: async () => '' };
      if (url.endsWith('/source/org/smart/.da/translate.json')) {
        return { ok: true, status: 200, headers, json: async () => SMART_SITE };
      }
      if (siteConfig && url.endsWith('/source/org/optin/.da/translate.json')) {
        return { ok: true, status: 200, headers, json: async () => siteConfig };
      }
      if (sourcePage && url.includes('/langstore/en/')) return { ok: true, status: 200, headers, text: async () => sourcePage };
      const dest = Object.keys(destPages).find((path) => url.endsWith(path));
      if (dest) return { ok: true, status: 200, headers, text: async () => destPages[dest] };
      return { ok: false, status: 404, headers, text: async () => '' };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  it('merges like today on the first smart rollout and records the baseline', async () => {
    const lang = {
      code: 'en',
      name: 'English',
      location: '/langstore/en',
      locales: [{ code: '/en-nl' }],
      rollout: { status: 'not started' },
    };
    const el = document.createElement('nx-loc-rollout');
    el.project = {
      org: 'org',
      site: 'smart',
      title: 'Proj',
      options: { 'source.language': { location: '/' }, 'rollout.conflict.behavior': 'smart-overwrite' },
      urls: [{ suppliedPath: '/page' }],
    };
    el._langs = [lang];

    await el.handleRolloutLang(lang);

    expect(el._errors).to.be.undefined;
    expect(lang.rollout).to.deep.equal({ status: 'complete', saved: 1 });
    expect(lang.locales[0]).to.not.have.property('skipped');
    const posts = globalThis.fetch.getCalls()
      .filter(({ args }) => args[1]?.method === 'POST' && args[0].includes('/source/org/smart/en-nl/page.html'));
    const body = await posts[0].args[1].body.get('data').text();
    expect(body).to.include('rolloutbase');
    expect(body).to.include('da-diff');
  });

  // The Loc app's engine caches site config, so opted-in tests use their own site.
  const OPTED_IN = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'merge, smart-overwrite' }] } };
  const newLang = () => ({
    code: 'en',
    name: 'English',
    location: '/langstore/en',
    locales: [{ code: '/en-nl' }],
    rollout: { status: 'not started' },
  });
  const newRollout = (behavior, lang) => {
    const el = document.createElement('nx-loc-rollout');
    el.project = {
      org: 'org',
      site: 'optin',
      title: 'Proj',
      options: { 'source.language': { location: '/' }, 'rollout.conflict.behavior': behavior },
      urls: [{ suppliedPath: '/page' }],
    };
    el._langs = [lang];
    return el;
  };
  const posts = (path) => globalThis.fetch.getCalls()
    .filter(({ args }) => args[1]?.method === 'POST' && args[0].includes(path));
  const postedPage = (call) => call.args[1].body.get('data').text();

  it('marks locale pages in sync after a dry run, hashing the raw source', async () => {
    siteConfig = OPTED_IN;
    sourcePage = '<body><header></header><main><div><h1>Fedex {{country}}</h1></div></main><footer></footer></body>';
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    expect(el.canMarkInSync).to.be.true;

    await el.handleMarkInSync(lang, true);
    expect(lang.sync).to.include({ status: 'checked', 'to-mark': 1, differences: 2 });
    expect(lang.sync.locales['/en-nl']).to.include({ 'to-mark': 1 });
    expect(lang.locales[0]).to.not.have.property('sync');
    expect(posts('/source/org/optin/en-nl/page.html')).to.have.length(0);

    await el.handleMarkInSync(lang, false);
    expect(lang.sync).to.include({ status: 'marked', marked: 1 });
    const body = await postedPage(posts('/source/org/optin/en-nl/page.html')[0]);
    expect(body).to.include('<h1>Fedex Netherlands</h1><p>Local</p>');
    const filled = document.implementation.createHTMLDocument();
    filled.body.innerHTML = '<main><div><h1>Fedex {{country}}</h1></div></main>';
    const hashes = await getBlockHashes({ doc: filled, site: 'site', config: {} });
    expect(body).to.include(`/org/optin/en-nl/page.html|${hashes.join(',')}`);
    const versions = posts('/versionsource/org/optin/en-nl/page.html');
    expect(JSON.parse(versions[0].args[1].body).label).to.equal('Sync point set');
  });

  it('does not start a rollout while marking in sync', async () => {
    const lang = { ...newLang(), sync: { status: 'marking' } };
    const el = newRollout('smart-overwrite', lang);
    el._sortedLangs = [lang];
    const reads = globalThis.fetch.callCount;
    await el.handleRolloutLang(lang);
    await el.handleMarkInSync(lang, true);
    expect(globalThis.fetch.callCount).to.equal(reads);
    expect(lang.rollout.status).to.equal('not started');
  });

  it('keeps rolling out a group after one language fails validation', async () => {
    siteConfig = OPTED_IN;
    const bad = { ...newLang(), code: 'xx', name: 'Broken', location: '/langstore/xx' };
    const good = newLang();
    const el = newRollout('merge', good);
    el._langs = [bad, good];
    el._sortedLangs = [bad, good];
    await el.handleRolloutGroup({ langs: [bad, good] });
    expect(good.rollout.status).to.equal('complete');
  });

  it('keeps both rollout errors and clears only the language that succeeds on retry', async () => {
    const english = newLang();
    const french = { ...newLang(), code: 'fr', name: 'French', location: '/langstore/fr' };
    const el = newRollout('merge', english);
    el._langs = [english, french];
    el._sortedLangs = el._langs;
    sourcePage = undefined;

    await el.handleRolloutGroup({ langs: [english, french] });

    expect(el._errors.map(({ error }) => error)).to.have.lengthOf(2);
    expect(el._errors[0].error).to.include('/langstore/en/');
    expect(el._errors[1].error).to.include('/langstore/fr/');

    sourcePage = SOURCE;
    await el.handleRolloutLang(english);

    expect(english.rollout.status).to.equal('complete');
    expect(el._errors).to.have.lengthOf(1);
    expect(el._errors[0].error).to.include('/langstore/fr/');
  });

  it('recovers when reading the language pages fails', async () => {
    siteConfig = OPTED_IN;
    sourcePage = undefined;
    const fetchStub = globalThis.fetch;
    globalThis.fetch = sinon.stub().callsFake((url, opts) => (url.includes('/langstore/en/')
      ? Promise.reject(new Error('network')) : fetchStub(url, opts)));
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleMarkInSync(lang, true);
    expect(lang).to.not.have.property('sync');
    expect(el._message.type).to.equal('error');
  });

  it('clears mark in sync counts when the language is rolled out', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleMarkInSync(lang, true);
    expect(lang.sync.status).to.equal('checked');
    await el.handleRolloutLang(lang);
    expect(lang).to.not.have.property('sync');
  });

  it('confirms the source content the dry run checked', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleMarkInSync(lang, true);
    sourcePage = '<body><header></header><main><div><h1>Changed Netherlands</h1></div></main><footer></footer></body>';
    await el.handleMarkInSync(lang, false);
    const body = await postedPage(posts('/source/org/optin/en-nl/page.html')[0]);
    const checked = document.implementation.createHTMLDocument();
    checked.body.innerHTML = '<main><div><h1>Fedex Netherlands</h1></div></main>';
    const hashes = await getBlockHashes({ doc: checked, site: 'site', config: {} });
    expect(body).to.include(`/org/optin/en-nl/page.html|${hashes.join(',')}`);
  });

  it('does not save mark in sync state with the project', async () => {
    siteConfig = OPTED_IN;
    const checked = newLang();
    const other = { ...newLang(), code: 'de', name: 'German', rollout: { status: 'not started' } };
    const el = newRollout('smart-overwrite', checked);
    el._langs = [checked, other];
    await el.handleMarkInSync(checked, true);
    let saved;
    el.addEventListener('action', (e) => { saved = e.detail.data.langs; });
    await el.handleRolloutLang(other);
    expect(saved.every((lang) => !('sync' in lang))).to.be.true;
    expect(checked.sync.status).to.equal('checked');
  });

  it('keeps set sync point errors next to rollout errors', async () => {
    siteConfig = OPTED_IN;
    const english = newLang();
    const french = { ...newLang(), code: 'fr', name: 'French', location: '/langstore/fr' };
    const el = newRollout('smart-overwrite', english);
    el._langs = [english, french];
    el._sortedLangs = el._langs;
    const listed = () => el._errors?.map(({ error }) => error) ?? [];

    await el.handleRolloutLang(french);
    sourcePage = '<body><main><div><p da-diff-added="">Pending</p></div></main></body>';
    await el.handleMarkInSync(english, true);

    expect(listed()).to.have.lengthOf(2);
    expect(listed()[0]).to.include('/langstore/fr/');
    expect(listed()[1]).to.include('has unmerged changes');

    await el.handleRolloutLang(french);

    expect(listed()).to.have.lengthOf(2);
    expect(listed().some((error) => error.includes('has unmerged changes'))).to.be.true;

    sourcePage = SOURCE;
    await el.handleMarkInSync(english, true);

    expect(listed()).to.have.lengthOf(1);
    expect(listed()[0]).to.include('/langstore/fr/');
  });

  it('marks pages even when a sheet in the project cannot be read', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    el.project.urls = [{ suppliedPath: '/page' }, { suppliedPath: '/missing.json' }];
    const fetchStub = globalThis.fetch;
    globalThis.fetch = sinon.stub().callsFake((url, opts) => (url.endsWith('/missing.json')
      ? Promise.resolve({ ok: false, status: 404, headers: new Headers(), text: async () => '' })
      : fetchStub(url, opts)));
    await el.handleMarkInSync(lang, true);
    expect(el._errors).to.be.undefined;
    expect(lang.sync).to.include({ status: 'checked', 'to-mark': 1, sheet: 1 });
  });

  it('only offers mark in sync for smart-overwrite projects', () => {
    expect(newRollout('merge', newLang()).canMarkInSync).to.be.false;
  });

  const renderLocales = (el, lang) => {
    el._urls = el.project.urls;
    const container = document.createElement('div');
    render(el.renderLocales(lang.rollout, lang.locales), container);
    return container;
  };

  it('lists pages that need review per locale, each linking to the editor', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleRolloutLang(lang);
    expect(lang.locales[0].review).to.deep.equal(['/org/optin/en-nl/page.html']);
    expect(lang.locales[0]).to.not.have.property('unchanged');
    const container = renderLocales(el, lang);
    expect(container.querySelector('.skipped-count').textContent).to.equal('1 needs review');
    const link = container.querySelector('.review-list a');
    expect(link.getAttribute('href')).to.equal('https://da.live/edit#/org/optin/en-nl/page');
    expect(link.getAttribute('target')).to.equal('_blank');
    expect(link.textContent).to.equal('/en-nl/page');
  });

  it('lists pages where upstream removed an edited block or reordered blocks, each linking to the editor', async () => {
    siteConfig = OPTED_IN;
    const synced = document.implementation.createHTMLDocument();
    synced.body.innerHTML = '<main><div><h1>Fedex Netherlands</h1><p>B</p><p>C</p></div></main>';
    const base = await getBlockHashes({ doc: synced, site: 'site', config: {} });
    const row = `<div class="da-metadata"><div><div>rolloutbase</div><div>/org/optin/en-nl/page.html|${base.join(',')}</div></div></div>`;
    destPages['/en-nl/page.html'] = `<body><header></header><main><div><h1>Fedex Netherlands</h1><p>B local</p><p>C</p></div></main>${row}<footer></footer></body>`;
    sourcePage = '<body><header></header><main><div><h1>Fedex Netherlands</h1><p>C</p></div></main><footer></footer></body>';
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleRolloutLang(lang);
    expect(lang.locales[0].removedUpstream).to.deep.equal(['/org/optin/en-nl/page.html']);
    expect(lang.locales[0]).to.not.have.property('review');
    lang.locales[0].reordered = ['/org/optin/en-nl/other.html'];
    const container = renderLocales(el, lang);
    expect(container.querySelector('.skipped-count').textContent).to.equal('1 skipped (localized)');
    const notes = [...container.querySelectorAll('.review-note')].map((note) => note.textContent);
    expect(notes).to.deep.equal([
      'Upstream removed a block these pages edited (local version kept):',
      'Upstream reordered blocks on these pages (some moves not applied):',
    ]);
    const links = [...container.querySelectorAll('.review-list a')].map((link) => link.getAttribute('href'));
    expect(links).to.deep.equal(['https://da.live/edit#/org/optin/en-nl/page', 'https://da.live/edit#/org/optin/en-nl/other']);
  });

  it('lists pages where a rollout kept the page order for an upstream move', async () => {
    siteConfig = OPTED_IN;
    const synced = document.implementation.createHTMLDocument();
    synced.body.innerHTML = '<main><div><h1>Fedex Netherlands</h1><p>B</p><p>C</p><p>D</p></div></main>';
    const base = await getBlockHashes({ doc: synced, site: 'site', config: {} });
    const row = `<div class="da-metadata"><div><div>rolloutbase</div><div>/org/optin/en-nl/page.html|${base.join(',')}</div></div></div>`;
    destPages['/en-nl/page.html'] = `<body><header></header><main><div><h1>Fedex Netherlands</h1><p>B</p><p>C</p><p>D local</p></div></main>${row}<footer></footer></body>`;
    sourcePage = '<body><header></header><main><div><h1>Fedex Netherlands</h1><p>D</p><p>B</p><p>C</p></div></main><footer></footer></body>';
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleRolloutLang(lang);
    expect(lang.locales[0].reordered).to.deep.equal(['/org/optin/en-nl/page.html']);
  });

  it('lists source pages that left a locale without a sync point, each linking to the editor', async () => {
    siteConfig = OPTED_IN;
    sourcePage = '<body><header></header><main><div><h1>Fedex Netherlands</h1></div>Loose</main><footer></footer></body>';
    const lang = newLang();
    const el = newRollout('merge', lang);
    await el.handleRolloutLang(lang);
    expect(lang.locales[0].noSync).to.deep.equal(['/org/optin/langstore/en/page.html']);
    const container = renderLocales(el, lang);
    expect(container.querySelector('.skipped-count').textContent).to.equal('1 without sync point');
    const link = container.querySelector('.review-list a');
    expect(link.getAttribute('href')).to.equal('https://da.live/edit#/org/optin/langstore/en/page');
    expect(link.textContent).to.equal('/langstore/en/page');
  });

  it('counts unchanged pages and replaces the previous rollout report', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    const el = newRollout('smart-overwrite', lang);
    await el.handleRolloutLang(lang);
    const reviewed = await postedPage(posts('/source/org/optin/en-nl/page.html')[0]);
    destPages['/en-nl/page.html'] = reviewed
      .replace(/<da-diff-deleted>[\s\S]*?<\/da-diff-deleted>/g, '')
      .replaceAll(' da-diff-added=""', '');
    await el.handleRolloutLang(lang);
    expect(lang.locales[0].unchanged).to.equal(1);
    expect(lang.locales[0]).to.not.have.property('review');
    const container = renderLocales(el, lang);
    expect(container.querySelector('.skipped-count').textContent).to.equal('1 unchanged');
    expect(container.querySelector('.review-list')).to.be.null;
  });

  ['not started', 'complete'].forEach((status) => {
    it(`returns a refused language to ${status} without saving the project`, async () => {
      siteConfig = OPTED_IN;
      sourcePage = '<body><main><div><p da-diff-added="">Pending</p></div></main></body>';
      const lang = { ...newLang(), rollout: { status } };
      const el = newRollout('smart-overwrite', lang);
      el._sortedLangs = [lang];
      let saved = false;
      el.addEventListener('action', () => { saved = true; });
      await el.handleRolloutLang(lang);
      expect(lang.rollout.status).to.equal(status);
      expect(el._errors[0].error).to.include('has unmerged changes');
      expect(el.anyRollout).to.be.false;
      expect(saved).to.be.false;
      expect(posts('/source/org/optin/en-nl/page.html')).to.have.length(0);
    });
  });

  ['merge', 'overwrite'].forEach((behavior) => {
    it(`copies placeholder tokens unchanged on ${behavior} rollouts`, async () => {
      siteConfig = OPTED_IN;
      sourcePage = '<body><header></header><main><div><h1>Fedex {{country}}</h1></div></main><footer></footer></body>';
      const fetchStub = globalThis.fetch;
      const placeholders = {
        ':names': ['en-nl'],
        ':type': 'multi-sheet',
        'en-nl': {
          total: 1, offset: 0, limit: 1, data: [{ key: 'country', value: 'Netherlands' }],
        },
      };
      const configResponse = {
        ok: true, status: 200, headers: new Headers(), json: async () => placeholders,
      };
      globalThis.fetch = sinon.stub().callsFake((url, opts) => (url.endsWith('/.da/rollout-placeholders.json')
        ? Promise.resolve(configResponse)
        : fetchStub(url, opts)));
      const lang = newLang();
      await newRollout(behavior, lang).handleRolloutLang(lang);
      const configReads = globalThis.fetch.getCalls()
        .filter(({ args }) => args[0].endsWith('/.da/rollout-placeholders.json'));
      expect(configReads).to.have.length(0);
      const body = await postedPage(fetchStub.getCalls()
        .find(({ args }) => args[1]?.method === 'POST' && args[0].includes('/source/org/optin/en-nl/page.html')));
      expect(body).to.include('Fedex {{country}}</h1>');
      const raw = document.implementation.createHTMLDocument();
      raw.body.innerHTML = '<main><div><h1>Fedex {{country}}</h1></div></main>';
      const hashes = await getBlockHashes({ doc: raw, site: 'site', config: {} });
      expect(body).to.include(`/org/optin/en-nl/page.html|${hashes.join(',')}`);
      if (behavior === 'merge') expect(body).to.include('da-diff');
    });
  });

  it('records the baseline on a plain merge rollout on an opted-in site', async () => {
    siteConfig = OPTED_IN;
    const lang = newLang();
    await newRollout('merge', lang).handleRolloutLang(lang);
    const body = await postedPage(posts('/source/org/optin/en-nl/page.html')[0]);
    expect(body).to.include('da-diff');
    const filled = document.implementation.createHTMLDocument();
    filled.body.innerHTML = '<main><div><h1>Fedex Netherlands</h1></div></main>';
    const hashes = await getBlockHashes({ doc: filled, site: 'site', config: {} });
    expect(body).to.include(`<div>rolloutbase</div><div>/org/optin/en-nl/page.html|${hashes.join(',')}</div>`);
  });
});

describe('nx-loc-rollout smart overwrite skipped pages', () => {
  let originalFetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  it('reports skipped global changes per locale', async () => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    globalThis.fetch = sinon.stub().callsFake(async () => ({ ok: false, status: 404, text: async () => '' }));
    const baseDoc = document.implementation.createHTMLDocument();
    baseDoc.body.innerHTML = '<main><div><h1>Old</h1></div></main>';
    const base = await getBlockHashes({ doc: baseDoc, site: 'site', config: {} });
    const metadata = `<div class="da-metadata"><div><div>rolloutbase</div><div>/org/smart/en-nl/page.html|${base}</div></div></div>`;
    const pages = {
      '/en-nl/page.html': `<body><header></header><main><div><h1>Local</h1></div></main>${metadata}<footer></footer></body>`,
    };
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method && opts.method !== 'GET') return { ok: true, status: 200, headers, json: async () => ({}), text: async () => '' };
      if (url.endsWith('/source/org/smart/.da/translate.json')) {
        return { ok: true, status: 200, headers, json: async () => SMART_SITE };
      }
      if (url.includes('/langstore/en/')) return { ok: true, status: 200, headers, text: async () => SOURCE };
      const dest = Object.keys(pages).find((path) => url.endsWith(path));
      if (dest) return { ok: true, status: 200, headers, text: async () => pages[dest] };
      return { ok: false, status: 404, headers, text: async () => '' };
    });

    const lang = {
      code: 'en',
      name: 'English',
      location: '/langstore/en',
      locales: [{ code: '/en-nl' }],
      rollout: { status: 'not started' },
    };
    const el = document.createElement('nx-loc-rollout');
    el.project = {
      org: 'org',
      site: 'smart',
      title: 'Proj',
      options: { 'source.language': { location: '/' }, 'rollout.conflict.behavior': 'smart-overwrite' },
      urls: [{ suppliedPath: '/page' }, { suppliedPath: '/other' }],
    };
    el._langs = [lang];

    await el.handleRolloutLang(lang);

    expect(lang.rollout.saved).to.equal(2);
    expect(lang.locales[0].skipped).to.equal(1);

    el._urls = el.project.urls;
    const container = document.createElement('div');
    render(el.renderLocales(lang.rollout, lang.locales), container);
    expect(container.querySelector('.skipped-count').textContent).to.include('1 skipped (localized)');
  });
});
