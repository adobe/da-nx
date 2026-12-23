import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { buildFullIndex } from '../../../nx/blocks/media-library/indexing/worker/full.js';
import { buildIncrementalIndex } from '../../../nx/blocks/media-library/indexing/worker/incremental.js';
import { AEM_API_ORIGIN, IndexConfig } from '../../../nx/blocks/media-library/core/constants.js';
import { DA_ADMIN } from '../../../nx/utils/utils.js';

const SITE = 'https://main--blog--adobe.aem.page';
const JOBS = 'https://jobs.example';
const HASH = `1${'a'.repeat(40)}`;
const UPLOAD = {
  mediaHash: HASH, path: `${SITE}/media_${HASH}.png`, originalFilename: '/de/photo.png',
};
// Web paths of the previewed pages, as in the status job and the audit log, and their markdown
const PAGES = { '/': '/index.md', '/de/': '/de/index.md', '/de': '/de.md' };

[['Helix 5', DA_ADMIN], ['Helix 6', AEM_API_ORIGIN]].forEach(([name, sourceOrigin]) => {
  describe(`folder index pages on ${name} sites`, () => {
    let fetchStub;
    let jobs;
    let discoveryPhase;
    let auditLog;
    let index;

    const context = {
      imsToken: 'test', sourceOrigin, daEtcOrigin: 'https://etc.example', IndexConfig,
    };
    const toDocs = (rows) => rows.map(({ doc }) => doc).filter(Boolean).sort();
    const buildFull = async (sitePath) => toDocs(
      await buildFullIndex(sitePath, 'adobe', 'blog', 'main', () => {}, null, context),
    );
    const buildIncremental = async () => toDocs(
      await buildIncrementalIndex('/adobe/blog', 'adobe', 'blog', 'main', () => {}, () => {}, null, context),
    );

    const getJobResources = ({ paths, pathsOnly }) => {
      const found = Object.keys(PAGES).filter((page) => paths.some((path) => (
        path.endsWith('/*') ? page.startsWith(path.slice(0, -1)) : page === path)));
      return pathsOnly
        ? { phase: discoveryPhase, resources: { preview: found } }
        : { phase: 'completed', resources: found.map((path) => ({ path, previewLastModified: 1 })) };
    };

    beforeEach(() => {
      jobs = [];
      discoveryPhase = 'completed';
      fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
        if (url.includes('/status/')) {
          jobs.push(JSON.parse(options.body));
          return Response.json({ job: { state: 'created' }, links: { self: `${JOBS}/${jobs.length - 1}` } });
        }
        if (url.startsWith(JOBS)) {
          return Response.json({ state: 'stopped', data: getJobResources(jobs[url.split('/')[3]]) });
        }
        if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
        if (/\/medialog[/?]/.test(url)) return Response.json({ entries: [UPLOAD] });
        if (/\/log[/?]/.test(url)) return Response.json({ entries: auditLog });
        if (url.includes('/list/')) return Response.json([]);
        if (url.includes('index-meta.json')) {
          return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
        }
        if (url.includes('index.json')) return Response.json({ media: { data: index } });
        if (url.startsWith('https://etc.example/cors')) {
          const { pathname } = new URL(new URL(url).searchParams.get('url'));
          return new Response(`![](${UPLOAD.path})`, { status: Object.values(PAGES).includes(pathname) ? 200 : 404 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
    });

    afterEach(() => fetchStub.restore());

    it('reads them in a full build', async () => {
      expect(await buildFull('/adobe/blog')).to.deep.equal(['/de.md', '/de/index.md', '/index.md']);
    });

    it('reads them in a full build that splits the status job', async () => {
      discoveryPhase = 'collecting';
      expect(await buildFull('/adobe/blog/de')).to.deep.equal(['/de.md', '/de/index.md']);
    });

    it('reads them in an incremental build when they are previewed', async function test() {
      this.timeout(5000);
      index = [];
      auditLog = [{ path: '/de/', method: 'POST', route: 'preview', timestamp: 3 }];
      expect(await buildIncremental()).to.deep.equal(['/de/index.md']);
    });

    it('drops their references in an incremental build when their preview is removed', async function test() {
      this.timeout(5000);
      index = [{ hash: HASH, url: UPLOAD.path, doc: '/de/index.md', type: 'image' }];
      auditLog = [{ path: '/de/', method: 'DELETE', route: 'preview', timestamp: 3 }];
      expect(await buildIncremental()).to.deep.equal([]);
    });
  });
});
