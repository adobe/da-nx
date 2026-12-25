import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { workerDaFetch, workerFetchWithAuth } from '../../../nx/blocks/media-library/indexing/worker/fetch.js';

const STATUS_URL = 'https://admin.hlx.page/status/org/site/main/page';

describe('worker fetch', () => {
  let fetchStub;

  beforeEach(() => {
    fetchStub = sinon.stub(window, 'fetch').resolves(new Response(null, { status: 200 }));
  });

  afterEach(() => {
    fetchStub.restore();
  });

  it('workerDaFetch does not add x-content-source-authorization for admin.hlx.page', async () => {
    await workerDaFetch(STATUS_URL, 'test-token');
    const [, opts] = fetchStub.firstCall.args;
    expect(opts.headers['x-content-source-authorization']).to.be.undefined;
    expect(opts.headers.Authorization).to.equal('Bearer test-token');
  });

  it('workerFetchWithAuth does not add x-content-source-authorization for admin.hlx.page', async () => {
    await workerFetchWithAuth(STATUS_URL, 'test-token');
    const [, opts] = fetchStub.firstCall.args;
    expect(opts.headers['x-content-source-authorization']).to.be.undefined;
    expect(opts.headers.Authorization).to.equal('Bearer test-token');
  });
});
