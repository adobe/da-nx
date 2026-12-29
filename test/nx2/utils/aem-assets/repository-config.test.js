import { expect } from '@esm-bundle/chai';

import { getRepositoryConfig, getResponsiveImageConfig, parseMimeRenditions } from '../../../../nx2/utils/aem-assets/repository-config.js';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeSheet(entries) {
  return { ok: true, json: async () => ({ data: entries }) };
}

function makeFetch(responses) {
  return async (url) => {
    // getNx2Api's config.get pings isHlx6 first (HLX_ADMIN/ping/{org}/{site}); check that
    // before the pattern match below, since a ping url can otherwise collide with an
    // org-level config pattern (e.g. '/ping/{org}/{site}' contains '/{org}/').
    if (url.includes('/ping/')) return new Response('', { status: 200 });
    for (const [pattern, response] of Object.entries(responses)) {
      if (url.includes(pattern)) return response;
    }
    return new Response('', { status: 404 });
  };
}

// ---------------------------------------------------------------------------
// getRepositoryConfig
// ---------------------------------------------------------------------------

describe('getRepositoryConfig', () => {
  it('returns tierType author for author- repositoryId', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/author/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p10-e10.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'author');
      expect(cfg.tierType).to.equal('author');
      expect(cfg.repositoryId).to.equal('author-p10-e10.adobeaemcloud.com');
      expect(cfg.assetOrigin).to.equal('publish-p10-e10.adobeaemcloud.com');
      expect(cfg.assetBasePath).to.equal('/adobe/assets');
      expect(cfg.isDmEnabled).to.be.false;
      expect(cfg.isSmartCrop).to.be.false;
      expect(cfg.imageType).to.equal(null);
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('returns tierType delivery for delivery- repositoryId', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/delivery/': makeSheet([
        { key: 'aem.repositoryId', value: 'delivery-p20-e20.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'delivery');
      expect(cfg.tierType).to.equal('delivery');
      expect(cfg.assetOrigin).to.equal('delivery-p20-e20.adobeaemcloud.com');
      expect(cfg.assetBasePath).to.equal('/adobe/assets');
      expect(cfg.isDmEnabled).to.be.true;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets isDmEnabled when aem.asset.dm.delivery is on', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/dmenabled/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p30-e30.adobeaemcloud.com' },
        { key: 'aem.asset.dm.delivery', value: 'on' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'dmenabled');
      expect(cfg.isDmEnabled).to.be.true;
      expect(cfg.assetOrigin).to.equal('delivery-p30-e30.adobeaemcloud.com');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets isSmartCrop when aem.asset.smartcrop.select is on', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/smartcrop/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p40-e40.adobeaemcloud.com' },
        { key: 'aem.asset.smartcrop.select', value: 'on' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'smartcrop');
      expect(cfg.isSmartCrop).to.be.true;
      expect(cfg.isDmEnabled).to.be.true;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('uses custom prod origin when aem.assets.prod.origin is set', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/prodorigin/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p50-e50.adobeaemcloud.com' },
        { key: 'aem.assets.prod.origin', value: 'https://assets.example.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'prodorigin');
      expect(cfg.assetOrigin).to.equal('https://assets.example.com');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets imageType link when aem.assets.image.type is link', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/linktype/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p60-e60.adobeaemcloud.com' },
        { key: 'aem.assets.image.type', value: 'link' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'linktype');
      expect(cfg.imageType).to.equal('link');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('uses custom prod basepath when aem.assets.prod.basepath is set', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/prodbasepath/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p70-e70.adobeaemcloud.com' },
        { key: 'aem.assets.prod.basepath', value: '/my/custom/assets' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'prodbasepath');
      expect(cfg.assetBasePath).to.equal('/my/custom/assets');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('returns null without fetching when owner is absent', async () => {
    const orgFetch = window.fetch;
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('{}');
    };
    try {
      expect(await getRepositoryConfig(undefined, 'site')).to.be.null;
      expect(called).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('returns null when aem.repositoryId is not configured', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({ '/rcfg/missing/': makeSheet([]) });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'missing');
      expect(cfg).to.be.null;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets image/* wildcard in mimeRenditionOverrides when configured via aem.asset.mime.renditions', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/origimg/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p80-e80.adobeaemcloud.com' },
        { key: 'aem.asset.mime.renditions', value: 'image/*:original' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'origimg');
      expect(cfg.mimeRenditionOverrides['image/*']).to.equal('original');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets video/* wildcard in mimeRenditionOverrides when configured via aem.asset.mime.renditions', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/origvid/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p90-e90.adobeaemcloud.com' },
        { key: 'aem.asset.mime.renditions', value: 'video/*:original' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'origvid');
      expect(cfg.mimeRenditionOverrides['video/*']).to.equal('original');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('mimeRenditionOverrides has no wildcard entries when aem.asset.mime.renditions is absent', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/norendition/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p95-e95.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'norendition');
      expect(cfg.mimeRenditionOverrides['image/*']).to.be.undefined;
      expect(cfg.mimeRenditionOverrides['video/*']).to.be.undefined;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('parses aem.asset.mime.renditions and returns mimeRenditionOverrides', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/mimerenditions/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p96-e96.adobeaemcloud.com' },
        { key: 'aem.asset.mime.renditions', value: 'application/x-photoshop:avif, application/pdf:original' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'mimerenditions');
      expect(cfg.mimeRenditionOverrides['application/x-photoshop']).to.equal('avif');
      expect(cfg.mimeRenditionOverrides['application/pdf']).to.equal('original');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('mimeRenditionOverrides is an empty map when aem.asset.mime.renditions is absent', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/nomimekey/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p97-e97.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'nomimekey');
      expect(cfg.mimeRenditionOverrides).to.deep.equal({});
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('siteImageModifiers is null when aem.asset.image.modifiers is absent', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/nomod/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p98-e98.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'nomod');
      expect(cfg.siteImageModifiers).to.equal(null);
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('parses aem.asset.image.modifiers into siteImageModifiers (trimmed, no leading ?)', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/withmod/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p99-e99.adobeaemcloud.com' },
        { key: 'aem.asset.image.modifiers', value: '  ?width=1920&quality=85  ' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('rcfg', 'withmod');
      expect(cfg.siteImageModifiers).to.equal('width=1920&quality=85');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('defaults approvedOnly on for author-backed effective DM opt-out', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/approved-default/site/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p101-e101.adobeaemcloud.com' },
        { key: 'aem.asset.smartcrop.select', value: 'on' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('approved-default', 'site');
      expect(cfg.approvedOnly).to.be.true;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('allows site config to opt out of org approved-only filtering', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/approved-precedence/site/': makeSheet([
        { key: 'aem.asset.dm.approvedonly', value: 'off' },
      ]),
      '/approved-precedence/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p102-e102.adobeaemcloud.com' },
        { key: 'aem.asset.dm.delivery', value: 'on' },
        { key: 'aem.asset.dm.approvedonly', value: 'on' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('approved-precedence', 'site');
      expect(cfg.approvedOnly).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('sets disableLocalUpload only when aem.assets.disableLocalUpload is true', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/rcfg/noupload/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p61-e61.adobeaemcloud.com' },
        { key: 'aem.assets.disableLocalUpload', value: 'TRUE' },
      ]),
      '/rcfg/upload/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p62-e62.adobeaemcloud.com' },
      ]),
    });
    try {
      expect((await getRepositoryConfig('rcfg', 'noupload')).disableLocalUpload).to.be.true;
      expect((await getRepositoryConfig('rcfg', 'upload')).disableLocalUpload).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('allows site config to re-enable uploads over an org disableLocalUpload', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/upload-precedence/site/': makeSheet([
        { key: 'aem.assets.disableLocalUpload', value: 'false' },
      ]),
      '/upload-precedence/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p63-e63.adobeaemcloud.com' },
        { key: 'aem.assets.disableLocalUpload', value: 'true' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('upload-precedence', 'site');
      expect(cfg.disableLocalUpload).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('allows site config to enable approved-only over an org opt-out', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/approved-site-on/site/': makeSheet([
        { key: 'aem.asset.dm.approvedonly', value: 'on' },
      ]),
      '/approved-site-on/': makeSheet([
        { key: 'aem.repositoryId', value: 'author-p103-e103.adobeaemcloud.com' },
        { key: 'aem.asset.dm.delivery', value: 'on' },
        { key: 'aem.asset.dm.approvedonly', value: 'off' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('approved-site-on', 'site');
      expect(cfg.approvedOnly).to.be.true;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('does not apply approvedOnly to delivery tier', async () => {
    const orgFetch = window.fetch;
    window.fetch = makeFetch({
      '/approved-delivery/site/': makeSheet([
        { key: 'aem.repositoryId', value: 'delivery-p104-e104.adobeaemcloud.com' },
      ]),
    });
    try {
      const cfg = await getRepositoryConfig('approved-delivery', 'site');
      expect(cfg.approvedOnly).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });
});

// ---------------------------------------------------------------------------
// parseMimeRenditions
// ---------------------------------------------------------------------------

describe('parseMimeRenditions', () => {
  it('returns an empty map when configValue is null and no defaults provided', () => {
    const result = parseMimeRenditions(null);
    expect(result).to.deep.equal({});
  });

  it('returns a copy of provided defaults when configValue is null', () => {
    const result = parseMimeRenditions(null, { 'image/vnd.adobe.photoshop': 'avif' });
    expect(result).to.deep.equal({ 'image/vnd.adobe.photoshop': 'avif' });
  });

  it('returns a copy of provided defaults when configValue is empty string', () => {
    const result = parseMimeRenditions('', { 'application/x-photoshop': 'avif' });
    expect(result).to.deep.equal({ 'application/x-photoshop': 'avif' });
  });

  it('parses a single mimetype:renditiontype entry', () => {
    const result = parseMimeRenditions('application/pdf:original', {});
    expect(result['application/pdf']).to.equal('original');
  });

  it('parses multiple comma-separated entries', () => {
    const result = parseMimeRenditions('image/vnd.adobe.photoshop:avif, application/pdf:original', {});
    expect(result['image/vnd.adobe.photoshop']).to.equal('avif');
    expect(result['application/pdf']).to.equal('original');
  });

  it('merges config entries on top of defaults', () => {
    const defaults = { 'image/vnd.adobe.photoshop': 'avif', 'application/pdf': 'original' };
    const result = parseMimeRenditions('image/vnd.adobe.photoshop:original', defaults);
    expect(result['image/vnd.adobe.photoshop']).to.equal('original');
    expect(result['application/pdf']).to.equal('original');
  });

  it('normalises mime types and rendition types to lowercase', () => {
    const result = parseMimeRenditions('IMAGE/VND.ADOBE.PHOTOSHOP:AVIF', {});
    expect(result['image/vnd.adobe.photoshop']).to.equal('avif');
  });

  it('ignores entries that are missing the colon separator', () => {
    const result = parseMimeRenditions('application/pdf', {});
    expect(result).to.deep.equal({});
  });

  it('handles extra whitespace around entries and separators', () => {
    const result = parseMimeRenditions('  application/zip : original  ,  text/csv : original  ', {});
    expect(result['application/zip']).to.equal('original');
    expect(result['text/csv']).to.equal('original');
  });

  it('does not mutate the defaults object', () => {
    const defaults = { 'application/pdf': 'original' };
    parseMimeRenditions('application/pdf:avif', defaults);
    expect(defaults['application/pdf']).to.equal('original');
  });
});

// ---------------------------------------------------------------------------
// getResponsiveImageConfig
// ---------------------------------------------------------------------------

function makeMultiSheetWithResponsive(crops) {
  return {
    ok: true,
    json: async () => ({
      ':type': 'multi-sheet',
      data: { data: [] },
      'responsive-images': { data: crops },
    }),
  };
}

// getNx2Api's config.get pings isHlx6 first (HLX_ADMIN/ping/{org}/{site}); answer that with a
// real Response (so its headers.get() call is safe) and defer everything else to `respond`.
function pingSafe(respond) {
  return async (url, opts) => {
    if (String(url).includes('/ping/')) return new Response('', { status: 200 });
    return respond(url, opts);
  };
}

describe('getResponsiveImageConfig', () => {
  it('returns null when owner and repo are both absent', async () => {
    const result = await getResponsiveImageConfig(null, null);
    expect(result).to.be.null;
  });

  it('returns false without fetching when owner is absent', async () => {
    const orgFetch = window.fetch;
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('{}');
    };
    try {
      expect(await getResponsiveImageConfig(undefined, 'site')).to.be.false;
      expect(called).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('returns false when config has no responsive-images sheet', async () => {
    const orgFetch = window.fetch;
    window.fetch = pingSafe(async () => ({ ok: true, json: async () => ({ data: [] }) }));
    try {
      const result = await getResponsiveImageConfig('ri1', 'none');
      expect(result).to.be.false;
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('parses crops string into array from responsive-images sheet', async () => {
    const orgFetch = window.fetch;
    window.fetch = pingSafe(async () => makeMultiSheetWithResponsive([
      { name: 'Full Width', position: 'everywhere', crops: 'desktop, mobile' },
    ]));
    try {
      const result = await getResponsiveImageConfig('ri2', 'crops');
      expect(result).to.be.an('array');
      expect(result[0].name).to.equal('Full Width');
      expect(result[0].crops).to.deep.equal(['desktop', 'mobile']);
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('handles crops with no spaces around comma', async () => {
    const orgFetch = window.fetch;
    window.fetch = pingSafe(async () => makeMultiSheetWithResponsive([
      { name: 'Tight', position: 'hero', crops: 'small,medium,large' },
    ]));
    try {
      const result = await getResponsiveImageConfig('ri3', 'tight');
      expect(result[0].crops).to.deep.equal(['small', 'medium', 'large']);
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('falls back to org-level config when repo config has no responsive-images', async () => {
    const orgFetch = window.fetch;
    window.fetch = pingSafe((url) => {
      if (url.includes('/ri4/fallback/')) return { ok: true, json: async () => ({ data: [] }) };
      return makeMultiSheetWithResponsive([
        { name: 'Org Wide', position: 'outside-blocks', crops: 'wide' },
      ]);
    });
    try {
      const result = await getResponsiveImageConfig('ri4', 'fallback');
      expect(result[0].name).to.equal('Org Wide');
    } finally {
      window.fetch = orgFetch;
    }
  });
});

describe('getRepositoryConfig imageType', () => {
  const REPO_ID = { key: 'aem.repositoryId', value: 'author-p60-e60.adobeaemcloud.com' };
  const TYPE_LINK = { key: 'aem.assets.image.type', value: 'link' };
  const FLAG_ON = { key: 'aem.assets.image.linkAsImage', value: 'true' };
  const FLAG_OFF = { key: 'aem.assets.image.linkAsImage', value: 'false' };

  const multiSheet = ({ data = [], flags } = {}) => {
    const names = flags ? ['data', 'flags'] : ['data'];
    const json = {
      ':type': 'multi-sheet',
      ':names': names,
      data: { data },
    };
    if (flags) json.flags = { data: flags };
    return { ok: true, json: async () => json };
  };

  const resolve = async (org, site, { siteSheets, orgSheets }) => {
    const orgFetch = window.fetch;
    window.fetch = async (url) => {
      if (url.includes('/ping/')) return new Response('', { status: 200 });
      if (url.includes(`/${org}/${site}/`) || url.endsWith(`/${org}/${site}`)) return multiSheet(siteSheets);
      return multiSheet(orgSheets);
    };
    try {
      return await getRepositoryConfig(org, site);
    } finally {
      window.fetch = orgFetch;
    }
  };

  it('keeps deprecated insertAsLink true for link and editable-link', async () => {
    const plain = await resolve('imgt-d1', 'a', { siteSheets: { data: [REPO_ID, TYPE_LINK] } });
    const editable = await resolve('imgt-d2', 'a', {
      siteSheets: { data: [REPO_ID, TYPE_LINK], flags: [FLAG_ON] },
    });
    expect(plain.insertAsLink).to.equal(true);
    expect(editable.insertAsLink).to.equal(true);
  });

  it('keeps deprecated insertAsLink false when type is not link', async () => {
    const cfg = await resolve('imgt-d3', 'a', { siteSheets: { data: [REPO_ID] } });
    expect(cfg.insertAsLink).to.equal(false);
  });

  it('is editable-link when type is link and the flag is true', async () => {
    const cfg = await resolve('imgt1', 'a', {
      siteSheets: { data: [REPO_ID, TYPE_LINK], flags: [FLAG_ON] },
    });
    expect(cfg.imageType).to.equal('editable-link');
  });

  it('is link when type is link and the flag is absent', async () => {
    const cfg = await resolve('imgt2', 'a', { siteSheets: { data: [REPO_ID, TYPE_LINK] } });
    expect(cfg.imageType).to.equal('link');
  });

  it('is link when type is link and the flag is not true', async () => {
    const cfg = await resolve('imgt3', 'a', {
      siteSheets: {
        data: [REPO_ID, TYPE_LINK],
        flags: [FLAG_OFF],
      },
    });
    expect(cfg.imageType).to.equal('link');
  });

  it('is null when the flag is true but type is not link', async () => {
    const cfg = await resolve('imgt4', 'a', { siteSheets: { data: [REPO_ID], flags: [FLAG_ON] } });
    expect(cfg.imageType).to.equal(null);
  });

  it('is null when neither setting is present', async () => {
    const cfg = await resolve('imgt5', 'a', { siteSheets: { data: [REPO_ID] } });
    expect(cfg.imageType).to.equal(null);
  });

  it('ignores the flag key when it is in the data sheet instead of flags', async () => {
    const cfg = await resolve('imgt6', 'a', { siteSheets: { data: [REPO_ID, TYPE_LINK, FLAG_ON] } });
    expect(cfg.imageType).to.equal('link');
  });

  it('reads the flag from org config when the site config has none', async () => {
    const cfg = await resolve('imgt7', 'a', {
      siteSheets: { data: [REPO_ID, TYPE_LINK] },
      orgSheets: { flags: [FLAG_ON] },
    });
    expect(cfg.imageType).to.equal('editable-link');
  });

  it('reads the flag from a config that has only a flags sheet', async () => {
    const orgFetch = window.fetch;
    window.fetch = async (url) => {
      if (url.includes('/ping/')) return new Response('', { status: 200 });
      if (url.includes('/imgt-single/a/')) {
        return new Response(JSON.stringify({ ':type': 'sheet', ':sheetname': 'flags', data: [FLAG_ON] }));
      }
      return makeSheet([REPO_ID, TYPE_LINK]);
    };
    try {
      expect((await getRepositoryConfig('imgt-single', 'a')).imageType).to.equal('editable-link');
    } finally {
      window.fetch = orgFetch;
    }
  });

  it('lets a site flag override the org flag', async () => {
    const cfg = await resolve('imgt8', 'a', {
      siteSheets: {
        data: [REPO_ID, TYPE_LINK],
        flags: [FLAG_OFF],
      },
      orgSheets: { flags: [FLAG_ON] },
    });
    expect(cfg.imageType).to.equal('link');
  });

  it('matches the link type case-insensitively', async () => {
    const upper = { key: 'aem.assets.image.type', value: 'LINK' };
    const plain = await resolve('imgt12', 'a', { siteSheets: { data: [REPO_ID, upper] } });
    const editable = await resolve('imgt13', 'a', {
      siteSheets: { data: [REPO_ID, upper], flags: [FLAG_ON] },
    });
    expect(plain.imageType).to.equal('link');
    expect(editable.imageType).to.equal('editable-link');
  });

  it('skips a malformed flags row', async () => {
    const cfg = await resolve('imgt14', 'a', {
      siteSheets: { data: [REPO_ID, TYPE_LINK], flags: [{ value: 'true' }, FLAG_ON] },
    });
    expect(cfg.imageType).to.equal('editable-link');
  });

  it('falls back to link when the flags sheet is not a list', async () => {
    const cfg = await resolve('imgt15', 'a', {
      siteSheets: { data: [REPO_ID, TYPE_LINK], flags: 5 },
    });
    expect(cfg.imageType).to.equal('link');
  });
});
