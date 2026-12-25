import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { buildFullIndex } from '../../../nx/blocks/media-library/indexing/worker/full.js';
import { fetchPageMarkdown } from '../../../nx/blocks/media-library/indexing/worker/fetch.js';
import { buildUsageMap } from '../../../nx/blocks/media-library/indexing/worker/parse.js';
import { AEM_API_ORIGIN, IndexConfig } from '../../../nx/blocks/media-library/core/constants.js';
import { DA_ADMIN } from '../../../nx/utils/utils.js';

const SITE = 'https://main--blog--adobe.aem.page';
const JOBS = 'https://jobs.example';
const PROXY = 'https://etc.example';
const HASH = `1${'a'.repeat(40)}`;
const NEW_HASH = `1${'b'.repeat(40)}`;
const PHOTO = `https://main--blog--adobe.aem.live/media_${HASH}.png`;
const VIDEO = 'https://www.youtube.com/watch?v=abc';
const CONTENT = `![](${PHOTO})\n\n[pdf](/docs/a.pdf)\n\n[card](/fragments/card)\n\n[video](${VIDEO})`;
const META = { lastFetchTime: 1, schemaVersion: 2, chunked: true, chunkCount: 1 };

const toRows = (doc) => [
  { hash: HASH, url: PHOTO, type: 'image', operation: 'reuse' },
  { hash: '/docs/a.pdf', url: `${SITE}/docs/a.pdf`, type: 'document', operation: 'auditlog-parsed' },
  { hash: '/fragments/card', url: `${SITE}/fragments/card`, type: 'fragment', operation: 'auditlog-parsed' },
  { hash: VIDEO, url: VIDEO, type: 'video', operation: 'extlinks-parsed' },
].map((row) => ({ ...row, doc, timestamp: 1 }));

const toIndex = (rows) => Response.json({ media: { data: rows } });
const fail = (status) => () => new Response(null, { status });
const toRefs = (rows, page) => rows.filter(({ doc }) => doc === page).map(({ url }) => url).sort();
const ALL_REFS = toRefs(toRows('/a.md'), '/a.md');

[['Helix 5', DA_ADMIN], ['Helix 6', AEM_API_ORIGIN]].forEach(([name, sourceOrigin]) => {
  describe(`full builds with unread pages on ${name} sites`, function suite() {
    this.timeout(8000);
    let indexFiles;
    let pages;
    let medialog;
    let requests;
    let progress;

    const isSaved = () => requests.some(({ method, url }) => method !== 'GET' && url.includes('index-meta.json'));
    const build = () => buildFullIndex('/adobe/blog', 'adobe', 'blog', 'main', (p) => progress.push(p), null, {
      imsToken: 'test', sourceOrigin, daEtcOrigin: PROXY, IndexConfig,
    });

    beforeEach(() => {
      medialog = [];
      requests = [];
      progress = [];
      indexFiles = {
        'index-meta.json': () => Response.json({ data: [META] }),
        'index-000.json': () => toIndex(Object.keys(pages).flatMap((path) => toRows(`${path}.md`))),
      };
      sinon.stub(window, 'fetch').callsFake(async (url, { method = 'GET', body } = {}) => {
        requests.push({ method, url });
        if (url.includes('/status/')) {
          const self = `${JOBS}/${JSON.parse(body).pathsOnly ? 'paths' : 'resources'}`;
          return Response.json({ job: { state: 'created' }, links: { self } });
        }
        if (url.startsWith(JOBS)) {
          const paths = Object.keys(pages);
          const resources = url.startsWith(`${JOBS}/paths`)
            ? { preview: paths }
            : paths.map((path) => ({ path, previewLastModified: 1 }));
          return Response.json({ state: 'stopped', data: { phase: 'completed', resources } });
        }
        if (url.startsWith(PROXY)) {
          const { pathname } = new URL(new URL(url).searchParams.get('url'));
          return pages[pathname.replace(/\.md$/, '')]();
        }
        if (method !== 'GET') return new Response(null);
        if (/\/medialog[/?]/.test(url)) return Response.json({ entries: medialog });
        if (url.includes('/list/')) {
          return Response.json(['photo', 'copy'].map((file) => ({ ext: 'png', path: `/adobe/blog/media/${file}.png` })));
        }
        const file = url.split('/').pop();
        if (indexFiles[file]) return indexFiles[file]();
        throw new Error(`Unexpected fetch: ${url}`);
      });
    });

    afterEach(() => sinon.restore());

    it('keeps the indexed references of pages it could not read', async () => {
      pages = {
        '/failing': fail(503),
        '/denied': fail(403),
        '/offline': () => { throw new TypeError('Failed to fetch'); },
        '/read': () => new Response('No media'),
        '/recovering': sinon.stub().callsFake(() => new Response('No media')).onFirstCall().callsFake(fail(503)),
        '/removed': fail(404),
      };
      medialog = ['/failing.md', '/removed.md'].map((resourcePath) => ({
        operation: 'reuse', mediaHash: HASH, path: PHOTO, resourcePath, contentType: 'image/png', timestamp: 1,
      }));
      const rows = await build();
      ['/failing.md', '/denied.md', '/offline.md'].forEach((page) => {
        expect(toRefs(rows, page), page).to.deep.equal(ALL_REFS);
      });
      ['/read.md', '/recovering.md', '/removed.md'].forEach((page) => {
        expect(toRefs(rows, page), page).to.deep.equal([]);
      });
      expect(progress.filter(({ stage }) => stage === 'incomplete').map(({ message }) => message))
        .to.deep.equal(["Pages that couldn't be read: 3. Their references may be missing or out of date."]);
    });

    it('stops without saving when the index it needs for unread pages is unavailable', async () => {
      pages = { '/failing': fail(503) };
      indexFiles['index-000.json'] = fail(503);
      const error = await build().catch((e) => e);
      expect(error.code).to.equal('RATE_LIMITED');
      expect(isSaved()).to.equal(false);
    });

    // The remaining cases don't depend on where the index is stored
    if (sourceOrigin === AEM_API_ORIGIN) return;

    [
      ['there is no index', () => { indexFiles['index-meta.json'] = fail(404); }],
      ['the index is broken', () => { indexFiles['index-000.json'] = () => new Response('{'); }],
      ['the index has a broken row', () => { indexFiles['index-000.json'] = () => toIndex([null]); }],
      ['the index has another schema', () => {
        indexFiles['index-meta.json'] = () => Response.json({ data: [{ ...META, schemaVersion: 1 }] });
      }],
    ].forEach(([reason, setUp]) => {
      it(`finishes with the pages it could read when ${reason}`, async () => {
        pages = {
          '/failing': fail(503),
          '/read': () => new Response(CONTENT),
        };
        setUp();
        const rows = await build();
        expect(toRefs(rows, '/failing.md')).to.deep.equal([]);
        expect(toRefs(rows, '/read.md')).to.include(VIDEO);
        expect(isSaved()).to.equal(true);
      });
    });

    it('stops without saving when the connection breaks while it loads the index', async () => {
      pages = { '/failing': fail(503) };
      indexFiles['index-000.json'] = () => new Response(new ReadableStream({
        start: (controller) => controller.error(new TypeError()),
      }));
      expect(await build().catch((e) => e)).to.be.an.instanceOf(TypeError);
      expect(isSaved()).to.equal(false);
    });

    it('reads every file of a chunked index, and an index in one file', async () => {
      pages = { '/a': fail(503), '/b': fail(503) };
      indexFiles['index-meta.json'] = () => Response.json({ data: [{ ...META, chunkCount: 2 }] });
      indexFiles['index-000.json'] = () => toIndex(toRows('/a.md'));
      indexFiles['index-001.json'] = () => toIndex(toRows('/b.md'));
      expect(toRefs(await build(), '/b.md')).to.deep.equal(ALL_REFS);

      indexFiles = {
        'index-meta.json': () => Response.json({ data: [{ lastFetchTime: 1 }] }),
        'index.json': () => toIndex(toRows('/a.md')),
      };
      expect(toRefs(await build(), '/a.md')).to.deep.equal(ALL_REFS);
    });

    it('keeps each reference once, with the current file name and date', async () => {
      const guides = ['/en/social_media_guide.pdf', '/de/social_media_guide.pdf'].map((path, i) => ({
        ...toRows('/a.md')[1], url: `${SITE}${path}`, hash: path, modifiedTimestamp: i,
      }));
      const fragments = ['one', 'two'].map((card) => {
        const url = `https://da.live/#/adobe/blog/fragments/${card}`;
        return { ...toRows('/a.md')[2], url, hash: url };
      });
      pages = { '/a': fail(503) };
      medialog = [{
        operation: 'ingest', mediaHash: HASH, path: `${PHOTO}#width=32&height=32`, originalFilename: 'new.png', contentType: 'image/png', timestamp: 5,
      }];
      indexFiles['index-000.json'] = () => toIndex([
        ...toRows('/a').map((row) => ({ ...row, displayName: 'old.png' })), ...toRows('/a'), ...guides,
        { ...toRows('/a')[0], url: `${PHOTO}#width=16&height=16` },
        ...fragments,
      ]);
      const rows = await build();
      expect(toRefs(rows, '/a.md')).to.deep.equal([
        ...ALL_REFS, ...[...guides, ...fragments].map(({ url }) => url),
      ].sort());
      const photo = rows.find(({ doc, hash }) => doc === '/a.md' && hash === HASH);
      expect(photo.displayName).to.equal('new.png');
      expect(photo.modifiedTimestamp).to.equal(5);
      expect(rows.find(({ url }) => url === guides[1].url).modifiedTimestamp).to.equal(1);
    });

    it('keeps an embedded image and links to the same file apart', async () => {
      const [photo] = toRows('/a.md');
      const [link, copyLink] = ['/media/photo.png', '/media/copy.png'].map((hash) => ({
        ...photo, hash, operation: 'auditlog-parsed',
      }));
      pages = { '/a': fail(503) };
      medialog = [
        [HASH, '/media/photo.png'], [HASH, '/media/copy.png'], [NEW_HASH, '/media/photo.png'],
      ].map(([mediaHash, originalFilename], timestamp) => ({
        operation: 'ingest', mediaHash, path: PHOTO.replace(HASH, mediaHash), originalFilename, contentType: 'image/png', timestamp,
      }));
      indexFiles['index-000.json'] = () => toIndex([link, photo, copyLink, link]);
      expect(toRefs(await build(), '/a.md')).to.deep.equal([PHOTO, PHOTO, PHOTO.replace(HASH, NEW_HASH)]);
    });

    it('keeps the references when every page answers 404', async () => {
      pages = { '/a': fail(404), '/b': fail(404) };
      const rows = await build();
      ['/a.md', '/b.md'].forEach((page) => expect(toRefs(rows, page), page).to.deep.equal(ALL_REFS));
    });

    it('does not load the index when it read every page', async () => {
      pages = { '/read': () => new Response(CONTENT), '/removed': fail(404) };
      await build();
      expect(requests.filter(({ method, url }) => method === 'GET' && url.includes('media-insights'))).to.deep.equal([]);
    });
  });
});

describe('reading pages after a 429', function suite() {
  this.timeout(10000);
  const paths = Array.from({ length: 25 }, (_, i) => `/page${i}.md`);
  let clock;
  let reads;

  const tooMany = (headers) => new Response(null, { status: 429, headers });
  const readAll = async () => {
    let usage;
    buildUsageMap(paths.map((path) => ({ path })), 'adobe', 'blog', 'main', null, null, { daEtcOrigin: PROXY })
      .then((result) => { usage = result; });
    while (!usage) {
      // eslint-disable-next-line no-await-in-loop
      await clock.tickAsync(1000);
    }
    return usage;
  };
  const stubFetch = (respond) => {
    sinon.stub(window, 'fetch').callsFake(async () => {
      reads.push(Date.now());
      return respond(reads.length) ?? new Response('');
    });
  };

  beforeEach(() => {
    reads = [];
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  afterEach(() => sinon.restore());

  it('reads the remaining pages at 50 per second', async () => {
    stubFetch((read) => (read === 5 ? tooMany() : undefined));
    const usage = await readAll();
    expect(usage.successfulPages.size).to.equal(paths.length);
    expect(usage.failedPages.size).to.equal(0);
    expect(reads[4]).to.equal(reads[0]);
    const slow = reads.slice(-10);
    expect(slow.at(-1) - slow[0]).to.be.at.least(9 * 20);
  });

  it('waits as long as Retry-After says', async () => {
    stubFetch((read) => (read < 25 ? tooMany({ 'retry-after': '7' }) : undefined));
    const usage = await readAll();
    expect(usage.successfulPages.size).to.equal(paths.length);
    const waits = reads.slice(1).map((at, i) => at - reads[i]).filter((ms) => ms > 1000);
    expect(waits.length).to.be.at.least(1);
    waits.forEach((ms) => expect(ms).to.be.within(6500, 7500));
  });

  it('reads all other pages when 429s come up again and again', async () => {
    stubFetch((read) => (read % 5 === 1 ? tooMany() : undefined));
    const usage = await readAll();
    expect(usage.successfulPages.size).to.equal(paths.length);
    expect(Date.now()).to.be.above(180_000);
  });

  it('gives up after ten minutes of pauses in total', async () => {
    stubFetch((read) => (read % 2 === 1 ? tooMany() : undefined));
    const usage = await readAll();
    expect(usage.failedPages.size).to.be.above(0);
    expect(Date.now()).to.be.within(590_000, 610_000);
  });

  it('gives up after three minutes of waiting', async () => {
    stubFetch(() => tooMany());
    const usage = await readAll();
    expect(usage.failedPages.size).to.equal(paths.length);
    expect(Date.now()).to.be.within(170_000, 190_000);
    expect(reads.length).to.be.below(paths.length);
  });
});

describe('fetchPageMarkdown', () => {
  it('returns the headers of a 429 after a token refresh', async () => {
    const respond = ({ data: { type, requestId } }) => {
      if (type === 'token-refresh') window.postMessage({ type: 'token-refresh-response', requestId, token: 'new' });
    };
    window.addEventListener('message', respond);
    const fetchStub = sinon.stub(window, 'fetch');
    fetchStub.onFirstCall().resolves(new Response(null, { status: 401 }));
    fetchStub.onSecondCall().resolves(new Response(null, { status: 429, headers: { 'retry-after': '7' } }));
    try {
      const page = await fetchPageMarkdown('/a.md', 'org', 'site', 'https://etc.example', 'main', 'old');
      expect(page.status).to.equal(429);
      expect(page.headers.get('retry-after')).to.equal('7');
    } finally {
      fetchStub.restore();
      window.removeEventListener('message', respond);
    }
  });
});
