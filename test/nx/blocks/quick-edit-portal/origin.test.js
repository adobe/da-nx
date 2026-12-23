import { expect } from '@esm-bundle/chai';
import { getOriginScope, isPreviewHost, isSiteInScope } from '../../../../nx/blocks/quick-edit-portal/src/origin.js';
import { HLX_ADMIN } from '../../../../nx2/utils/utils.js';

window.localStorage.setItem('nx-ims', 'true');
window.adobeIMS = {
  getAccessToken: () => ({ token: 'test-token' }),
  getProfile: async () => ({}),
};

const PROD = 'https://da.live';
const BRANCH = 'https://main--da-live--adobe.aem.live';

describe('quick-edit portal origins', () => {
  it('lets DA and Experience Workspace origins open any site', () => {
    [
      'https://da.live',
      'https://da.page',
      'https://author.aem.live',
      'https://experience.adobe.com',
      'https://main--da-live--adobe.aem.live',
      'https://my-branch--da-live--adobe.aem.page',
    ].forEach((origin) => {
      const scope = getOriginScope(origin, PROD);
      expect(scope, origin).to.deep.equal({ any: true });
      expect(isSiteInScope(scope, 'org', 'site'), origin).to.be.true;
    });
  });

  it('lets a site host open only its own site', () => {
    [
      'https://main--site--org.aem.page',
      'https://main--site--org.aem.live',
      'https://main--site--org.aem.network',
      'https://main--site--org.preview.da.live',
      'https://feat-1--site--org.stage-preview.da.live',
      'https://snap--main--site--org.aem.reviews',
    ].forEach((origin) => {
      const scope = getOriginScope(origin, PROD);
      expect(scope, origin).to.deep.equal({ org: 'org', site: 'site' });
      expect(isSiteInScope(scope, 'org', 'site'), origin).to.be.true;
      expect(isSiteInScope(scope, 'Org', 'Site'), origin).to.be.true;
      expect(isSiteInScope(scope, 'org', 'other'), origin).to.be.false;
      expect(isSiteInScope(scope, 'other', 'site'), origin).to.be.false;
    });
  });

  it('allows localhost only when the portal is not on da.live', () => {
    expect(getOriginScope('http://localhost:3000', PROD)).to.be.null;
    expect(getOriginScope('http://localhost:3000', BRANCH)).to.deep.equal({ any: true });
    expect(getOriginScope('https://localhost:8000', 'http://localhost:3000')).to.deep.equal({ any: true });
  });

  it('ignores other origins', () => {
    [
      undefined,
      '',
      'null',
      'http://da.live',
      'https://da.live:8443',
      'https://da.live.example.com',
      'https://xda.live',
      'https://site--org.aem.page',
      'https://a--main--site--org.aem.page',
      'https://-main--site--org.aem.page',
      'https://main--site---org.aem.page',
      'https://main--site--org.aem.page.example.com',
      'http://main--site--org.aem.page',
      'https://main--site--org.da.live',
      'https://main--site--org.aem.reviews',
      'https://localhost.example.com',
    ].forEach((origin) => {
      expect(getOriginScope(origin, BRANCH), origin).to.be.null;
      expect(isSiteInScope(getOriginScope(origin, BRANCH), 'org', 'site'), origin).to.be.false;
    });
  });

  describe('configured preview host', () => {
    const origin = 'https://preview.example.com';
    let savedFetch;
    let urls;

    const respond = (reply) => {
      window.fetch = async (url) => {
        urls.push(url);
        return reply();
      };
    };

    beforeEach(() => {
      savedFetch = window.fetch;
      urls = [];
    });

    afterEach(() => { window.fetch = savedFetch; });

    it('accepts only the preview host of the requested site', async () => {
      respond(() => Response.json({ previewHost: 'Preview.example.com', host: 'www.example.com' }));

      expect(await isPreviewHost({ origin, org: 'org', site: 'custom' })).to.be.true;
      expect(await isPreviewHost({ origin: 'http://preview.example.com', org: 'org', site: 'custom' })).to.be.false;
      expect(await isPreviewHost({ origin: 'https://preview.example.com:8443', org: 'org', site: 'custom' })).to.be.false;
      expect(await isPreviewHost({ origin: 'https://preview.example.com.evil.com', org: 'org', site: 'custom' })).to.be.false;
      expect(await isPreviewHost({ origin: 'https://www.example.com', org: 'org', site: 'custom' })).to.be.false;
      expect(urls).to.deep.equal([`${HLX_ADMIN}/sidekick/org/custom/main/config.json`]);
    });

    it('rejects when the site has no preview host or no readable config', async () => {
      respond(() => Response.json({}));
      expect(await isPreviewHost({ origin: 'https://undefined', org: 'org', site: 'nohost' })).to.be.false;
      respond(() => new Response('', { status: 404 }));
      expect(await isPreviewHost({ origin, org: 'org', site: 'noconfig' })).to.be.false;
    });

    it('asks again after a failed request', async () => {
      respond(() => { throw new TypeError('Failed to fetch'); });
      expect(await isPreviewHost({ origin, org: 'org', site: 'retry' })).to.be.false;
      respond(() => new Response('', { status: 503 }));
      expect(await isPreviewHost({ origin, org: 'org', site: 'retry' })).to.be.false;
      respond(() => Response.json({ previewHost: 'preview.example.com' }));
      expect(await isPreviewHost({ origin, org: 'org', site: 'retry' })).to.be.true;
      expect(urls).to.have.length(3);
    });

    it('sends no request for an org or site that could change the path', async () => {
      respond(() => Response.json({ previewHost: 'preview.example.com' }));
      expect(await isPreviewHost({ origin, org: 'org', site: 'x/../../evil/site' })).to.be.false;
      expect(await isPreviewHost({ origin, org: '..', site: 'site' })).to.be.false;
      expect(urls).to.deep.equal([]);
    });
  });
});
