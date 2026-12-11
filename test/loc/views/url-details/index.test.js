import { expect } from '@esm-bundle/chai';
import { getAemDetails } from '../../../../nx/blocks/loc/views/url-details/index.js';

const imsPath = '../../../../nx2/utils/ims.js';
const { resetMockIms } = await import(imsPath);

let origFetch;

describe('getAemDetails', () => {
  beforeEach(() => {
    resetMockIms();
    origFetch = window.fetch;
  });

  afterEach(() => {
    window.fetch = origFetch;
  });

  it('returns Never for pages with no preview or publish date', async () => {
    let requested;
    window.fetch = async (url) => {
      requested = url;
      return new Response(JSON.stringify({ preview: {}, live: {} }), { status: 200 });
    };
    const details = await getAemDetails({ path: '/org/site-a/fr/page' });
    expect(requested).to.equal('https://admin.hlx.page/status/org/site-a/main/fr/page');
    expect(details).to.deep.equal({ preview: 'Never', publish: 'Never' });
  });

  it('returns Unknown when the status request fails', async () => {
    window.fetch = async () => new Response('', { status: 500 });
    const details = await getAemDetails({ path: '/org/site-b/fr/page' });
    expect(details).to.deep.equal({ preview: 'Unknown', publish: 'Unknown' });
  });

  it('rejects without fetching when the signal is already aborted', async () => {
    let calls = 0;
    window.fetch = async () => {
      calls += 1;
      return new Response('{}', { status: 200 });
    };
    const controller = new AbortController();
    controller.abort();
    let error;
    try {
      await getAemDetails({ path: '/org/site-c/fr/page', signal: controller.signal });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(calls).to.equal(0);
  });
});
