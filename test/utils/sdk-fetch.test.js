import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import sdk from '../../nx/utils/sdk.js';

const SOURCE_AUTHORIZATION = 'x-content-source-authorization';

describe('SDK daFetch', () => {
  let channel;
  let daFetch;
  let fetchStub;

  before(async () => {
    channel = new MessageChannel();
    window.dispatchEvent(new MessageEvent('message', {
      data: { ready: true, token: 'test-token' },
      ports: [channel.port2],
    }));
    ({ actions: { daFetch } } = await sdk);
  });

  after(() => {
    channel.port1.close();
    channel.port2.close();
  });

  beforeEach(() => {
    fetchStub = sinon.stub(window, 'fetch').callsFake(async () => new Response(null, {
      headers: { 'x-da-actions': 'source=read,write' },
    }));
  });

  afterEach(() => sinon.restore());

  function sentRequest() {
    return new Request(...fetchStub.lastCall.args);
  }

  it('authenticates DA and AEM services and preserves DA permissions', async () => {
    const origins = [
      'https://admin.da.live',
      'https://stage-admin.da.live',
      'https://admin.da.page',
      'https://stage-admin.da.page',
      'https://content.da.live',
      'https://stage-content.da.live',
      'https://api.aem.live',
      'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev',
    ];
    await Promise.all(origins.map((origin) => daFetch(`${origin}/`)));
    expect(fetchStub.callCount).to.equal(origins.length);
    fetchStub.args.forEach((args) => {
      const { headers } = new Request(...args);
      expect(headers.get('authorization')).to.equal('Bearer test-token');
      expect(headers.has(SOURCE_AUTHORIZATION)).to.equal(false);
    });
    const resp = await daFetch('https://admin.da.live/');
    expect(resp.permissions).to.deep.equal(['read', 'write']);
  });

  it('never adds SDK credentials to an unapproved origin or nonlocal DA development URL', async () => {
    await daFetch('https://example.invalid/');
    expect(sentRequest().headers.has('authorization')).to.equal(false);
    await daFetch('http://localhost:8787/');
    expect(sentRequest().headers.has('authorization')).to.equal(false);
  });

  it('omits supplied credential headers on unapproved requests without mutating caller options', async () => {
    const headers = new Headers({
      Authorization: 'Bearer caller-test-token',
      [SOURCE_AUTHORIZATION]: 'Bearer caller-test-token',
      Accept: 'application/json',
    });
    const request = new Request('https://example.invalid/', { headers });
    await daFetch(request);
    expect(sentRequest().headers.has('authorization')).to.equal(false);
    expect(sentRequest().headers.has(SOURCE_AUTHORIZATION)).to.equal(false);
    expect(sentRequest().headers.get('accept')).to.equal('application/json');
    expect(request.headers.get('authorization')).to.equal('Bearer caller-test-token');
    expect(request.headers.get(SOURCE_AUTHORIZATION)).to.equal('Bearer caller-test-token');
  });

  it('sends both headers to AEM Admin without following redirects', async () => {
    const opts = { redirect: 'follow', headers: { Accept: 'application/json' } };
    await daFetch('https://admin.hlx.page/preview/org/site/main/page', opts);
    const { headers, redirect } = sentRequest();
    expect(headers.get('authorization')).to.equal('Bearer test-token');
    expect(headers.get(SOURCE_AUTHORIZATION)).to.equal('Bearer test-token');
    expect(redirect).to.equal('error');
    expect(opts).to.deep.equal({ redirect: 'follow', headers: { Accept: 'application/json' } });
  });

  it('returns a failure response without fetching an invalid destination', async () => {
    const resp = await daFetch('https://');
    expect(resp.ok).to.equal(false);
    expect(fetchStub.called).to.equal(false);
  });
});
