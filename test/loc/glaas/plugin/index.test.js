import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { DA_ORIGIN } from '../../../../nx/public/utils/constants.js';
import { getLivePreviewUrl } from '../../../../nx/utils/utils.js';
import { checkSite } from '../../../../nx/blocks/loc/utils/source.js';
import {
  fetchPageHtml,
  buildImageRows,
  buildVideoRows,
  resolveAuthenticatedThumbnails,
  saveSelections,
} from '../../../../nx/blocks/loc/connectors/glaas/plugin/index.js';
import { parseSelections, writeSelections } from '../../../../nx/blocks/loc/connectors/glaas/imageSelections.js';
import { parseVideoSelections, writeVideoSelections } from '../../../../nx/blocks/loc/connectors/glaas/videoSelections.js';

const ORG = 'test-org';
const SITE = 'test-site';
const PATH = '/some/page';
const TOKEN = 'test-token';
const SOURCE_URL = `${DA_ORIGIN}/source/${ORG}/${SITE}${PATH}.html`;

// Builds a fixture page via the real writeSelections rather than hand-typing da-metadata markup.
function pageWithImages(mainHtml, rows = []) {
  return writeSelections(`<body><main>${mainHtml}</main></body>`, rows);
}

describe('GLaaS loc-images plugin (companion util)', () => {
  // The plugin checks once per site whether it is on Helix 6; answer it before the tests
  // count their page reads and saves.
  before(async () => {
    const ping = sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
    await checkSite(ORG, SITE);
    ping.restore();
  });

  afterEach(() => {
    sinon.restore();
  });

  describe('fetchPageHtml', () => {
    it('returns the page text with a bearer auth header on success', async () => {
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response('<main>hi</main>', { status: 200 }));
      const result = await fetchPageHtml({
        org: ORG, site: SITE, path: PATH, token: TOKEN,
      });
      expect(result).to.equal('<main>hi</main>');
      expect(fetchStub.calledOnce).to.be.true;
      const [url, opts] = fetchStub.firstCall.args;
      expect(url).to.equal(SOURCE_URL);
      expect(opts.headers.Authorization).to.equal(`Bearer ${TOKEN}`);
    });

    it('returns null when the fetch is not ok', async () => {
      sinon.stub(window, 'fetch').resolves(new Response('', { status: 404 }));
      const result = await fetchPageHtml({
        org: ORG, site: SITE, path: PATH, token: TOKEN,
      });
      expect(result).to.equal(null);
    });
  });

  describe('buildImageRows', () => {
    it('reads the media bus refs of a Helix 6 page as images of its site', () => {
      const href = `https://main--${SITE}--${ORG}.aem.page/media_1a2b3c.png#width=10&height=5`;
      const html = pageWithImages('<img src="./media_1a2b3c.png#width=10&height=5">', [
        { src: href, translate: 'true' },
      ]);
      const [row] = buildImageRows(html, { org: ORG, site: SITE });
      expect(row.src).to.equal(href);
      expect(row.thumbnail).to.equal(`${getLivePreviewUrl(ORG, SITE, 'main')}/media_1a2b3c.png`);
      expect(row.checked).to.equal(true);
    });

    it('builds one row per unique image, reflecting eligibility and existing marks', () => {
      const markedSrc = 'https://content.da.live/org/site/media-abc.png';
      const unmarkedSrc = 'https://content.da.live/org/site/media-def.jpg';
      const svgSrc = 'https://content.da.live/org/site/icon.svg';
      const html = pageWithImages(
        `<img src="${markedSrc}" alt="Hero"><img src="${unmarkedSrc}"><img src="${svgSrc}">`,
        [{ src: markedSrc, translate: 'true' }],
      );

      const rows = buildImageRows(html);
      expect(rows).to.have.length(3);

      const marked = rows.find((row) => row.src === markedSrc);
      expect(marked.checked).to.be.true;
      expect(marked.eligible).to.be.true;
      expect(marked.alt).to.equal('Hero');

      const unmarked = rows.find((row) => row.src === unmarkedSrc);
      expect(unmarked.checked).to.be.false;
      expect(unmarked.eligible).to.be.true;

      const svg = rows.find((row) => row.src === svgSrc);
      expect(svg.eligible).to.be.false;
      expect(svg.checked).to.be.false;
    });

    [
      'Acrobat.jpg',
      'acrobat.jpg',
      'acrobat-family.jpg',
      'acrobat-v01.jpg',
      'acrobat-152x85.jpg',
      'ACROBAT-01.JPEG',
      'media_1a2b3c.png',
    ].forEach((filename) => {
      it(`allows GLaaS-compliant image name ${filename}`, () => {
        const src = `https://content.da.live/folder_with_spaces/${filename}?width=100&format=png`;
        const [row] = buildImageRows(`<body><main><img src="${src}"></main></body>`);
        expect(row.eligible).to.be.true;
      });
    });

    [
      'acrobat family.jpg',
      'acrobat_family.jpg',
      'acrobat&family.jpg',
      'acrobat.family.jpg',
      'acrobat/family.jpg',
      'café.jpg',
      ...Array.from('~!@#$%^&*()`;<>?,[]{}\'"|').map((char) => `acrobat${char}family.jpg`),
    ].forEach((filename) => {
      it(`disables image names outside the GLaaS guidelines: ${filename}`, () => {
        const src = `https://content.da.live/org/site/${encodeURIComponent(filename)}`;
        const [row] = buildImageRows(`<body><main><img src="${src}"></main></body>`);
        expect(row.eligible).to.be.false;
        expect(row.ineligibleReason).to.include('Image name does not adhere to GLaaS guidelines.');
      });
    });

    it('lets a Helix 6 media bus image through the GLaaS naming rule', () => {
      const html = pageWithImages('<img src="./media_1a2b3c.png#width=10&height=5">');
      const [row] = buildImageRows(html, { org: ORG, site: SITE });
      expect(row.eligible).to.equal(true);
    });

    it('dedupes the same image appearing more than once on the page', () => {
      const src = 'https://content.da.live/org/site/media_abc.png';
      const html = `<body><main>
        <img src="${src}">
        <img src="${src}">
      </main></body>`;
      expect(buildImageRows(html)).to.have.length(1);
    });

    it('flags content.da.live and admin.da.live images as needing an authenticated fetch', () => {
      const daLiveSrc = 'https://content.da.live/org/site/media_abc.png';
      const adminSrc = 'https://admin.da.live/source/org/site/media_def.png';
      const aemPageSrc = 'https://main--site--org.aem.page/media_ghi.jpg';
      const html = `<body><main><img src="${daLiveSrc}"><img src="${adminSrc}"><img src="${aemPageSrc}"></main></body>`;

      const rows = buildImageRows(html);
      expect(rows.find((row) => row.src === daLiveSrc).needsAuthenticatedFetch).to.be.true;
      expect(rows.find((row) => row.src === adminSrc).needsAuthenticatedFetch).to.be.true;
      expect(rows.find((row) => row.src === aemPageSrc).needsAuthenticatedFetch).to.be.false;
    });

    it('rewrites an aem.page src thumbnail to preview.da.live and records its preview host', () => {
      const aemPageSrc = 'https://main--site--org.aem.page/media_abc.jpg';
      const html = `<body><main><img src="${aemPageSrc}"></main></body>`;

      const [row] = buildImageRows(html);
      expect(row.thumbnail).to.equal(`${getLivePreviewUrl('org', 'site', 'main')}/media_abc.jpg`);
      expect(row.previewHost).to.deep.equal({ ref: 'main', repo: 'site', org: 'org' });
    });
  });

  describe('buildVideoRows', () => {
    it('lists only supported unique anchors, restoring saved selections without fetching metadata', () => {
      const src = 'https://video.tv.adobe.com/v/333754?autoplay=false#t=10';
      const stage = 'https://stage-video.tv.adobe.com/v/32079';
      const html = writeVideoSelections(`<body><main>
        <a href="${src}">Video</a><a href="${src}">Repeat</a>
        <a href="${stage}">Stage</a><a href="https://example.com/video">Other</a>
        <iframe src="https://video.tv.adobe.com/v/4"></iframe>
      </main></body>`, [{ src, translate: 'true' }]);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const fetchStub = sinon.stub(window, 'fetch');
      expect(buildVideoRows(doc)).to.deep.equal([
        { src, checked: true },
        { src: stage, checked: false },
      ]);
      expect(fetchStub.called).to.be.false;
    });

    it('builds image and video rows from the same document without parsing again', () => {
      const imageSrc = 'https://content.da.live/org/site/a.png';
      const src = 'https://video.tv.adobe.com/v/1';
      const doc = new DOMParser().parseFromString(
        `<body><main><img src="${imageSrc}"><a href="${src}">Video</a></main></body>`,
        'text/html',
      );
      const parseSpy = sinon.spy(DOMParser.prototype, 'parseFromString');
      expect(buildImageRows(doc)[0].src).to.equal(imageSrc);
      expect(buildVideoRows(doc)).to.deep.equal([{ src, checked: false }]);
      expect(parseSpy.called).to.be.false;
    });

    it('normalizes and deduplicates selection URLs without losing query or fragment values', () => {
      const original = 'https://video.tv.adobe.com/v/1?title=First Last#PartOne';
      const normalized = new URL(original).href;
      const html = writeVideoSelections(
        `<body><main><a href="${original}">Video</a><a href="${normalized}">Repeat</a></main></body>`,
        [{ src: original, translate: 'true' }],
      );
      expect(buildVideoRows(new DOMParser().parseFromString(html, 'text/html')))
        .to.deep.equal([{ src: normalized, checked: true }]);
    });
  });

  describe('resolveAuthenticatedThumbnails', () => {
    it('replaces a DA-internal row thumbnail with an object URL fetched using the bearer token', async () => {
      const daLiveSrc = 'https://content.da.live/org/site/media_abc.png';
      const blob = new Blob(['fake-image-bytes'], { type: 'image/png' });
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response(blob, { status: 200 }));

      const html = `<body><main><img src="${daLiveSrc}"></main></body>`;
      const rows = buildImageRows(html);
      await resolveAuthenticatedThumbnails(rows, TOKEN);

      expect(fetchStub.calledOnce).to.be.true;
      const [url, opts] = fetchStub.firstCall.args;
      expect(url).to.equal(daLiveSrc);
      expect(opts.headers.Authorization).to.equal(`Bearer ${TOKEN}`);
      expect(rows[0].thumbnail).to.match(/^blob:/);
    });

    it('leaves non-DA-internal rows untouched', async () => {
      const aemPageSrc = 'https://main--site--org.aem.page/media_abc.jpg';
      const fetchStub = sinon.stub(window, 'fetch');
      const html = `<body><main><img src="${aemPageSrc}"></main></body>`;
      const rows = buildImageRows(html);
      const originalThumbnail = rows[0].thumbnail;

      await resolveAuthenticatedThumbnails(rows, TOKEN);

      expect(fetchStub.called).to.be.false;
      expect(rows[0].thumbnail).to.equal(originalThumbnail);
    });

    it('falls back to the raw src when the authenticated fetch fails', async () => {
      const daLiveSrc = 'https://content.da.live/org/site/media_abc.png';
      sinon.stub(window, 'fetch').resolves(new Response('', { status: 401 }));

      const html = `<body><main><img src="${daLiveSrc}"></main></body>`;
      const rows = buildImageRows(html);
      await resolveAuthenticatedThumbnails(rows, TOKEN);

      expect(rows[0].thumbnail).to.equal(daLiveSrc);
    });
  });

  describe('saveSelections', () => {
    const videoSrc = 'https://video.tv.adobe.com/v/333754?autoplay=false';
    const stageSrc = 'https://stage-video.tv.adobe.com/v/32079';
    const videoRows = (html) => buildVideoRows(new DOMParser().parseFromString(html, 'text/html'));

    function stubServerHtml(getCurrentHtml, { onSave } = {}) {
      return sinon.stub(window, 'fetch').callsFake(async (url, opts = {}) => {
        if (String(url) !== SOURCE_URL) return new Response('', { status: 404 });
        if (opts.method === 'POST') {
          await onSave?.(opts);
          return new Response('', { status: 200 });
        }
        return new Response(getCurrentHtml(), { status: 200 });
      });
    }

    it('saves image and video selections in a single page update', async () => {
      const imageSrc = 'https://content.da.live/org/site/a.png';
      const html = `<body><main><img src="${imageSrc}"><a href="${videoSrc}">Video</a></main></body>`;
      let savedHtml;
      const fetchStub = stubServerHtml(() => html, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialRows = buildImageRows(html);
      const initialVideoRows = videoRows(html);
      const result = await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows,
        currentRows: initialRows.map((row) => ({ ...row, checked: true })),
        initialVideoRows,
        currentVideoRows: initialVideoRows.map((row) => ({ ...row, checked: true })),
      });
      expect(result.ok).to.be.true;
      expect([...parseSelections(savedHtml)]).to.deep.equal([imageSrc]);
      expect([...parseVideoSelections(savedHtml)]).to.deep.equal([videoSrc]);
      expect(savedHtml).to.include(`<a href="${videoSrc}">Video</a>`);
      expect(fetchStub.callCount).to.equal(2);
    });

    it('preserves concurrently selected videos, including links added after the panel opened', async () => {
      const html = `<body><main><a href="${videoSrc}">Video</a></main></body>`;
      const latest = writeVideoSelections(
        `<body><main><a href="${videoSrc}">Video</a><a href="${stageSrc}">New video</a><p>Concurrent edit</p></main></body>`,
        [{ src: stageSrc, translate: 'true' }],
      );
      let savedHtml;
      stubServerHtml(() => latest, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialVideoRows = videoRows(html);
      await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows: [],
        currentRows: [],
        initialVideoRows,
        currentVideoRows: initialVideoRows.map((row) => ({ ...row, checked: true })),
      });
      expect([...parseVideoSelections(savedHtml)]).to.have.members([videoSrc, stageSrc]);
      expect(savedHtml).to.include('<p>Concurrent edit</p>');
    });

    it('preserves a concurrent change to a video left untouched in this session', async () => {
      const html = `<body><main><a href="${videoSrc}">Video</a></main></body>`;
      const latest = writeVideoSelections(html, [{ src: videoSrc, translate: 'true' }]);
      let savedHtml;
      stubServerHtml(() => latest, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows: [],
        currentRows: [],
        initialVideoRows: videoRows(html),
        currentVideoRows: videoRows(html),
      });
      expect([...parseVideoSelections(savedHtml)]).to.deep.equal([videoSrc]);
    });

    it('does not reselect a video link deleted while the panel was open', async () => {
      const html = `<body><main><a href="${videoSrc}">Video</a></main></body>`;
      const latest = writeVideoSelections(
        '<body><main><p>Video removed</p></main></body>',
        [{ src: videoSrc, translate: 'true' }],
      );
      let savedHtml;
      stubServerHtml(() => latest, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialVideoRows = videoRows(html);
      await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows: [],
        currentRows: [],
        initialVideoRows,
        currentVideoRows: initialVideoRows.map((row) => ({ ...row, checked: true })),
      });
      expect([...parseVideoSelections(savedHtml)]).to.deep.equal([]);
      expect(savedHtml).to.include('<div>loc-videos</div><div>[]</div>');
      expect(savedHtml).to.include('<p>Video removed</p>');
    });

    it('clears video selections explicitly and reopens unchecked without clearing images', async () => {
      const imageSrc = 'https://content.da.live/org/site/a.png';
      const html = writeVideoSelections(
        pageWithImages(
          `<img src="${imageSrc}"><a href="${videoSrc}">Video</a>`,
          [{ src: imageSrc, translate: 'true' }],
        ),
        [{ src: videoSrc, translate: 'true' }],
      );
      let savedHtml;
      stubServerHtml(() => html, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialRows = buildImageRows(html);
      const initialVideoRows = videoRows(html);
      await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows,
        currentRows: initialRows,
        initialVideoRows,
        currentVideoRows: initialVideoRows.map((row) => ({ ...row, checked: false })),
      });
      expect(savedHtml).to.include('<div>loc-videos</div><div>[]</div>');
      expect(videoRows(savedHtml)).to.deep.equal([{ src: videoSrc, checked: false }]);
      expect([...parseSelections(savedHtml)]).to.deep.equal([imageSrc]);
    });

    it('leaves video metadata unchanged for existing image-only callers', async () => {
      const html = writeVideoSelections(
        `<body><main><a href="${videoSrc}">Video</a></main></body>`,
        [{ src: videoSrc, translate: 'true' }],
      );
      let savedHtml;
      stubServerHtml(() => html, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      await saveSelections({
        org: ORG, site: SITE, path: PATH, token: TOKEN, initialRows: [], currentRows: [],
      });
      expect([...parseVideoSelections(savedHtml)]).to.deep.equal([videoSrc]);
    });

    it('reports a failed combined image/video save', async () => {
      const fetchStub = sinon.stub(window, 'fetch');
      fetchStub.onFirstCall().resolves(new Response('<body><main></main></body>'));
      fetchStub.onSecondCall().resolves(new Response('', { status: 503 }));
      const result = await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows: [],
        currentRows: [],
        initialVideoRows: [],
        currentVideoRows: [],
      });
      expect(result).to.deep.equal({ ok: false, status: 503 });
    });

    it('marks a previously-unmarked image true and saves it', async () => {
      const src = 'https://content.da.live/org/site/media_abc.png';
      const initialHtml = `<body><main><img src="${src}"></main></body>`;
      let savedHtml;
      stubServerHtml(() => initialHtml, {
        onSave: async (opts) => {
          savedHtml = await opts.body.get('data').text();
        },
      });

      const initialRows = buildImageRows(initialHtml);
      const currentRows = initialRows.map((row) => ({ ...row, checked: true }));

      const result = await saveSelections({
        org: ORG, site: SITE, path: PATH, token: TOKEN, initialRows, currentRows,
      });

      expect(result.ok).to.be.true;
      expect(parseSelections(savedHtml).has(src)).to.be.true;
    });

    it('preserves a concurrent change to a different image made by another session', async () => {
      const srcA = 'https://content.da.live/org/site/a.png';
      const srcB = 'https://content.da.live/org/site/b.png';
      const initialHtml = pageWithImages(`<img src="${srcA}"><img src="${srcB}">`);
      // By the time we save, someone else has already marked B true server-side.
      const latestHtml = pageWithImages(
        `<img src="${srcA}"><img src="${srcB}">`,
        [{ src: srcB, translate: 'true' }],
      );

      let savedHtml;
      stubServerHtml(() => latestHtml, {
        onSave: async (opts) => {
          savedHtml = await opts.body.get('data').text();
        },
      });

      const initialRows = buildImageRows(initialHtml);
      // This session only marks A true; never touches B.
      const currentRows = initialRows.map((row) => (
        row.src === srcA ? { ...row, checked: true } : row
      ));

      await saveSelections({
        org: ORG, site: SITE, path: PATH, token: TOKEN, initialRows, currentRows,
      });

      const saved = parseSelections(savedHtml);
      expect(saved.has(srcA)).to.be.true;
      expect(saved.has(srcB)).to.be.true;
    });

    it('prunes a previously-marked image that has since been removed from the page', async () => {
      const srcA = 'https://content.da.live/org/site/a.png';
      const srcDeleted = 'https://content.da.live/org/site/deleted.png';
      const initialHtml = pageWithImages(`<img src="${srcA}">`);
      // srcDeleted was marked true previously but the <img> is gone from the page now.
      const latestHtml = pageWithImages(
        `<img src="${srcA}">`,
        [{ src: srcDeleted, translate: 'true' }],
      );

      let savedHtml;
      stubServerHtml(() => latestHtml, {
        onSave: async (opts) => {
          savedHtml = await opts.body.get('data').text();
        },
      });

      const initialRows = buildImageRows(initialHtml);
      const currentRows = initialRows.map((row) => ({ ...row, checked: true }));

      await saveSelections({
        org: ORG, site: SITE, path: PATH, token: TOKEN, initialRows, currentRows,
      });

      const saved = parseSelections(savedHtml);
      expect(saved.has(srcA)).to.be.true;
      expect(saved.has(srcDeleted)).to.be.false;
    });

    it('returns an error when the latest page content cannot be fetched', async () => {
      sinon.stub(window, 'fetch').resolves(new Response('', { status: 404 }));
      const result = await saveSelections({
        org: ORG, site: SITE, path: PATH, token: TOKEN, initialRows: [], currentRows: [],
      });
      expect(result.error).to.be.a('string');
    });

    it('clears the last selection with no main content edits', async () => {
      const src = 'https://content.da.live/org/site/a.png';
      const html = pageWithImages(`<img src="${src}">`, [{ src, translate: 'true' }]);
      let savedHtml;
      const fetchStub = stubServerHtml(() => html, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialRows = buildImageRows(html);

      const result = await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows,
        currentRows: initialRows.map((row) => ({ ...row, checked: false })),
      });

      expect(result.ok).to.be.true;
      expect(parseSelections(savedHtml).size).to.equal(0);
      expect(savedHtml).to.include('<div>loc-images</div><div>[]</div>');
      expect(fetchStub.callCount).to.equal(2);
    });

    it('keeps images unchecked on reopen when the server preserves omitted metadata', async () => {
      const srcA = 'https://content.da.live/org/site/a.png';
      const srcB = 'https://content.da.live/org/site/b.png';
      let serverHtml = pageWithImages(
        `<img src="${srcA}"><img src="${srcB}">`,
        [{ src: srcA, translate: 'true' }, { src: srcB, translate: 'true' }],
      );
      const initialRows = buildImageRows(serverHtml);
      stubServerHtml(() => serverHtml, {
        onSave: async (opts) => {
          const submittedHtml = await opts.body.get('data').text();
          const doc = new DOMParser().parseFromString(submittedHtml, 'text/html');
          if (doc.querySelector('body > .da-metadata')) serverHtml = submittedHtml;
        },
      });

      const result = await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows,
        currentRows: initialRows.map((row) => ({ ...row, checked: false })),
      });

      expect(result.ok).to.be.true;
      expect(serverHtml).to.include('<div>loc-images</div><div>[]</div>');
      const reopenedHtml = await fetchPageHtml({
        org: ORG, site: SITE, path: PATH, token: TOKEN,
      });
      expect(buildImageRows(reopenedHtml).map((row) => row.checked)).to.deep.equal([false, false]);
    });

    it('retains the remaining selection when only one image is unchecked', async () => {
      const srcA = 'https://content.da.live/org/site/a.png';
      const srcB = 'https://content.da.live/org/site/b.png';
      const html = pageWithImages(
        `<img src="${srcA}"><img src="${srcB}">`,
        [{ src: srcA, translate: 'true' }, { src: srcB, translate: 'true' }],
      );
      let savedHtml;
      stubServerHtml(() => html, {
        onSave: async (opts) => { savedHtml = await opts.body.get('data').text(); },
      });
      const initialRows = buildImageRows(html);
      const result = await saveSelections({
        org: ORG,
        site: SITE,
        path: PATH,
        token: TOKEN,
        initialRows,
        currentRows: initialRows.map((row) => ({ ...row, checked: row.src === srcB })),
      });

      expect(result.ok).to.be.true;
      expect([...parseSelections(savedHtml)]).to.deep.equal([srcB]);
    });
  });
});
