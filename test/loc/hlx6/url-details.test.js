import { expect } from '@esm-bundle/chai';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';
import { getAemDetails } from '../../../nx/blocks/loc/views/url-details/index.js';
import { getSource } from '../../../nx/blocks/loc/utils/source.js';
import {
  AEM_API, calls, installFetch, makeSite, restoreFetch, waitFor,
} from './mock-fetch.js';

const STATUS = {
  preview: { lastModified: 'Thu, 08 Oct 2026 10:00:00 GMT' },
  live: {},
};

describe('loc url details', () => {
  beforeEach(() => installFetch(() => new Response(JSON.stringify(STATUS), { status: 200 })));
  afterEach(() => restoreFetch());

  it('reads the status from api.aem.live on Helix 6', async () => {
    const { org, site } = makeSite({ hlx6: true });
    const details = await getAemDetails({ path: `/${org}/${site}/en/index` });
    expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/status/en/`);
    expect(details.publish).to.equal('Never');
    expect(details.preview).to.not.equal('Never');
  });

  it('keeps admin.hlx.page for legacy sites', async () => {
    const { org, site } = makeSite();
    await getAemDetails({ path: `/${org}/${site}/en/page` });
    expect(calls[0].url).to.equal(`${HLX_ADMIN}/status/${org}/${site}/main/en/page`);
  });

  it('reads legacy statuses at most 2.5 times a second, as main does', async () => {
    const starts = [];
    restoreFetch();
    installFetch(() => {
      starts.push(performance.now());
      return new Response(JSON.stringify(STATUS), { status: 200 });
    });
    const { org, site } = makeSite();
    const paths = [0, 1, 2].map((i) => `/${org}/${site}/en/page-${i}`);
    await Promise.all(paths.map((path) => getAemDetails({ path })));
    const gaps = starts.slice(1).map((start, i) => start - starts[i]);
    expect(Math.min(...gaps)).to.be.at.least(390);
  });

  it('reads the legacy status when the site check fails, as main does', async () => {
    const { org, site } = makeSite({ pingFails: true });
    const details = await getAemDetails({ path: `/${org}/${site}/en/page` });
    expect(calls[0].url).to.equal(`${HLX_ADMIN}/status/${org}/${site}/main/en/page`);
    expect(details.publish).to.equal('Never');
  });
});

describe('loc url details cancellation', () => {
  const isStatus = (call) => call.url.includes('/status/');

  beforeEach(() => installFetch((call) => {
    if (!isStatus(call)) return new Response('<p>page</p>', { status: 200 });
    return new Promise((resolve, reject) => {
      const respond = () => resolve(new Response(JSON.stringify(STATUS), { status: 200 }));
      const timer = setTimeout(respond, 5000);
      call.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(call.signal.reason);
      });
    });
  }));
  afterEach(() => restoreFetch());

  it('frees the site slots when the caller aborts its Helix 6 status reads', async function frees() {
    this.timeout(10000);
    const { org, site } = makeSite({ hlx6: true });
    const controllers = [0, 1, 2, 3].map(() => new AbortController());
    const details = controllers.map(({ signal }, i) => getAemDetails({
      path: `/${org}/${site}/en/page-${i}`, signal,
    }).catch((e) => e));
    await waitFor(() => calls.filter(isStatus).length === 4);
    controllers.forEach((controller) => controller.abort());
    const abortedAt = Date.now();
    const resp = await getSource(`/${org}/${site}/en/index.html`);
    const waited = Date.now() - abortedAt;
    const results = await Promise.all(details);
    expect(resp.status).to.equal(200);
    expect(waited).to.be.below(1000);
    expect(results.map((e) => e.name)).to.deep.equal(['AbortError', 'AbortError', 'AbortError', 'AbortError']);
  });
});
