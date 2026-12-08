import { expect } from '@esm-bundle/chai';
import { copy, DA_RETRY } from '../../../nx/blocks/loc/utils/utils.js';
import { rolloutLang } from '../../../nx/blocks/loc/views/rollout/index.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from './mock-fetch.js';

const DOC = '<body><header></header><main><div><p>Hello</p></div></main><footer></footer></body>';

const failFirst = (status) => {
  let count = 0;
  return () => {
    count += 1;
    return new Response(count === 1 ? '' : '{"config":{"data":[]}}', { status: count === 1 ? status : 200 });
  };
};

describe('loc on a legacy DA site', () => {
  const retryDefaults = { ...DA_RETRY };

  before(() => Object.assign(DA_RETRY, { baseDelayMs: 0, maxDelayMs: 0, maxRetryAfterMs: 0 }));
  after(() => Object.assign(DA_RETRY, retryDefaults));
  afterEach(() => restoreFetch());

  it('retries a copy save, as main does', async () => {
    const { org, site } = makeSite();
    const save = failFirst(503);
    installFetch(({ method, url }) => (method === 'POST' && url.startsWith(`${DA_ADMIN}/source/`)
      ? save()
      : new Response('', { status: 200 })));
    const url = { sourceContent: '{"a":1}', destination: `/${org}/${site}/de/sheet.json` };
    const resp = await copy.overwriteCopy(url, 'Proj');
    expect(resp.ok).to.equal(true);
    expect(url.status).to.equal('success');
    expect(calls.filter(({ method, url: href }) => method === 'POST' && href === `${DA_ADMIN}/source${url.destination}`))
      .to.have.length(2);
  });

  it('retries a copy config read, as main does', async () => {
    const { org, site } = makeSite();
    const read = failFirst(503);
    installFetch(({ url }) => (url === `${DA_ADMIN}/source/${org}/${site}/.da/translate.json`
      ? read()
      : new Response('', { status: 200 })));
    const url = { sourceContent: DOC, destination: `/${org}/${site}/de/page.html` };
    await copy.overwriteCopy(url, 'Proj', { recordBaseline: true });
    expect(url.status).to.equal('success');
    expect(calls.filter(({ url: href }) => href.endsWith(`/${site}/.da/translate.json`))).to.have.length(2);
  });

  it('names the reason when a rollout source read is rate limited', async () => {
    const { org, site } = makeSite();
    installFetch(({ method }) => new Response('', { status: method === 'GET' ? 429 : 200 }));
    const lang = {
      name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: {},
    };
    const result = await rolloutLang({
      org,
      site,
      title: 'Proj',
      options: { 'source.language': { location: '/en' }, 'rollout.conflict.behavior': 'overwrite' },
      lang,
      urls: [{ suppliedPath: '/en/page' }],
      actions: { requestUpdate: () => {} },
    });
    expect(result.errors.map(({ error }) => error)).to.deep.equal([
      `Error fetching content from /${org}/${site}/en/page.html - Too many requests, try again in a few minutes`,
    ]);
  });
});

describe('loc when the site check fails', () => {
  const retryDefaults = { ...DA_RETRY };

  before(() => Object.assign(DA_RETRY, { baseDelayMs: 0, maxDelayMs: 0, maxRetryAfterMs: 0 }));
  after(() => Object.assign(DA_RETRY, retryDefaults));
  afterEach(() => restoreFetch());

  it('saves a copied page to the DA admin with main\'s retries', async () => {
    const { org, site } = makeSite({ pingFails: true });
    const save = failFirst(503);
    installFetch(({ method }) => (method === 'POST' ? save() : new Response(DOC, { status: 200 })));
    const url = { source: `/${org}/${site}/en/page.html`, destination: `/${org}/${site}/de/page.html` };
    const resp = await copy.overwriteCopy(url, 'Proj');
    expect(resp.ok).to.equal(true);
    expect(calls.filter(({ method, url: href }) => method === 'POST' && href === `${DA_ADMIN}/source${url.destination}`))
      .to.have.length(2);
    expect(calls.filter(({ url: href }) => href.startsWith(AEM_API))).to.deep.equal([]);
  });
});
