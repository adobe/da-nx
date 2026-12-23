import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { buildFullIndex } from '../../../nx/blocks/media-library/indexing/worker/full.js';
import { buildIncrementalIndex } from '../../../nx/blocks/media-library/indexing/worker/incremental.js';
import { AEM_API_ORIGIN, IndexConfig } from '../../../nx/blocks/media-library/core/constants.js';
import { DA_ADMIN } from '../../../nx/utils/utils.js';

const SITE = 'https://main--blog--adobe.aem.page';
const JOBS = 'https://jobs.example';
const HASH = `1${'a'.repeat(40)}`;
const IMAGE = `![](${SITE}/media_${HASH}.png)`;
const UPLOAD = {
  operation: 'ingest',
  mediaHash: HASH,
  path: `${SITE}/media_${HASH}.png`,
  originalFilename: '/media/photo.png',
  contentType: 'image/png',
  timestamp: 2,
};

[['Helix 5', DA_ADMIN], ['Helix 6', AEM_API_ORIGIN]].forEach(([name, sourceOrigin]) => {
  describe(`index pages on ${name} sites`, () => {
    let fetchStub;
    let pages;
    let auditLog;
    let index;

    const preview = (path, method = 'POST') => ({
      path, method, route: 'preview', timestamp: 3, status: 200,
    });
    const toDocs = (rows) => rows.map(({ doc }) => doc).filter(Boolean).sort();
    const context = {
      imsToken: 'test', sourceOrigin, daEtcOrigin: 'https://etc.example', IndexConfig,
    };
    const buildFull = () => buildFullIndex('/adobe/blog', 'adobe', 'blog', 'main', () => {}, null, context);
    const buildIncremental = () => buildIncrementalIndex('/adobe/blog', 'adobe', 'blog', 'main', () => {}, () => {}, null, context);

    beforeEach(() => {
      auditLog = [];
      index = [];
      fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
        if (url.includes('/status/')) {
          const self = `${JOBS}/${JSON.parse(options.body).pathsOnly ? 'paths' : 'resources'}`;
          return Response.json({ job: { state: 'created' }, links: { self } });
        }
        if (url.startsWith(JOBS)) {
          const paths = Object.keys(pages);
          const resources = url.startsWith(`${JOBS}/paths`)
            ? { preview: paths }
            : paths.map((path) => ({ path, previewLastModified: 1 }));
          return Response.json({ state: 'stopped', data: { phase: 'completed', resources } });
        }
        if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
        if (/\/medialog[/?]/.test(url)) return Response.json({ entries: index.length ? [] : [UPLOAD] });
        if (/\/log[/?]/.test(url)) return Response.json({ entries: auditLog });
        if (url.includes('/list/')) return Response.json([]);
        if (url.includes('index-meta.json')) {
          return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
        }
        if (url.includes('index.json')) return Response.json({ media: { data: index } });
        if (url.startsWith('https://etc.example/cors')) {
          const { pathname } = new URL(new URL(url).searchParams.get('url'));
          const page = pages[pathname.replace(/index\.md$/, '').replace(/\.md$/, '')];
          return new Response(page, { status: page === undefined ? 404 : 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
    });

    afterEach(() => fetchStub.restore());

    it('reads them in a full build, next to pages of the same name', async () => {
      pages = { '/': IMAGE, '/de/': IMAGE, '/de': IMAGE, '/en/page': IMAGE };
      expect(toDocs(await buildFull())).to.deep.equal(['/de.md', '/de/index.md', '/en/page.md', '/index.md']);
    });

    it('reads them in an incremental build when they are previewed', async function test() {
      this.timeout(5000);
      pages = { '/de/': IMAGE };
      auditLog = [preview('/de/')];
      expect(toDocs(await buildIncremental())).to.deep.equal(['/de/index.md']);
    });

    it('drops their references in an incremental build when their preview is removed', async function test() {
      this.timeout(5000);
      pages = { '/de/': IMAGE };
      index = await buildFull();
      auditLog = [preview('/de/', 'DELETE')];
      expect(toDocs(index)).to.deep.equal(['/de/index.md']);
      expect(toDocs(await buildIncremental())).to.deep.equal([]);
    });
  });
});
