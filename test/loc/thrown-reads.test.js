import { expect } from '@esm-bundle/chai';
import { rolloutLang } from '../../nx/blocks/loc/views/rollout/index.js';
import '../../nx/blocks/loc/views/validate/validate.js';
import {
  calls, installFetch, makeSite, restoreFetch,
} from './hlx6/mock-fetch.js';

const message = 'Failed to fetch';

const throwRead = () => { throw new TypeError(message); };

const brokenBody = () => new Response(new ReadableStream({
  start(controller) { controller.error(new TypeError(message)); },
}), { status: 200 });

const failPageReads = (page = throwRead) => installFetch(({ method }) => (method === 'GET'
  ? page()
  : new Response('', { status: 200 })));

const writes = () => calls.filter(({ method }) => method !== 'GET');

describe('loc reads that throw', () => {
  let org;
  let site;

  const rollout = (lang) => rolloutLang({
    org,
    site,
    title: 'Proj',
    options: { 'source.language': { location: '/en' }, 'rollout.conflict.behavior': 'overwrite' },
    lang,
    urls: [{ suppliedPath: '/en/page' }],
    actions: { requestUpdate: () => {} },
  });

  beforeEach(() => {
    ({ org, site } = makeSite());
  });

  afterEach(() => restoreFetch());

  it('stops a rollout before writing anything', async () => {
    failPageReads();
    const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: {} };
    const result = await rollout(lang);
    expect(result.aborted).to.equal(true);
    expect(result.errors[0].error).to.include(message);
    expect(writes()).to.deep.equal([]);
  });

  it('stops a rollout and resets its status when a page body breaks', async () => {
    failPageReads(brokenBody);
    const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: { status: 'not started' } };
    const result = await rollout(lang);
    expect(result.aborted).to.equal(true);
    expect(result.errors[0].error).to.equal(`Error fetching content from /${org}/${site}/en/page.html - ${message}`);
    expect(lang.rollout.status).to.equal('not started');
    expect(writes()).to.deep.equal([]);
  });

  it('marks the page as failed in validate when its body breaks', async () => {
    failPageReads(brokenBody);
    const Validate = customElements.get('nx-loc-validate');
    const url = new URL(`https://main--${site}--${org}.aem.page/en/page`);
    const ctx = {
      _org: org,
      _site: site,
      _urls: [url],
      getOriginMatches: async () => [],
      checkUrl: Validate.prototype.checkUrl,
      findFragments: async () => {},
      requestUpdate: () => {},
      updateSourceMessage: async () => {},
    };
    await Validate.prototype.checkUrls.call(ctx);
    expect(url.status).to.equal(`error - ${message}`);
    expect(url.checked).to.equal(false);
  });
});
