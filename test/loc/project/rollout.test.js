import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setImsDetails } from '../../../nx/utils/daFetch.js';
import '../../../nx/blocks/loc/project/views/rollout.js';

const SOURCE = '<body><header></header><main><div><h1>Fedex Netherlands</h1></div></main><footer></footer></body>';

describe('legacy nx-loc-rollout with copy errors', () => {
  let originalFetch;
  let posts;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    posts = [];
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method && opts.method !== 'GET') {
        posts.push(url);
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

  it('finishes the rollout in a retryable state', async () => {
    const lang = {
      name: 'English',
      location: '/langstore/en',
      locales: [{ code: '/en-nl' }, { code: '/en-to' }],
      rollout: { status: 'ready' },
    };
    const el = document.createElement('nx-loc-rollout');
    el.sitePath = '/org/site';
    el.title = 'Proj';
    el.conflictBehavior = 'overwrite';
    el.urls = [{ basePath: '/page.html' }];
    el.langs = [lang];
    el.state = { urls: [], langs: [lang] };

    await el.handleRolloutLang(lang);

    expect(lang.rolledOut).to.equal(1);
    expect(lang.rollout.status).to.equal('ready');
    expect(lang.errors).to.have.length(1);
    expect(lang.errors[0].destination).to.equal('/org/site/en-to/page.html');
    expect(lang.errors[0].error).to.equal('/org/site/en-to/page.html: Save failed (400)');
    expect(posts.some((url) => url.endsWith('/source/org/site/en-to/page.html'))).to.be.true;
    expect(el.canRollout(lang)).to.be.true;
  });
});

describe('legacy nx-loc-rollout on a smart-overwrite site', () => {
  let originalFetch;
  let bodies;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    bodies = {};
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method && opts.method !== 'GET') {
        if (opts.body?.get) bodies[url] = await opts.body.get('data').text();
        return { ok: true, status: 200, headers, text: async () => '' };
      }
      if (url.endsWith('/org/legacy/.da/translate.json')) {
        const config = { data: [{ key: 'rollout.conflict.behavior', value: 'merge, smart-overwrite' }] };
        return { ok: true, status: 200, headers, json: async () => ({ config }) };
      }
      if (url.includes('/langstore/en/')) return { ok: true, status: 200, headers, text: async () => SOURCE };
      return { ok: false, status: 404, headers, text: async () => '' };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  it('records the smart-overwrite baseline on plain rollouts', async () => {
    const lang = {
      name: 'English',
      location: '/langstore/en',
      locales: [{ code: '/en-nl' }],
      rollout: { status: 'ready' },
    };
    const el = document.createElement('nx-loc-rollout');
    el.sitePath = '/org/legacy';
    el.title = 'Proj';
    el.conflictBehavior = 'overwrite';
    el.urls = [{ basePath: '/page.html' }];
    el.langs = [lang];
    el.state = { urls: [], langs: [lang] };

    await el.handleRolloutLang(lang);

    const saved = Object.entries(bodies).find(([url]) => url.endsWith('/source/org/legacy/en-nl/page.html'))?.[1];
    expect(saved).to.include('<h1>Fedex Netherlands</h1>');
    expect(saved).to.include('<div>rolloutbase</div><div>/org/legacy/en-nl/page.html|');
  });
});
