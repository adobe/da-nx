import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { buildIncrementalIndex } from '../../../nx/blocks/media-library/indexing/worker/incremental.js';
import { AEM_API_ORIGIN } from '../../../nx/blocks/media-library/core/constants.js';
import { getDedupeKey } from '../../../nx/blocks/media-library/core/urls.js';
import { isPendingImageLink } from '../../../nx/blocks/media-library/indexing/upload-links.js';

const SITE = 'https://main--blog--adobe.aem.page';
const DA_ADMIN = 'https://admin.da.live';
const VIDEO = `media_1${'a'.repeat(40)}.mp4`;
const NEW_VIDEO = `media_1${'b'.repeat(40)}.mp4`;
const IMAGE = `media_1${'c'.repeat(40)}.png`;

const upload = ({ media, path, timestamp = 2 }) => ({
  operation: 'ingest',
  mediaHash: media.slice('media_'.length, media.lastIndexOf('.')),
  path: `${SITE}/${media}`,
  originalFilename: path,
  contentType: media.endsWith('.mp4') ? 'video/mp4' : 'image/png',
  user: 'author@example.com',
  timestamp,
});

const VIDEO_UPLOAD = upload({ media: VIDEO, path: '/media/clip.mp4' });
const IMAGE_UPLOAD = upload({ media: IMAGE, path: '/media/photo.png' });

const preview = (path, timestamp = 3) => ({
  path, method: 'POST', route: 'preview', timestamp, status: 200, user: 'editor@example.com',
});

// Media Library cards: one per dedupe key, with the pages that reference it
const toCards = (index) => {
  const cards = {};
  index.filter((row) => !isPendingImageLink(row)).forEach(({ url, doc }) => {
    const key = getDedupeKey(url);
    cards[key] ??= [];
    if (doc) cards[key].push(doc);
  });
  return cards;
};

[['Helix 5', DA_ADMIN], ['Helix 6', AEM_API_ORIGIN]].forEach(([name, sourceOrigin]) => {
  describe(`media linked by file path on ${name} sites`, () => {
    async function build({
      index = [], medialog = [], pages = {}, log, files = ['clip.mp4', 'my clip.mp4', 'photo.png'],
    } = {}) {
      const existing = structuredClone(index);
      const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, options = {}) => {
        if (options.method === 'POST' || options.method === 'PUT') return new Response(null);
        if (url.includes('index-meta.json')) {
          return Response.json({ data: [{ lastFetchTime: 1, schemaVersion: 2 }] });
        }
        if (url.includes('index.json')) return Response.json({ media: { data: existing } });
        if (url.includes('/medialog/')) return Response.json({ entries: medialog });
        if (url.includes('/log/')) {
          return Response.json({ entries: log ?? Object.keys(pages).map((path) => preview(path)) });
        }
        if (url.startsWith(`${DA_ADMIN}/list/`)) {
          return Response.json(files.map((file) => ({
            name: file.split('.')[0], ext: file.split('.')[1], path: `${url.slice(`${DA_ADMIN}/list`.length)}/${file}`,
          })));
        }
        if (url.startsWith('https://etc.example/cors')) {
          const { pathname } = new URL(new URL(url).searchParams.get('url'));
          return new Response(pages[pathname.replace(/\.md$/, '')]);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      // Helix 6 calls are paced, so run the build on a fast clock
      const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      try {
        let done = false;
        const result = buildIncrementalIndex('/adobe/blog', 'adobe', 'blog', 'main', () => {}, () => {}, null, {
          imsToken: 'test', sourceOrigin, daEtcOrigin: 'https://etc.example',
        }).finally(() => { done = true; });
        // eslint-disable-next-line no-await-in-loop
        while (!done) await clock.tickAsync(500);
        return await result;
      } finally {
        clock.restore();
        fetchStub.restore();
      }
    }

    const linkBoth = `[clip](${SITE}/media/clip.mp4)\n\n[photo](${SITE.replace('.page', '.live')}/media/photo.png)\n`;

    it('shows each file once, referenced by the page that links to it', async () => {
      const index = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD],
        pages: { '/docs/a': linkBoth },
      });

      expect(toCards(index)).to.deep.equal({
        [VIDEO]: ['/docs/a.md'],
        [IMAGE]: ['/docs/a.md'],
      });
      const linked = index.filter((row) => row.doc);
      expect(linked.map((row) => row.type)).to.have.members(['video', 'image']);
      expect(linked.map((row) => row.displayName)).to.have.members(['clip.mp4', 'photo.png']);
    });

    it('matches a file whose name is encoded in the link', async () => {
      const index = await build({
        medialog: [upload({ media: VIDEO, path: '/media/my clip.mp4' })],
        pages: { '/docs/a': `[clip](${SITE}/media/my%20clip.mp4)\n` },
      });

      expect(toCards(index)).to.deep.equal({ [VIDEO]: ['/docs/a.md'] });
    });

    it('keeps the reference on the new file when a linked file is replaced', async () => {
      const first = await build({ medialog: [VIDEO_UPLOAD], pages: { '/docs/a': linkBoth } });
      const replaced = await build({
        index: first,
        medialog: [upload({ media: NEW_VIDEO, path: '/media/clip.mp4', timestamp: 5 })],
      });

      expect(toCards(replaced)).to.deep.equal({ [VIDEO]: [], [NEW_VIDEO]: ['/docs/a.md'] });
    });

    it('drops the reference when the link is removed, and stays stable across builds', async () => {
      const first = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD], pages: { '/docs/a': linkBoth },
      });
      const again = await build({ index: first, pages: { '/docs/a': linkBoth } });
      expect(again).to.have.lengthOf(first.length);
      expect(toCards(again)).to.deep.equal(toCards(first));

      const unlinked = await build({ index: again, pages: { '/docs/a': 'No links\n' } });
      expect(toCards(unlinked)).to.deep.equal({ [VIDEO]: [], [IMAGE]: [] });
    });

    it('repairs a video that an earlier build listed twice, without reading its page again', async () => {
      const index = await build({
        index: [{
          hash: VIDEO.slice(6, -4), url: `${SITE}/${VIDEO}`, originalPath: '/media/clip.mp4', timestamp: 2, user: '', operation: 'ingest', type: 'video', doc: '', displayName: 'clip.mp4', modifiedTimestamp: 2,
        }, {
          hash: '/media/clip.mp4', url: `${SITE}/media/clip.mp4`, originalPath: '', timestamp: 0, user: '', operation: 'auditlog-parsed', type: 'video', doc: '/docs/a.md', displayName: 'clip.mp4', modifiedTimestamp: 0,
        }],
        pages: { '/docs/other': 'No links\n' },
      });

      expect(toCards(index)).to.deep.equal({ [VIDEO]: ['/docs/a.md'] });
    });

    it('ignores links to other sites and to images that were not uploaded', async () => {
      const other = 'https://main--other--adobe.aem.page';
      const index = await build({
        medialog: [IMAGE_UPLOAD, VIDEO_UPLOAD],
        pages: { '/docs/a': `[other](${other}/media/photo.png)\n\n[video](${other}/media/clip.mp4)\n\n[icon](${SITE}/icons/logo.png)\n` },
      });

      expect(toCards(index)).to.deep.equal({ [IMAGE]: [], [VIDEO]: [] });
    });

    it('counts links to the site\'s own branches', async () => {
      const branch = SITE.replace('main--', 'my-branch--');
      const index = await build({
        medialog: [IMAGE_UPLOAD, VIDEO_UPLOAD],
        pages: { '/docs/a': linkBoth.replaceAll(SITE, branch) },
      });

      expect(toCards(index)).to.deep.equal({ [IMAGE]: ['/docs/a.md'], [VIDEO]: ['/docs/a.md'] });
    });

    it('leaves no entry for the old path when a linked file is deleted or renamed', async () => {
      const first = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD], pages: { '/docs/a': linkBoth },
      });
      const deletions = ['/media/clip.mp4', '/media/photo.png']
        .map((path) => ({ ...preview(path, 6), method: 'DELETE' }));
      const deleted = await build({
        index: first, pages: { '/docs/a': 'No links\n' }, log: [preview('/docs/a', 5), ...deletions], files: [],
      });
      const renamed = await build({
        index: first,
        medialog: [
          upload({ media: VIDEO, path: '/media/new.mp4', timestamp: 5 }),
          upload({ media: IMAGE, path: '/media/new.png', timestamp: 5 }),
        ],
        pages: { '/docs/a': `[clip](${SITE}/media/new.mp4)\n\n[photo](${SITE}/media/new.png)\n` },
        log: [preview('/docs/a', 5), ...deletions],
        files: ['new.mp4', 'new.png'],
      });

      expect(deleted.map(({ url }) => getDedupeKey(url))).to.have.members([VIDEO, IMAGE]);
      expect(toCards(renamed)).to.deep.equal({ [VIDEO]: ['/docs/a.md'], [IMAGE]: ['/docs/a.md'] });
    });

    it('drops the reference when a file is deleted while its page still links to it', async () => {
      const first = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD], pages: { '/docs/a': linkBoth },
      });
      const deleted = await build({
        index: first,
        log: ['/media/clip.mp4', '/media/photo.png'].map((path) => ({ ...preview(path, 6), method: 'DELETE' })),
        files: [],
      });

      expect(toCards(deleted)).to.deep.equal({ [VIDEO]: [], [IMAGE]: [] });
    });

    it('drops the reference when the page was previewed shortly before the file was deleted', async () => {
      const path = '/media/my%20clip.mp4';
      const pages = { '/docs/a': `[clip](${SITE}${path})\n\n[photo](${SITE}/media/photo.png)\n` };
      const first = await build({
        medialog: [upload({ media: VIDEO, path: '/media/my clip.mp4' }), IMAGE_UPLOAD], pages,
      });
      const deleted = await build({
        index: first,
        pages,
        log: [preview('/docs/a', 5), ...[path, '/media/photo.png']
          .map((file) => ({ ...preview(file, 6), method: 'DELETE' }))],
        files: [],
      });

      expect(deleted.filter((row) => row.doc)).to.deep.equal([]);
    });

    it('counts the link when the page was previewed before the file', async () => {
      const first = await build({ pages: { '/docs/a': linkBoth } });
      expect(first.filter((row) => row.type === 'image').every(isPendingImageLink)).to.equal(true);

      const uploaded = await build({ index: first, medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD] });

      expect(toCards(uploaded)).to.deep.equal({ [VIDEO]: ['/docs/a.md'], [IMAGE]: ['/docs/a.md'] });
    });

    it('leaves no entry when a link to a file that was never uploaded is removed', async () => {
      const pages = { '/docs/a': `[icon](${SITE}/icons/logo.png)\n\n[clip](${SITE}/media/clip.mp4)\n` };
      const first = await build({ pages });
      const unlinked = await build({ index: first, pages: { '/docs/a': 'No links\n' } });

      expect(unlinked).to.deep.equal([]);
    });

    it('lists an image in a fragments folder as an image once it is uploaded', async () => {
      const path = '/fragments/card/photo.png';
      const first = await build({ pages: { '/docs/a': `[photo](${SITE}${path})\n` } });
      const uploaded = await build({ index: first, medialog: [upload({ media: IMAGE, path })], files: ['photo.png'] });

      const [linked] = uploaded.filter((row) => row.doc);
      expect(linked.type).to.equal('image');
    });

    it('counts links around an image and links with a title', async () => {
      const index = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD],
        pages: { '/docs/a': `[![thumb][image0]](${SITE}/media/photo.png)\n\n[clip](${SITE}/media/clip.mp4 "My clip")\n\n[image0]: https://example.com/thumb.png "Thumb"\n` },
      });

      const cards = toCards(index);
      expect(cards[IMAGE]).to.deep.equal(['/docs/a.md']);
      expect(cards[VIDEO]).to.deep.equal(['/docs/a.md']);
      expect(cards['https://example.com/thumb.png']).to.deep.equal(['/docs/a.md']);
    });

    it('keeps the uploader on linked files, so user: search finds them', async () => {
      const index = await build({
        medialog: [VIDEO_UPLOAD, IMAGE_UPLOAD], pages: { '/docs/a': linkBoth },
      });

      expect(index.map((row) => row.user)).to.deep.equal(index.map(() => 'author@example.com'));
    });
  });
});
