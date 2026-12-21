import { expect } from '@esm-bundle/chai';
import {
  isInternalToSite,
  getDedupeKey,
  isDeliveryStandaloneUrl,
  folderPathFromAssetUrl,
  canonicalizeMediaUrl,
  resolveMediaUrl,
  setMediaHashRuntimeHosts,
  clearMediaHashRuntimeHost,
  preferPreviewForMediaUrl,
  isPreviewPreferredForMediaUrl,
} from '../../../nx/blocks/media-library/core/urls.js';

describe('urls', () => {
  it('repairs previously indexed origin-prefixed absolute links without altering valid paths', () => {
    const target = 'https://da.live/#/adobe/blog/fragments/audiences';
    const origin = 'https://main--blog--adobe.aem.page';
    [target, target.replace('https:', 'https')].forEach((embedded) => {
      const repaired = canonicalizeMediaUrl(`${origin}${embedded}`, 'adobe', 'blog');
      expect(repaired).to.equal(target);
      expect(canonicalizeMediaUrl(repaired, 'adobe', 'blog')).to.equal(target);
    });
    const valid = `${origin}/fragments/https//example`;
    expect(canonicalizeMediaUrl(valid, 'adobe', 'blog')).to.equal(valid);
  });

  describe('initialized media preview host', () => {
    beforeEach(() => clearMediaHashRuntimeHost());
    afterEach(() => clearMediaHashRuntimeHost());

    it('resolves hashed images to standard preview for display and authenticated access', () => {
      setMediaHashRuntimeHosts({ org: 'adobe', repo: 'blog' });
      const path = '/media_abc.png?width=600#height=300';
      [
        path,
        `https://main--blog--adobe.aem.live${path}`,
        `https://main--blog--adobe.aem.page${path}`,
      ].forEach((input) => {
        expect(resolveMediaUrl(input, 'adobe', 'blog'))
          .to.equal(`https://main--blog--adobe.aem.page${path}`);
        expect(resolveMediaUrl(input, 'adobe', 'blog', true))
          .to.equal(`https://main--blog--adobe.preview.da.live${path}`);
      });
    });

    it('keeps hash identity stable when helpers have no site arguments', () => {
      setMediaHashRuntimeHosts({ org: 'adobe', repo: 'blog' });
      const input = 'https://main--blog--adobe.aem.live/media_abc.png';
      expect(canonicalizeMediaUrl(input))
        .to.equal('https://main--blog--adobe.aem.page/media_abc.png');
      expect(getDedupeKey(input)).to.equal('media_abc.png');
    });

    it('preserves named image authoring URLs and external images', () => {
      setMediaHashRuntimeHosts({ org: 'adobe', repo: 'blog' });
      const named = 'https://main--blog--adobe.aem.page/assets/hero.png';
      const external = 'https://cdn.example.com/image.png';
      expect(resolveMediaUrl(named, 'adobe', 'blog')).to.equal(named);
      expect(resolveMediaUrl(external, 'adobe', 'blog', true)).to.equal(external);
    });

    it('clears site preferences and preserves uninitialized worker fallbacks', () => {
      const input = '/media_abc.png';
      setMediaHashRuntimeHosts({ org: 'adobe', repo: 'blog' });
      preferPreviewForMediaUrl(input);
      clearMediaHashRuntimeHost();
      expect(isPreviewPreferredForMediaUrl(input)).to.equal(false);
      expect(resolveMediaUrl(input, 'adobe', 'blog'))
        .to.equal('https://main--blog--adobe.aem.live/media_abc.png');
      expect(resolveMediaUrl(input, 'adobe', 'blog', true))
        .to.equal('https://main--blog--adobe.preview.da.live/media_abc.png');

      setMediaHashRuntimeHosts({ org: 'other', repo: 'site' });
      expect(resolveMediaUrl(input, 'other', 'site'))
        .to.equal('https://main--site--other.aem.page/media_abc.png');
    });
  });

  it('uses the authenticated preview host for same-site named images without rewriting external images', () => {
    expect(resolveMediaUrl('/image.png', 'adobe', 'blog', true))
      .to.equal('https://main--blog--adobe.preview.da.live/image.png');
    expect(resolveMediaUrl('https://cdn.example.com/image.png', 'adobe', 'blog', true))
      .to.equal('https://cdn.example.com/image.png');
  });

  describe('isInternalToSite', () => {
    const org = 'adobe';
    const repo = 'blog';

    it('returns true for repo-relative path', () => {
      expect(isInternalToSite('/docs/guide', org, repo)).to.be.true;
    });

    it('returns true for same org/repo .aem.page URL', () => {
      expect(isInternalToSite('https://main--blog--adobe.aem.page/docs', org, repo)).to.be.true;
    });

    it('returns true for same org/repo .aem.live URL', () => {
      expect(isInternalToSite('https://main--blog--adobe.aem.live/media/image.png', org, repo)).to.be.true;
    });

    it('returns true for URL with org/repo in path', () => {
      expect(isInternalToSite('https://example.com/adobe/blog/media/image.png', org, repo)).to.be.true;
    });

    it('returns true for www.adobe.com internal paths', () => {
      expect(isInternalToSite('https://www.adobe.com/products/photoshop.html', org, repo)).to.be.true;
    });

    it('returns false for www.adobe.com /etc/ paths', () => {
      expect(isInternalToSite('https://www.adobe.com/etc/designs/image.png', org, repo)).to.be.false;
    });

    it('returns false for www.adobe.com /content/dam/ paths', () => {
      expect(isInternalToSite('https://www.adobe.com/content/dam/image.png', org, repo)).to.be.false;
    });

    it('returns false for different repo on .aem.page', () => {
      expect(isInternalToSite('https://main--other--adobe.aem.page/docs', org, repo)).to.be.false;
    });

    it('returns false for different org on .aem.page', () => {
      expect(isInternalToSite('https://main--blog--other.aem.page/docs', org, repo)).to.be.false;
    });

    it('returns false for third-party URL', () => {
      expect(isInternalToSite('https://youtube.com/watch?v=abc', org, repo)).to.be.false;
    });

    it('returns false for protocol-relative URL', () => {
      expect(isInternalToSite('//cdn.example.com/image.png', org, repo)).to.be.false;
    });

    it('returns false when missing org or repo', () => {
      expect(isInternalToSite('/docs/guide', null, repo)).to.be.false;
      expect(isInternalToSite('/docs/guide', org, null)).to.be.false;
      expect(isInternalToSite('/docs/guide', '', repo)).to.be.false;
    });

    it('returns false for empty or null URL', () => {
      expect(isInternalToSite('', org, repo)).to.be.false;
      expect(isInternalToSite(null, org, repo)).to.be.false;
    });
  });

  describe('getDedupeKey', () => {
    it('groups authenticated preview aliases with delivery URLs without merging external assets', () => {
      const paths = ['/media/logo.svg', '/media_abc123.png'];
      paths.forEach((path) => {
        const key = getDedupeKey(`https://main--blog--adobe.aem.page${path}`);
        expect(getDedupeKey(`https://main--blog--adobe.preview.da.live${path}#width=1200&height=300`)).to.equal(key);
        expect(getDedupeKey(`https://main--blog--adobe.aem.live${path}?width=600`)).to.equal(key);
      });
      expect(getDedupeKey('https://example.com/logo.svg')).to.not.equal(
        getDedupeKey('https://other.example/logo.svg'),
      );
    });

    it('returns media hash basename for hashed media URL', () => {
      const url = 'https://main--blog--adobe.aem.live/media/media_123abc456def.png';
      const key = getDedupeKey(url);
      expect(key).to.equal('media_123abc456def.png');
    });

    it('returns media hash basename with query params', () => {
      const url = 'https://main--blog--adobe.aem.live/media/media_abc123.png?width=2000';
      const key = getDedupeKey(url);
      expect(key).to.equal('media_abc123.png');
    });

    it('returns pathname for non-hashed internal path', () => {
      const url = 'https://main--blog--adobe.aem.live/docs/image.png';
      const key = getDedupeKey(url);
      expect(key).to.equal('/docs/image.png');
    });

    it('returns pathname for relative path', () => {
      const url = '/media/logo.svg';
      const key = getDedupeKey(url);
      expect(key).to.equal('/media/logo.svg');
    });

    it('returns full canonical URL for external URLs including query params', () => {
      const url = 'https://example.com/assets/video.mp4?autoplay=1';
      const key = getDedupeKey(url);
      // External URLs keep query params since they may be significant (e.g., YouTube video IDs)
      expect(key).to.equal('https://example.com/assets/video.mp4?autoplay=1');
    });

    it('returns empty string for empty URL', () => {
      expect(getDedupeKey('')).to.equal('');
      expect(getDedupeKey(null)).to.equal('');
    });

    it('handles malformed URLs gracefully', () => {
      const url = 'not-a-valid-url';
      const key = getDedupeKey(url);
      expect(key).to.equal('not-a-valid-url');
    });
  });

  describe('isDeliveryStandaloneUrl', () => {
    const org = 'adobe';
    const repo = 'blog';

    it('returns true for matching .aem.page host', () => {
      expect(isDeliveryStandaloneUrl(
        'https://main--blog--adobe.aem.page/media/media_abc.png',
        org,
        repo,
      )).to.be.true;
    });

    it('returns true for matching .aem.live host', () => {
      expect(isDeliveryStandaloneUrl(
        'https://main--blog--adobe.aem.live/videos/clip.mp4',
        org,
        repo,
      )).to.be.true;
    });

    it('returns true for repo-relative path', () => {
      expect(isDeliveryStandaloneUrl('/media/hero.png', org, repo)).to.be.true;
    });

    it('returns false for third-party host even when path mimics /org/repo/', () => {
      expect(isDeliveryStandaloneUrl(
        'https://example.net/adobe/blog/assets/doc.pdf',
        org,
        repo,
      )).to.be.false;
    });

    it('returns false for external host', () => {
      expect(isDeliveryStandaloneUrl(
        'https://cdn.example.com/static/pic.png',
        org,
        repo,
      )).to.be.false;
    });

    it('returns false for www.adobe.com paths', () => {
      expect(isDeliveryStandaloneUrl(
        'https://www.adobe.com/products/test.html',
        org,
        repo,
      )).to.be.false;
    });

    it('classify from raw only: canonicalize maps www.adobe.com onto delivery host', () => {
      const raw = 'https://www.adobe.com/products/test.html';
      const canon = canonicalizeMediaUrl(raw, org, repo);
      expect(canon).to.include('aem.page');
      expect(isDeliveryStandaloneUrl(raw, org, repo)).to.be.false;
      expect(isDeliveryStandaloneUrl(canon, org, repo)).to.be.true;
    });

    it('returns false when org or repo missing', () => {
      expect(isDeliveryStandaloneUrl(
        'https://main--blog--adobe.aem.page/media/x.png',
        '',
        repo,
      )).to.be.false;
    });
  });

  describe('folderPathFromAssetUrl', () => {
    it('returns parent folder of pathname', () => {
      const folder = folderPathFromAssetUrl(
        'https://main--blog--adobe.aem.page/media/nested/file.png',
        'adobe',
        'blog',
      );
      expect(folder).to.equal('/media/nested');
    });

    it('returns empty string for root file', () => {
      expect(folderPathFromAssetUrl(
        'https://main--blog--adobe.aem.page/top.png',
        'adobe',
        'blog',
      )).to.equal('');
    });
  });
});
