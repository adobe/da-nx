import { expect } from '@esm-bundle/chai';
import { rolloutLang } from '../../nx/blocks/loc/views/rollout/index.js';
import { loadProject } from '../../nx/blocks/loc/utils/utils.js';
import '../../nx/blocks/loc/views/validate/validate.js';

const message = 'Failed to fetch';

const brokenBody = () => new Response(new ReadableStream({
  start(controller) { controller.error(new TypeError(message)); },
}), { status: 200 });

describe('loc reads that throw', () => {
  let origFetch;
  let calls;

  const failPageReads = ({ page = () => { throw new TypeError(message); } } = {}) => {
    calls = [];
    window.fetch = async (url, opts = {}) => {
      const href = url.toString();
      const method = opts.method || 'GET';
      calls.push({ href, method });
      if (href.includes('/ping/')) return new Response('', { status: 200 });
      if (method === 'GET') return page();
      return new Response('', { status: 200 });
    };
  };

  const rollout = (lang) => rolloutLang({
    org: 'org',
    site: 'site',
    title: 'Proj',
    options: { 'source.language': { location: '/en' }, 'rollout.conflict.behavior': 'overwrite' },
    lang,
    urls: [{ suppliedPath: '/en/page' }],
    actions: { requestUpdate: () => {} },
  });

  beforeEach(() => {
    origFetch = window.fetch;
  });

  afterEach(() => {
    window.fetch = origFetch;
  });

  it('stops a rollout before writing anything', async () => {
    failPageReads();
    const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: {} };
    const result = await rollout(lang);
    expect(result.aborted).to.equal(true);
    expect(result.errors[0].error).to.include(message);
    expect(calls.filter(({ method }) => method !== 'GET')).to.deep.equal([]);
  });

  it('stops a rollout and resets its status when a page body breaks', async () => {
    failPageReads({ page: brokenBody });
    const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: { status: 'not started' } };
    const result = await rollout(lang);
    expect(result.aborted).to.equal(true);
    expect(result.errors[0].error).to.equal(`Error fetching content from /org/site/en/page.html - ${message}`);
    expect(lang.rollout.status).to.equal('not started');
    expect(calls.filter(({ method }) => method !== 'GET')).to.deep.equal([]);
  });

  it('marks the page as failed in validate when its body breaks', async () => {
    failPageReads({ page: brokenBody });
    const Validate = customElements.get('nx-loc-validate');
    const url = new URL('https://main--site--org.aem.page/en/page');
    const ctx = {
      _org: 'org',
      _site: 'site',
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

  it('reports an error when loading a project', async () => {
    failPageReads();
    const result = await loadProject({ path: '/org/site/.da/translation/active/1', updateDocTitle: false });
    expect(result).to.deep.equal({ message: { text: message } });
  });
});
