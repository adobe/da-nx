import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { buildIncrementalIndex } from '../../../nx/blocks/media-library/indexing/worker/incremental.js';
import {
  buildPageMediaFromMedialog,
  pageMediaToEntryMap,
  mergeMedialogChunkIntoMap,
  processStandaloneUploads,
  processPageMediaUpdates,
  removeOrOrphanMedia,
} from '../../../nx/blocks/media-library/indexing/medialog.js';
import { buildFullIndex } from '../../../nx/blocks/media-library/indexing/worker/full.js';
import { buildMediaSheet } from '../../../nx/blocks/media-library/indexing/sheets.js';
import { checkReindexEligibility } from '../../../nx/blocks/media-library/indexing/index-status.js';
import { reconcileSourceAliases } from '../../../nx/blocks/media-library/indexing/worker/source-aliases.js';
import { AEM_API_ORIGIN, IndexConfig } from '../../../nx/blocks/media-library/core/constants.js';

describe('medialog indexing', () => {
  const org = 'adobe';
  const repo = 'blog';

  const aliasEvents = [
    { operation: 'ingest', originalFilename: '/media/test.png', timestamp: 1 },
    { operation: 'ingest', originalFilename: '/media/test1.png', timestamp: 2 },
    { operation: 'reuse', timestamp: 3 },
  ].map((event) => ({
    ...event,
    mediaHash: 'abc123',
    path: 'https://main--blog--adobe.aem.page/media_abc123.png',
    contentType: 'image/png',
  }));

  it('keeps both source names when a later page event only contains the hash', () => {
    const { pageMediaMap } = buildPageMediaFromMedialog(
      aliasEvents.map((event) => ({ ...event, resourcePath: '/docs/a' })),
      org,
      repo,
    );
    const { entryMap } = pageMediaToEntryMap(pageMediaMap);
    const rows = buildMediaSheet([...entryMap.values()]);
    expect(rows).to.have.lengthOf(1);
    expect(rows[0].originalPath).to.equal(JSON.stringify(['/media/test.png', '/media/test1.png']));
    expect(rows[0].displayName).to.equal('test.png');
  });

  it('normalizes staging DA source URLs while preserving external source URLs', () => {
    const external = 'https://example.com/adobe/blog/media/external.png';
    const { pageMediaMap } = buildPageMediaFromMedialog([
      {
        ...aliasEvents[0],
        originalFilename: 'https://stage-content.da.live/adobe/blog/media/test.png',
        resourcePath: '/docs/a',
      },
      { ...aliasEvents[1], originalFilename: external, resourcePath: '/docs/a' },
    ], org, repo);
    const { entryMap } = pageMediaToEntryMap(pageMediaMap);
    const [row] = buildMediaSheet([...entryMap.values()]);
    expect(row.originalPath).to.equal(JSON.stringify(['/media/test.png', external]));
  });

  it('merges standalone names into referenced assets without adding references', () => {
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath: '/media/test.png',
      displayName: 'test.png',
      doc: '/docs/a.md',
      type: 'image',
    }];
    processStandaloneUploads(index, aliasEvents.slice(0, 2), new Set(['abc123']), org, repo);
    expect(index).to.have.lengthOf(1);
    expect(index[0].originalPath).to.equal(JSON.stringify(['/media/test.png', '/media/test1.png']));
  });

  it('preserves progressive names across chunks and hash-only reuse', () => {
    const mediaMap = new Map();
    aliasEvents.forEach((event) => mergeMedialogChunkIntoMap([event], mediaMap, org, repo));
    const [media] = mediaMap.values();
    expect(media.originalPath).to.equal(JSON.stringify(['/media/test.png', '/media/test1.png']));
    expect(media.displayName).to.equal('test.png');
  });

  it('removes a verified missing source alias even without preview activity', async () => {
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath: JSON.stringify(['/media/test.png', '/media/test1.png']),
      displayName: 'test1.png',
      doc: '/docs/a.md',
      type: 'image',
    }];
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
      if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
      if (url.includes('index-meta.json')) {
        return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
      }
      if (url.includes('index.json')) return Response.json({ media: { data: index } });
      if (url.includes('/list/')) {
        return Response.json([{ path: '/adobe/blog/media/test.png', name: 'test', ext: 'png' }]);
      }
      if (url.includes('/medialog/') || url.includes('/log/')) return Response.json({ entries: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
        imsToken: 'test',
        sourceOrigin: 'https://admin.da.live',
        daEtcOrigin: 'https://etc.example',
      });
      expect(result).to.have.lengthOf(1);
      expect(result[0].originalPath).to.equal('/media/test.png');
      expect(result[0].displayName).to.equal('test.png');
      expect(result[0].doc).to.equal('/docs/a.md');
    } finally {
      fetchStub.restore();
    }
  });

  it('moves an alias to newly previewed content without removing the old asset references', async () => {
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath: JSON.stringify(['/media/test.png', '/media/test1.png']),
      displayName: 'test.png',
      doc: '/docs/a.md',
      type: 'image',
    }];
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
      if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
      if (url.includes('index-meta.json')) {
        return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
      }
      if (url.includes('index.json')) return Response.json({ media: { data: index } });
      if (url.includes('/list/')) {
        return Response.json(['test', 'test1'].map((name) => ({
          path: `/adobe/blog/media/${name}.png`, name, ext: 'png',
        })));
      }
      if (url.includes('/medialog/')) {
        return Response.json({
          entries: [{
            ...aliasEvents[1], mediaHash: 'def456', path: '/media_def456.png', timestamp: 4,
          }],
        });
      }
      if (url.includes('/log/')) return Response.json({ entries: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
        imsToken: 'test',
        sourceOrigin: 'https://admin.da.live',
        daEtcOrigin: 'https://etc.example',
      });
      expect(result.find((entry) => entry.hash === 'abc123')).to.include({
        originalPath: '/media/test.png', doc: '/docs/a.md',
      });
      expect(result.find((entry) => entry.hash === 'def456')).to.include({
        originalPath: '/media/test1.png', displayName: 'test1.png', doc: '',
      });
    } finally {
      fetchStub.restore();
    }
  });

  [403, 503].forEach((status) => {
    it(`preserves aliases and reports an inconclusive source listing (${status})`, async () => {
      const index = [{
        hash: 'abc123',
        url: aliasEvents[0].path,
        originalPath: JSON.stringify(['/media/test.png', '/media/test1.png']),
        displayName: 'test.png',
        doc: '',
        type: 'image',
      }];
      const warn = sinon.stub(console, 'warn');
      const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
        if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
        if (url.includes('index-meta.json')) {
          return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
        }
        if (url.includes('index.json')) return Response.json({ media: { data: index } });
        if (url.includes('/list/')) return new Response(null, { status });
        if (url.includes('/medialog/') || url.includes('/log/')) return Response.json({ entries: [] });
        throw new Error(`Unexpected fetch: ${url}`);
      });
      try {
        const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
          imsToken: 'test',
          sourceOrigin: 'https://admin.da.live',
          daEtcOrigin: 'https://etc.example',
        });
        expect(result[0].originalPath).to.equal(index[0].originalPath);
        expect(warn.called).to.equal(true);
      } finally {
        fetchStub.restore();
        warn.restore();
      }
    });
  });

  it('allows incremental builds for existing indexes without alias-version metadata', async () => {
    const timestamp = Date.now();
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url) => {
      if (url.includes('/ping/')) return new Response('');
      if (url.includes('index-meta.json')) {
        return Response.json({
          data: [{ lastFetchTime: timestamp, schemaVersion: 2, chunked: true, chunkCount: 1 }],
        });
      }
      if (url.includes('/list/')) {
        return Response.json(['index-000', 'index-meta'].map((name) => ({
          name, ext: 'json', lastModified: timestamp,
        })));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      expect(await checkReindexEligibility('/adobe/blog', org, repo)).to.deep.equal({
        shouldReindex: true,
      });
    } finally {
      fetchStub.restore();
    }
  });

  describe('uploads logged while a slow build runs', () => {
    const MINUTE = 60_000;
    const start = Date.parse('2026-12-01T10:00:00.000Z');
    const upload = (name, timestamp) => ({
      operation: 'ingest',
      path: `https://main--blog--adobe.aem.page/media_${name}.png`,
      mediaHash: name,
      originalFilename: `/media/${name}.png`,
      contentType: 'image/png',
      timestamp,
    });
    const uploads = [upload('before', start - MINUTE), upload('during', start + 2 * MINUTE)];
    const context = {
      imsToken: 'test', sourceOrigin: 'https://admin.da.live', daEtcOrigin: 'https://etc.example', IndexConfig,
    };
    let clock;
    let fetchStub;
    let files;

    beforeEach(() => {
      clock = sinon.useFakeTimers({ now: start, toFake: ['Date'] });
      files = {
        'index-meta.json': { data: [{ lastFetchTime: start - 60 * MINUTE, schemaVersion: 2 }] },
        'index.json': { media: { data: [] } },
      };
      fetchStub = sinon.stub(window, 'fetch').callsFake(async (href, options = {}) => {
        const url = new URL(href);
        const name = url.pathname.split('/').pop();
        if (url.pathname.startsWith('/source/')) {
          if (!options.body) return Response.json(files[name]);
          files[name] = JSON.parse(await options.body.get('data').text());
          return new Response(null);
        }
        if (url.pathname.startsWith('/list/')) {
          return Response.json(uploads.map(({ originalFilename }) => ({ path: `/adobe/blog${originalFilename}` })));
        }
        if (url.pathname.startsWith('/status/')) {
          return Response.json({ job: { state: 'created' }, links: { self: 'https://jobs.example/job' } });
        }
        if (url.host === 'jobs.example') {
          return Response.json({ state: 'stopped', data: { phase: 'completed', resources: { preview: [] } } });
        }
        const [from, to] = ['from', 'to'].map((param) => Date.parse(url.searchParams.get(param)));
        const entries = url.pathname.startsWith('/medialog/')
          ? uploads.filter(({ timestamp }) => timestamp >= from && timestamp <= to)
          : [];
        if (url.pathname.startsWith('/medialog/')) clock.tick(10 * MINUTE);
        return Response.json({ entries });
      });
    });

    afterEach(() => {
      fetchStub.restore();
      clock.restore();
    });

    const buildNext = async () => {
      const index = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, context);
      return index.map(({ hash }) => hash);
    };

    it('are read by the build after an incremental build', async () => {
      expect(await buildNext()).to.deep.equal(['before']);
      expect(await buildNext()).to.have.members(['before', 'during']);
    });

    it('are read by the build after a full build', async () => {
      await buildFullIndex('/adobe/blog', org, repo, 'main', () => {}, null, context);
      expect(await buildNext()).to.have.members(['before', 'during']);
    });

    it('keep the finish time as the last refresh', async () => {
      await buildNext();
      expect(files['index-meta.json'].data[0].lastFetchTime).to.equal(start + 10 * MINUTE);
    });
  });

  it('checks all listing pages before removing a source alias', async () => {
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath: JSON.stringify(['/media/test.png', '/media/test1.png']),
      displayName: 'test.png',
      doc: '',
      type: 'image',
    }];
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
      if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
      if (url.includes('index-meta.json')) {
        return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
      }
      if (url.includes('index.json')) return Response.json({ media: { data: index } });
      if (url.includes('/list/')) {
        if (options.headers?.['da-continuation-token']) {
          return Response.json([{ path: '/adobe/blog/media/test1.png', name: 'test1', ext: 'png' }]);
        }
        return Response.json([], { headers: { 'da-continuation-token': 'next' } });
      }
      if (url.includes('/medialog/') || url.includes('/log/')) return Response.json({ entries: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
        imsToken: 'test',
        sourceOrigin: 'https://admin.da.live',
        daEtcOrigin: 'https://etc.example',
      });
      expect(result[0].originalPath).to.equal('/media/test1.png');
      expect(result[0].displayName).to.equal('test1.png');
    } finally {
      fetchStub.restore();
    }
  });

  it('keeps source names on Helix 6 sites, whose uploads are not in the source bus', async () => {
    const originalPath = JSON.stringify(['/media/test.png', '/media/test1.png']);
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath,
      displayName: 'test.png',
      doc: '',
      type: 'image',
    }];
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async () => Response.json([]));
    try {
      const changed = await reconcileSourceAliases({
        index, org, repo, sourceOrigin: AEM_API_ORIGIN, imsToken: 'test',
      });
      expect(changed).to.equal(0);
      expect(fetchStub.called).to.equal(false);
      expect(index[0].originalPath).to.equal(originalPath);
    } finally {
      fetchStub.restore();
    }
  });

  it('clears an old asset name when its only source is previewed with different content', () => {
    const index = [{
      hash: 'abc123',
      url: aliasEvents[0].path,
      originalPath: '/media/test1.png',
      displayName: 'test1.png',
      doc: '/docs/a.md',
      type: 'image',
    }];
    processStandaloneUploads(index, [{
      ...aliasEvents[1], mediaHash: 'def456', path: '/media_def456.png', timestamp: 4,
    }], new Set(['abc123']), org, repo);
    expect(index.find((entry) => entry.hash === 'abc123')).to.include({
      originalPath: '', displayName: 'media_abc123.png', doc: '/docs/a.md',
    });
  });

  [[], [{ mediaHash: 'abc', operation: 'unlink', path: '/media/logo.png' }]].forEach((entries) => {
    it(`processes preview withdrawals with ${entries.length ? 'a named unlink' : 'no medialog activity'}`, async () => {
      const index = [
        { hash: 'abc', url: 'https://main--blog--adobe.aem.page/media_abc.png', doc: '/docs/a.md', type: 'image' },
        { hash: '/media/logo.svg', url: 'https://main--blog--adobe.aem.page/media/logo.svg', doc: '', type: 'image', operation: 'auditlog-parsed' },
      ];
      const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
        if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
        if (url.includes('index-meta.json')) {
          return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
        }
        if (url.includes('index.json')) return Response.json({ media: { data: index } });
        if (url.includes('/medialog/')) return Response.json({ entries });
        if (url.includes('/log/')) {
          return Response.json({
            entries: [
              { path: '/docs/a', method: 'DELETE', route: 'preview', timestamp: 2, status: 204 },
              { path: '/docs/a', method: 'POST', route: 'preview', timestamp: 1, status: 200 },
              { path: '/docs/a', method: 'POST', route: 'preview', timestamp: 3, status: 500 },
              { path: '/media/logo.svg', method: 'DELETE', route: 'preview', timestamp: 2, status: 204 },
            ],
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      try {
        const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
          imsToken: 'test',
          sourceOrigin: 'https://admin.da.live',
          daEtcOrigin: 'https://etc.example',
        });
        expect(result).to.have.lengthOf(1);
        expect(result[0].hash).to.equal('abc');
        expect(result[0].doc).to.equal('');
      } finally {
        fetchStub.restore();
      }
    });
  });

  it('does not remove document references based on missing medialog entries', () => {
    const index = [{
      hash: 'abc',
      url: 'https://main--blog--adobe.aem.page/media_abc.png',
      doc: '/docs/a.md',
      type: 'image',
      operation: 'reuse',
    }];
    processPageMediaUpdates(
      index,
      new Map([['/docs/a.md', [{ timestamp: 1 }]]]),
      [],
      new Map([['/docs/a.md', new Set(['abc'])]]),
      () => {},
      org,
      repo,
    );
    expect(index[0].doc).to.equal('/docs/a.md');
  });

  it('mergeMedialogChunkIntoMap marks same-site rows without doc as unused', () => {
    const mediaMap = new Map();
    const rows = mergeMedialogChunkIntoMap(
      [{
        path: 'https://main--blog--adobe.aem.page/media/media_test123.png',
        mediaHash: 'mh1',
        timestamp: 1,
        user: '',
        operation: 'upload',
      }],
      mediaMap,
      org,
      repo,
      '',
    );
    expect(rows).to.have.lengthOf(1);
    expect(rows[0].doc).to.equal('');
  });

  it('mergeMedialogChunkIntoMap marks external rows without doc as unused', () => {
    const mediaMap = new Map();
    const rows = mergeMedialogChunkIntoMap(
      [{
        path: 'https://cdn.example.net/assets/foo.png',
        mediaHash: 'mh2',
        timestamp: 1,
      }],
      mediaMap,
      org,
      repo,
      '',
    );
    expect(rows[0].doc).to.equal('');
  });

  it('processStandaloneUploads records unused for same-site DA upload', () => {
    const idx = [];
    const medialogEntries = [{
      path: 'https://main--blog--adobe.aem.page/media/media_standalone.png',
      mediaHash: 'u1',
      originalFilename: '/assets/products/standalone.png',
      resourcePath: null,
      timestamp: 1,
    }];
    const added = processStandaloneUploads(idx, medialogEntries, new Set(), org, repo);
    expect(added).to.equal(1);
    expect(idx[0].doc).to.equal('');
    expect(idx[0].originalPath).to.equal('/assets/products/standalone.png');
  });

  it('processStandaloneUploads records unused for off-site upload', () => {
    const idx = [];
    const medialogEntries = [{
      path: 'https://othersite.com/blob.png',
      mediaHash: 'u2',
      originalFilename: 'blob.png',
      resourcePath: null,
      timestamp: 1,
    }];
    processStandaloneUploads(idx, medialogEntries, new Set(), org, repo);
    expect(idx[0].doc).to.equal('');
  });

  const editorUpload = {
    operation: 'ingest',
    path: 'https://main--blog--adobe.aem.page/media_abc123.png',
    mediaHash: 'abc123',
    contentType: 'image/png',
    timestamp: 2,
    user: 'author@example.com',
  };

  it('processStandaloneUploads keeps an upload without a name or page on Helix 6 sites only', () => {
    const legacy = [];
    expect(processStandaloneUploads(legacy, [editorUpload], new Set(), org, repo)).to.equal(0);
    const hlx6 = [];
    const added = processStandaloneUploads(hlx6, [editorUpload], new Set(), org, repo, {
      sourceOrigin: AEM_API_ORIGIN,
    });
    expect(added).to.equal(1);
    expect(hlx6[0]).to.include({
      hash: 'abc123',
      doc: '',
      originalPath: '',
      displayName: 'media_abc123.png',
      user: 'author@example.com',
      type: 'image',
    });
  });

  it('processStandaloneUploads adds one row per upload and takes the name of a row with the same URL', () => {
    const idx = [{
      hash: 'abc123',
      url: 'https://main--blog--adobe.aem.live/media_abc123.png',
      doc: '/docs/a.md',
      displayName: 'photo.png',
      type: 'image',
    }];
    const added = processStandaloneUploads(
      idx,
      [editorUpload, { ...editorUpload, timestamp: 4 }],
      new Set(),
      org,
      repo,
      { sourceOrigin: AEM_API_ORIGIN },
    );
    expect(added).to.equal(1);
    expect(idx[1]).to.include({ hash: 'abc123', doc: '', displayName: 'photo.png' });
  });

  it('buildPageMediaFromMedialog keeps an upload without a name or page on Helix 6 sites only', () => {
    const unlink = { operation: 'unlink', path: '/docs/pic.png', timestamp: 3 };
    const legacy = buildPageMediaFromMedialog([editorUpload, unlink], org, repo);
    expect(legacy.standaloneBuffer).to.deep.equal([]);
    const hlx6 = buildPageMediaFromMedialog(
      [editorUpload, unlink],
      org,
      repo,
      new Map(),
      new Map(),
      { sourceOrigin: AEM_API_ORIGIN },
    );
    expect(hlx6.standaloneBuffer).to.deep.equal([editorUpload]);
  });

  it('lists Helix 6 uploads and the media_ images of previewed pages in incremental builds', async () => {
    const pageHash = '11168d4383ce0b85c3b9cc85a9ec14d758275e23c';
    const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
      if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
      if (url.includes('index-meta.json')) {
        return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
      }
      if (url.includes('index.json')) return Response.json({ media: { data: [] } });
      if (url.includes('/medialog/')) return Response.json({ entries: [editorUpload] });
      if (url.includes('/log/')) {
        return Response.json({
          entries: [{
            path: '/docs/a', method: 'POST', route: 'preview', timestamp: 3, status: 200, user: 'editor@example.com',
          }],
        });
      }
      if (url.startsWith('https://etc.example/cors')) {
        return new Response(`![][image0]\n\n[logo](https://main--other--elsewhere.aem.page/media_${'2'.repeat(41)}.png)\n\n[image0]: ./media_${pageHash}.jpg#width=43\\&height=43\n`);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    try {
      const result = await buildIncrementalIndex('/adobe/blog', org, repo, 'main', () => {}, () => {}, null, {
        imsToken: 'test',
        sourceOrigin: AEM_API_ORIGIN,
        daEtcOrigin: 'https://etc.example',
      });
      expect(result.map(({
        hash, doc, user, timestamp,
      }) => ({
        hash, doc, user, timestamp,
      }))).to.have.deep.members([
        {
          hash: 'abc123', doc: '', user: 'author@example.com', timestamp: 2,
        },
        {
          hash: pageHash, doc: '/docs/a.md', user: 'editor@example.com', timestamp: 3,
        },
      ]);
    } finally {
      fetchStub.restore();
    }
  });

  it('removeOrOrphanMedia re-homes same-site row as unused', () => {
    const idx = [{
      hash: 'h1',
      url: 'https://main--blog--adobe.aem.page/media/orphan.png',
      originalPath: '/assets/icons/orphan.png',
      doc: '/docs/p',
      type: 'image',
    }];
    removeOrOrphanMedia(idx, idx[0], '/docs/p');
    expect(idx).to.have.lengthOf(1);
    expect(idx[0].doc).to.equal('');
    expect(idx[0].originalPath).to.equal('/assets/icons/orphan.png');
  });

  it('removeOrOrphanMedia re-homes external row as unused', () => {
    const idx = [{
      hash: 'h2',
      url: 'https://remote.example/p.png',
      doc: '/docs/p',
      type: 'image',
    }];
    removeOrOrphanMedia(idx, idx[0], '/docs/p');
    expect(idx[0].doc).to.equal('');
  });
});
