import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  checkSiteImageAccess, checkPreviewImage, getSitePreviewImageUrl, createPreviewVerifier,
  sortMediaData, deduplicateMediaByHash, formatDateTime,
} from '../../../nx/blocks/media-library/core/utils.js';

describe('utils', () => {
  it('preserves date formatting for strings, timestamps, Date objects and invalid values', () => {
    const date = new Date('2026-12-10T12:39:00Z');
    const expected = date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    [date.toISOString(), date.getTime(), date].forEach((value) => {
      expect(formatDateTime(value)).to.equal(expected);
    });
    [undefined, null, '', 0].forEach((value) => {
      expect(formatDateTime(value)).to.equal('Unknown');
    });
    ['invalid', new Date(NaN)].forEach((value) => {
      expect(formatDateTime(value)).to.equal('Invalid Date');
    });
  });

  describe('preview image access', () => {
    let fetchStub;

    beforeEach(() => {
      fetchStub = sinon.stub(window, 'fetch');
    });

    afterEach(() => {
      fetchStub.restore();
    });

    it('checks only images belonging to the current site', () => {
      expect(getSitePreviewImageUrl({
        url: 'https://main--site--org.aem.page/image.png',
      }, 'org', 'site')).to.equal('https://main--site--org.aem.page/image.png');
      expect(getSitePreviewImageUrl({ url: '/image.png' }, 'org', 'site'))
        .to.equal('https://main--site--org.aem.page/image.png');
      expect(getSitePreviewImageUrl({
        url: 'https://example.com/media_test.png',
      }, 'org', 'site')).to.equal(null);
      expect(getSitePreviewImageUrl({
        url: 'https://main--site--org.aem.page/document.pdf',
      }, 'org', 'site')).to.equal(null);
    });

    it('distinguishes denied previews, missing images, and inconclusive checks', async () => {
      fetchStub.onCall(0).resolves(new Response(null, { status: 401 }));
      fetchStub.onCall(1).resolves(new Response(null, { status: 403 }));
      fetchStub.onCall(2).resolves(new Response(null, { status: 404 }));
      fetchStub.onCall(3).resolves(new Response(null, { status: 503 }));
      fetchStub.onCall(4).rejects(new TypeError('Network unavailable'));
      fetchStub.onCall(5).resolves(new Response(null, { status: 200 }));
      const href = 'https://main--site--org.preview.da.live/media_test.png';

      expect(await checkPreviewImage(href)).to.deep.equal({ authFailed: true, status: 401 });
      expect(await checkPreviewImage(href)).to.deep.equal({ authFailed: true, status: 403 });
      expect(await checkPreviewImage(href)).to.deep.equal({ ok: false, status: 404 });
      expect(await checkPreviewImage(href)).to.include({ status: 503 });
      expect(await checkPreviewImage(href)).to.include({ status: 0 });
      expect(await checkPreviewImage(href)).to.deep.equal({ ok: true, status: 200 });
      expect(fetchStub.firstCall.args[1]).to.include({ credentials: 'include', cache: 'no-store' });
    });
  });

  describe('createPreviewVerifier when the anonymous check is blocked', () => {
    const href = 'https://main--site--org.aem.page/media_123.png';
    let fetchStub;

    const verify = ({ login = 200, image }) => {
      fetchStub = sinon.stub(window, 'fetch').callsFake(async (url) => {
        const status = url.includes('gimme_cookie') ? login : image;
        if (!url.includes('.preview.da.live/') || status === 'blocked') {
          throw new TypeError('Failed to fetch');
        }
        return new Response(null, { status, headers: { 'content-type': 'image/png' } });
      });
      return createPreviewVerifier('org', 'site')(href);
    };

    afterEach(() => fetchStub.restore());

    it('uses the preview site when the login and image check succeed', async () => {
      expect(await verify({ image: 200 }))
        .to.deep.equal({ requiresAuth: true, ok: true, status: 200 });
    });

    it('reports denied access, not a failed check, when the preview site refuses the image', async () => {
      expect(await verify({ image: 401 })).to.include({ authFailed: true, status: 401 });
    });

    it('stays inconclusive when the preview site is blocked or failing too', async () => {
      const blocked = await verify({ login: 'blocked' });
      fetchStub.restore();
      const failing = await verify({ image: 503 });

      expect(blocked).to.include({ status: 0, error: 'Failed to verify authentication.' });
      expect(failing).to.include({ status: 503, error: 'Failed to verify authentication.' });
    });

    it('logs in once for many missing images', async () => {
      await verify({ image: 404 });
      fetchStub.resetHistory();
      const check = createPreviewVerifier('org', 'site');
      for (let i = 0; i < 5; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        expect(await check(`https://main--site--org.aem.page/media_${i}.png`)).to.include({ status: 404 });
      }

      const urls = fetchStub.getCalls().map(({ args }) => String(args[0]));
      expect(urls.filter((url) => url.includes('gimme_cookie'))).to.have.length(1);
      expect(urls.filter((url) => url.includes('/cors?'))).to.have.length(1);
    });

    it('gives up on a proxy that never answers', async () => {
      const timeout = sinon.stub(AbortSignal, 'timeout').callsFake(() => AbortSignal.abort());
      fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, { signal } = {}) => {
        if (url.includes('.preview.da.live/')) return new Response(null, { headers: { 'content-type': 'image/png' } });
        if (!signal) return new Promise(() => {});
        throw signal.reason;
      });
      try {
        expect(await createPreviewVerifier('org', 'site')(href)).to.include({ ok: true });
        const signals = fetchStub.getCalls().map(({ args }) => !!args[1].signal);
        expect(signals).to.deep.equal([true, true, true, true]);
      } finally {
        timeout.restore();
      }
    });
  });

  describe('createPreviewVerifier when the site answers with an error', () => {
    it('reports that error without trying the preview login', async () => {
      const fetchStub = sinon.stub(window, 'fetch').callsFake(async (url) => (
        new Response(null, { status: url.includes('gimme_cookie') ? 403 : 503 })));
      try {
        const result = await createPreviewVerifier('org', 'site')('https://main--site--org.aem.page/media_1.png');
        expect(result).to.include({ status: 503, error: 'Failed to verify authentication.' });
        expect(result.authFailed).to.equal(undefined);
        expect(fetchStub.callCount).to.equal(1);
      } finally {
        fetchStub.restore();
      }
    });
  });

  describe('checkSiteImageAccess', () => {
    let fetchStub;
    const href = 'https://main--site--org.aem.page/image.png';

    beforeEach(() => {
      fetchStub = sinon.stub(window, 'fetch');
    });

    afterEach(() => {
      fetchStub.restore();
    });

    it('checks the actual image without cookies and accepts public redirects', async () => {
      const response = new Response(null, { status: 200 });
      Object.defineProperty(response, 'redirected', { value: true });
      Object.defineProperty(response, 'url', { value: 'https://main--site--org.aem.page/other/image.png' });
      fetchStub.resolves(response);
      expect(await checkSiteImageAccess(href)).to.deep.equal({ requiresAuth: false, status: 200 });
      expect(fetchStub.firstCall.args[0]).to.equal(href);
      expect(fetchStub.firstCall.args[1]).to.include({
        method: 'HEAD', cache: 'no-store', credentials: 'omit',
      });
    });

    it('uses the proxy when a protected response cannot be read due to CORS', async () => {
      fetchStub.onFirstCall().rejects(new TypeError('CORS'));
      fetchStub.onSecondCall().resolves(new Response(null, { status: 401 }));
      expect(await checkSiteImageAccess(href)).to.deep.equal({ requiresAuth: true, status: 401 });
      expect(fetchStub.secondCall.args[0]).to.include(encodeURIComponent(href));
      expect(fetchStub.secondCall.args[1].credentials).to.equal('omit');
    });

    it('distinguishes missing images and inconclusive responses from denied access', async () => {
      fetchStub.onCall(0).resolves(new Response(null, { status: 404 }));
      fetchStub.onCall(1).resolves(new Response(null, { status: 503 }));
      fetchStub.onCall(2).resolves(new Response(null, {
        status: 200, headers: { 'content-type': 'text/html' },
      }));
      fetchStub.onCall(3).rejects(new TypeError('network'));
      fetchStub.onCall(4).rejects(new TypeError('network'));
      expect(await checkSiteImageAccess(href)).to.deep.equal({ missing: true, status: 404 });
      expect(await checkSiteImageAccess(href)).to.include({ status: 503, error: 'Failed to verify authentication.' });
      expect(await checkSiteImageAccess(href)).to.have.property('error');
      expect(await checkSiteImageAccess(href)).to.include({ status: 0, error: 'Failed to verify authentication.' });
    });

    it('does not classify a proxy redirect to another endpoint as public', async () => {
      fetchStub.onFirstCall().rejects(new TypeError('CORS'));
      const response = new Response(null, { status: 200 });
      Object.defineProperty(response, 'url', { value: 'https://da-etc.adobeaem.workers.dev/login' });
      fetchStub.onSecondCall().resolves(response);
      expect(await checkSiteImageAccess(href)).to.include({ status: 0, error: 'Failed to verify authentication.' });
    });
  });

  describe('sortMediaData', () => {
    it('sorts by modifiedTimestamp descending (newest first)', () => {
      const data = [
        { name: 'a.png', modifiedTimestamp: 1000 },
        { name: 'b.png', modifiedTimestamp: 3000 },
        { name: 'c.png', modifiedTimestamp: 2000 },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('b.png');
      expect(sorted[1].name).to.equal('c.png');
      expect(sorted[2].name).to.equal('a.png');
    });

    it('falls back to timestamp when modifiedTimestamp is missing', () => {
      const data = [
        { name: 'a.png', timestamp: 1000 },
        { name: 'b.png', timestamp: 3000 },
        { name: 'c.png', timestamp: 2000 },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('b.png');
      expect(sorted[1].name).to.equal('c.png');
      expect(sorted[2].name).to.equal('a.png');
    });

    it('prefers modifiedTimestamp over timestamp', () => {
      const data = [
        { name: 'a.png', timestamp: 5000, modifiedTimestamp: 1000 },
        { name: 'b.png', timestamp: 1000, modifiedTimestamp: 3000 },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('b.png');
      expect(sorted[1].name).to.equal('a.png');
    });

    it('handles string timestamps safely', () => {
      const data = [
        { name: 'a.png', timestamp: '1000' },
        { name: 'b.png', timestamp: '3000' },
        { name: 'c.png', timestamp: '2000' },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('b.png');
      expect(sorted[1].name).to.equal('c.png');
      expect(sorted[2].name).to.equal('a.png');
    });

    it('handles invalid timestamps by treating as 0', () => {
      const data = [
        { name: 'a.png', timestamp: 'invalid' },
        { name: 'b.png', timestamp: 1000 },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('b.png');
      expect(sorted[1].name).to.equal('a.png');
    });

    it('tie-breaks by doc path depth (shallower first)', () => {
      const data = [
        { name: 'a.png', timestamp: 1000, doc: '/docs/guides/tutorial' },
        { name: 'b.png', timestamp: 1000, doc: '/docs/intro' },
        { name: 'c.png', timestamp: 1000, doc: '/about' },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('c.png'); // depth 1
      expect(sorted[1].name).to.equal('b.png'); // depth 2
      expect(sorted[2].name).to.equal('a.png'); // depth 3
    });

    it('sorts items without doc after items with doc', () => {
      const data = [
        { name: 'a.png', timestamp: 1000, doc: '/docs' },
        { name: 'b.png', timestamp: 1000 },
        { name: 'c.png', timestamp: 1000, doc: '/about' },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].doc).to.exist;
      expect(sorted[1].doc).to.exist;
      expect(sorted[2].doc).to.be.undefined;
    });

    it('tie-breaks by name alphabetically when depth is equal', () => {
      const data = [
        { name: 'zebra.png', timestamp: 1000, doc: '/docs' },
        { name: 'apple.png', timestamp: 1000, doc: '/blog' },
        { name: 'mango.png', timestamp: 1000, doc: '/news' },
      ];
      const sorted = sortMediaData(data);
      expect(sorted[0].name).to.equal('apple.png');
      expect(sorted[1].name).to.equal('mango.png');
      expect(sorted[2].name).to.equal('zebra.png');
    });

    it('handles empty array', () => {
      const sorted = sortMediaData([]);
      expect(sorted).to.deep.equal([]);
    });

    it('does not mutate original array', () => {
      const data = [
        { name: 'b.png', timestamp: 1000 },
        { name: 'a.png', timestamp: 2000 },
      ];
      const original = [...data];
      sortMediaData(data);
      expect(data).to.deep.equal(original);
    });
  });

  describe('deduplicateMediaByHash', () => {
    it('keeps one entry per hash', () => {
      const data = [
        { hash: 'abc123', name: 'image1.png', timestamp: 1000 },
        { hash: 'abc123', name: 'image2.png', timestamp: 2000 },
        { hash: 'def456', name: 'video.mp4', timestamp: 1500 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(2);
      const hashes = deduped.map((item) => item.hash);
      expect(hashes).to.include('abc123');
      expect(hashes).to.include('def456');
    });

    it('prefers referenced entry over unused entry', () => {
      const data = [
        { hash: 'abc123', name: 'unused.png', doc: '', timestamp: 2000 },
        { hash: 'abc123', name: 'used.png', doc: '/docs/page', timestamp: 1000 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(1);
      expect(deduped[0].name).to.equal('used.png');
    });

    it('prefers newer timestamp when both referenced', () => {
      const data = [
        { hash: 'abc123', name: 'old.png', doc: '/docs/page1', timestamp: 1000 },
        { hash: 'abc123', name: 'new.png', doc: '/docs/page2', timestamp: 3000 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(1);
      expect(deduped[0].name).to.equal('new.png');
    });

    it('prefers newer timestamp when both unused', () => {
      const data = [
        { hash: 'abc123', name: 'old.png', doc: '', timestamp: 1000 },
        { hash: 'abc123', name: 'new.png', doc: '', timestamp: 3000 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(1);
      expect(deduped[0].name).to.equal('new.png');
    });

    it('uses modifiedTimestamp over timestamp for comparison', () => {
      const data = [
        { hash: 'abc123', name: 'old.png', doc: '/page', timestamp: 5000, modifiedTimestamp: 1000 },
        { hash: 'abc123', name: 'new.png', doc: '/page', timestamp: 1000, modifiedTimestamp: 3000 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(1);
      expect(deduped[0].name).to.equal('new.png');
    });

    it('skips entries without hash', () => {
      const data = [
        { hash: '', name: 'no-hash.png', timestamp: 1000 },
        { hash: 'abc123', name: 'with-hash.png', timestamp: 2000 },
        { name: 'missing-hash.png', timestamp: 1500 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(1);
      expect(deduped[0].name).to.equal('with-hash.png');
    });

    it('handles empty array', () => {
      const deduped = deduplicateMediaByHash([]);
      expect(deduped).to.deep.equal([]);
    });

    it('handles null/undefined input', () => {
      expect(deduplicateMediaByHash(null)).to.deep.equal([]);
      expect(deduplicateMediaByHash(undefined)).to.deep.equal([]);
    });

    it('keeps order stable when no duplicates', () => {
      const data = [
        { hash: 'hash1', name: 'a.png', timestamp: 1000 },
        { hash: 'hash2', name: 'b.png', timestamp: 2000 },
        { hash: 'hash3', name: 'c.png', timestamp: 3000 },
      ];
      const deduped = deduplicateMediaByHash(data);
      expect(deduped).to.have.lengthOf(3);
      expect(deduped.map((i) => i.name)).to.deep.equal(['a.png', 'b.png', 'c.png']);
    });
  });
});
