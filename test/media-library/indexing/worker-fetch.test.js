import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  saveIndexChunks,
  saveIndexMeta,
  loadMultiSheet,
  loadSheetMeta,
  streamLog,
} from '../../../nx/blocks/media-library/indexing/worker/fetch.js';
import { AEM_API_ORIGIN } from '../../../nx/blocks/media-library/core/constants.js';

const DA = 'https://admin.da.live';
const BASE = '/org/site/.da/media-insights';

describe('worker source access', () => {
  let originalFetch;
  let calls;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    calls = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url: String(url), opts });
      if (String(url).endsWith('index-000.json')) {
        return new Response(JSON.stringify({ media: { data: [{ url: 'u' }] } }), { status: 200 });
      }
      if (String(url).endsWith('index-meta.json') && (opts.method || 'GET') === 'GET') {
        const meta = { data: [{ chunked: true, chunkCount: 1 }] };
        return new Response(JSON.stringify(meta), { status: 200 });
      }
      return new Response(null, { status: 201 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('saves Helix 6 index chunks as raw JSON to the source bus', async () => {
    const count = await saveIndexChunks(BASE, [{ url: 'u' }], 100, AEM_API_ORIGIN, 'tok', 'index-');

    expect(count).to.equal(1);
    const [write] = calls;
    expect(write.url).to.equal('https://api.aem.live/org/sites/site/source/.da/media-insights/index-000.json');
    expect(write.opts.method).to.equal('POST');
    expect(write.opts.headers['Content-Type']).to.equal('application/json');
    expect(write.opts.headers.Authorization).to.equal('Bearer tok');
    expect(write.opts.headers['x-content-source-authorization']).to.be.undefined;
    expect(JSON.parse(write.opts.body).media.data).to.deep.equal([{ url: 'u' }]);
  });

  it('saves Helix 6 index meta as raw JSON to the source bus', async () => {
    await saveIndexMeta({ chunked: true, chunkCount: 1 }, `${BASE}/index-meta.json`, AEM_API_ORIGIN, 'tok');

    const [write] = calls;
    expect(write.url).to.equal('https://api.aem.live/org/sites/site/source/.da/media-insights/index-meta.json');
    expect(write.opts.method).to.equal('POST');
    expect(JSON.parse(write.opts.body).data).to.deep.equal([{ chunked: true, chunkCount: 1 }]);
  });

  it('reads Helix 6 index files from the source bus', async () => {
    const meta = await loadSheetMeta(`${BASE}/index-meta.json`, AEM_API_ORIGIN, 'tok');
    const media = await loadMultiSheet(`${BASE}/index-000.json`, 'media', AEM_API_ORIGIN, 'tok');

    expect(meta).to.deep.equal({ chunked: true, chunkCount: 1 });
    expect(media).to.deep.equal([{ url: 'u' }]);
    expect(calls.map((c) => c.url)).to.deep.equal([
      'https://api.aem.live/org/sites/site/source/.da/media-insights/index-meta.json',
      'https://api.aem.live/org/sites/site/source/.da/media-insights/index-000.json',
    ]);
  });

  it('keeps legacy DA chunk saves as multipart PUT to the DA source route', async () => {
    await saveIndexChunks(BASE, [{ url: 'u' }], 100, DA, 'tok', 'index-');

    const [write] = calls;
    expect(write.url).to.equal('https://admin.da.live/source/org/site/.da/media-insights/index-000.json');
    expect(write.opts.method).to.equal('PUT');
    expect(write.opts.body).to.be.instanceOf(FormData);
    expect(write.opts.headers['x-content-source-authorization']).to.be.undefined;
  });
});

describe('worker source access on a busy site', () => {
  let originalFetch;
  let clock;
  let site = 0;
  const busyBase = () => {
    site += 1;
    return `/busy${site}/site/.da/media-insights`;
  };
  const whenSettled = async (run) => {
    const result = run().catch((e) => e);
    await clock.tickAsync(4 * 60000);
    return result;
  };

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
  });

  afterEach(() => {
    clock.restore();
    globalThis.fetch = originalFetch;
  });

  it('reports a busy meta read as a busy site, not as missing meta', async () => {
    const base = busyBase();
    const error = await whenSettled(() => loadSheetMeta(`${base}/index-meta.json`, AEM_API_ORIGIN, 'tok'));

    expect(error?.code).to.equal('RATE_LIMITED');
  });

  it('reports a busy index read as a busy site', async () => {
    const base = busyBase();
    const error = await whenSettled(() => loadMultiSheet(`${base}/index-000.json`, 'media', AEM_API_ORIGIN, 'tok'));

    expect(error?.code).to.equal('RATE_LIMITED');
  });

  it('reports a busy chunk save as a busy site', async () => {
    const base = busyBase();
    const error = await whenSettled(() => saveIndexChunks(base, [{ url: 'u' }], 100, AEM_API_ORIGIN, 'tok', 'index-'));

    expect(error?.code).to.equal('RATE_LIMITED');
  });

  it('reports a busy meta save as a busy site', async () => {
    const base = busyBase();
    const error = await whenSettled(() => saveIndexMeta({ chunked: true }, `${base}/index-meta.json`, AEM_API_ORIGIN, 'tok'));

    expect(error?.code).to.equal('RATE_LIMITED');
  });

  it('reports a busy log read as a busy site', async () => {
    const [, org] = busyBase().split('/');
    const busyFetch = sinon.stub(globalThis, 'fetch').callsFake(async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }));
    const error = await whenSettled(() => streamLog('log', org, 'site', 'main', null, 100, () => {}, 'tok', { sourceOrigin: AEM_API_ORIGIN }));

    expect(error?.code).to.equal('RATE_LIMITED');
    expect(busyFetch.callCount).to.equal(3);
  });
});

describe('worker streamLog', () => {
  const FROM = Date.parse('2024-01-15T10:30:00.000Z');
  let originalFetch;
  let calls;
  let pages;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    calls = [];
    pages = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url: new URL(url), opts });
      return new Response(JSON.stringify(pages.shift() || { entries: [] }), { status: 200 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads the Helix 6 logs from the AEM API', async () => {
    await streamLog('log', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: AEM_API_ORIGIN });
    await streamLog('medialog', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: AEM_API_ORIGIN });

    const [log, medialog] = calls;
    expect(log.url.origin + log.url.pathname).to.equal('https://api.aem.live/org/sites/site/log');
    expect(medialog.url.origin + medialog.url.pathname).to.equal('https://api.aem.live/org/sites/site/medialog');
    expect(log.opts.headers.Authorization).to.equal('Bearer tok');
    expect(log.opts.headers['x-content-source-authorization']).to.be.undefined;
  });

  it('keeps the legacy logs on admin.hlx.page', async () => {
    await streamLog('log', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: DA });
    await streamLog('medialog', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: DA });

    const [log, medialog] = calls;
    expect(log.url.origin + log.url.pathname).to.equal('https://admin.hlx.page/log/org/site/main');
    expect(medialog.url.origin + medialog.url.pathname).to.equal('https://admin.hlx.page/medialog/org/site/main/');
    expect(log.url.searchParams.get('limit')).to.equal('100');
    expect(log.url.searchParams.get('from')).to.equal('2024-01-15T10:30:00.000Z');
    expect(log.url.searchParams.has('to')).to.be.true;
    expect(log.url.searchParams.has('since')).to.be.false;
    expect(log.opts.headers.Authorization).to.equal('Bearer tok');
    expect(log.opts.headers['x-content-source-authorization']).to.equal('Bearer tok');
  });

  it('uses from=2015-01-01 and to=now for fullHistory mode', async () => {
    await streamLog('medialog', 'org', 'site', 'main', null, 100, () => {}, 'tok', { sourceOrigin: DA, fullHistory: true });

    const [{ url }] = calls;
    expect(url.searchParams.get('from')).to.equal('2015-01-01T00:00:00.000Z');
    expect(url.searchParams.has('to')).to.be.true;
    expect(url.searchParams.has('since')).to.be.false;
  });

  it('uses since=3650d when since is null without fullHistory', async () => {
    await streamLog('medialog', 'org', 'site', 'main', null, 100, () => {}, 'tok', { sourceOrigin: DA });

    const [{ url }] = calls;
    expect(url.searchParams.get('since')).to.equal('3650d');
    expect(url.searchParams.has('from')).to.be.false;
    expect(url.searchParams.has('to')).to.be.false;
  });

  it('follows Helix 6 pages by link and by token', async () => {
    const next = 'https://api.aem.live/org/sites/site/medialog?limit=100&nextToken=abc';
    pages = [
      { entries: [{ path: '/1' }], links: { next }, nextToken: 'abc' },
      { entries: [{ path: '/2' }], nextToken: 'def' },
      { entries: [{ path: '/3' }] },
    ];
    const chunks = [];

    await streamLog('medialog', 'org', 'site', 'main', FROM, 100, (entries) => chunks.push(entries), 'tok', { sourceOrigin: AEM_API_ORIGIN });

    expect(calls[1].url.href).to.equal(next);
    expect(calls[2].url.origin + calls[2].url.pathname).to.equal('https://api.aem.live/org/sites/site/medialog');
    expect(calls[2].url.searchParams.get('nextToken')).to.equal('def');
    expect(chunks).to.deep.equal([[{ path: '/1' }], [{ path: '/2' }], [{ path: '/3' }]]);
  });

  it('retries a 401 with a fresh IMS token', async () => {
    const answerRefresh = ({ data }) => {
      if (data?.type !== 'token-refresh') return;
      const { requestId, tokenType } = data;
      window.postMessage({ type: 'token-refresh-response', requestId, token: `fresh-${tokenType}` });
    };
    window.addEventListener('message', answerRefresh);
    globalThis.fetch = async (url, opts) => {
      calls.push(opts.headers.Authorization);
      const status = calls.length === 1 ? 401 : 200;
      return new Response(JSON.stringify({ entries: [] }), { status });
    };

    try {
      await streamLog('log', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: AEM_API_ORIGIN });
    } finally {
      window.removeEventListener('message', answerRefresh);
    }

    expect(calls).to.deep.equal(['Bearer tok', 'Bearer fresh-ims']);
  });

  it('rejects when a later page fails', async () => {
    const next = 'https://api.aem.live/org/sites/site/log?nextToken=abc';
    globalThis.fetch = async (url) => (url === next
      ? new Response(null, { status: 503 })
      : new Response(JSON.stringify({ entries: [], links: { next } })));

    const error = await streamLog('log', 'org', 'site', 'main', FROM, 100, () => {}, 'tok', { sourceOrigin: AEM_API_ORIGIN })
      .catch((e) => e);

    expect(error?.status).to.equal(503);
  });
});
