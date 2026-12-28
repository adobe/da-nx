import { expect } from '@esm-bundle/chai';
import { AEM_API, DA_ADMIN, HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import {
  calls, installFetch, restoreFetch, lastCall,
} from '../../../nx2/mocks/fetch.js';
import { getInitSite, getOrgSite, loadDocSource } from '../../../../nx/blocks/quick-edit-portal/src/source.js';

let counter = 0;
const makeOrgSite = () => {
  counter += 1;
  return { org: `qe-org-${counter}-${Math.floor(Math.random() * 1e6)}`, site: `qe-site-${counter}` };
};

describe('quick-edit portal source', () => {
  afterEach(() => restoreFetch());

  describe('getOrgSite', () => {
    it('reads org and site from a da content mountpoint', () => {
      expect(getOrgSite('https://content.da.live/scdemos/demo/')).to.deep.equal({
        org: 'scdemos', site: 'demo',
      });
    });

    it('reads org and site from a source bus mountpoint', () => {
      expect(getOrgSite('https://api.aem.live/scdemos/sites/demo-hlx6/source')).to.deep.equal({
        org: 'scdemos', site: 'demo-hlx6',
      });
    });

    it('reads org and site from a source bus mountpoint with a trailing slash', () => {
      expect(getOrgSite('https://api.aem.live/scdemos/sites/demo-hlx6/source/')).to.deep.equal({
        org: 'scdemos', site: 'demo-hlx6',
      });
    });

    it('returns no site for a mountpoint without one', () => {
      expect(getOrgSite('https://content.da.live/scdemos/').site).to.equal(undefined);
    });
  });

  describe('getInitSite', () => {
    it('reads org and site from the mountpoint url without an upgrade check', async () => {
      installFetch({ pingHlx6: true });
      expect(await getInitSite({ mountpoint: `${AEM_API}/scdemos/sites/demo-hlx6/source`, owner: 'x', repo: 'y' }))
        .to.deep.equal({ org: 'scdemos', site: 'demo-hlx6' });
      expect(await getInitSite({ mountpoint: 'https://content.da.live/scdemos/demo/' }))
        .to.deep.equal({ org: 'scdemos', site: 'demo' });
      expect(calls.length).to.equal(0);
    });

    it('uses owner and repo without a url when the site is on helix 6', async () => {
      installFetch({ pingHlx6: true });
      const { org: owner, site: repo } = makeOrgSite();
      expect(await getInitSite({ owner, repo, mountpoints: [] }))
        .to.deep.equal({ org: owner, site: repo });
    });

    it('finds no site without a url on a legacy site, even with apiUpgrade', async () => {
      installFetch();
      const { org: owner, site: repo } = makeOrgSite();
      const config = { owner, repo, apiUpgrade: true, mountpoints: [] };
      expect(await getInitSite(config)).to.deep.equal({});
    });

    it('finds no site when the upgrade check fails', async () => {
      restoreFetch();
      const savedFetch = window.fetch;
      window.fetch = async () => { throw new TypeError('Failed to fetch'); };
      const { org: owner, site: repo } = makeOrgSite();
      const site = await getInitSite({ owner, repo, apiUpgrade: true });
      window.fetch = savedFetch;
      expect(site).to.deep.equal({});
    });

    it('finds no site without a mountpoint url or owner and repo', async () => {
      installFetch({ pingHlx6: true });
      expect(await getInitSite({ owner: 'scdemos' })).to.deep.equal({});
      expect(await getInitSite(undefined)).to.deep.equal({});
      expect(calls.length).to.equal(0);
    });
  });

  describe('loadDocSource', () => {
    it('uses the source bus url on hlx6, the same url the da-live canvas names its room with', async () => {
      installFetch({ pingHlx6: true, body: '{ "preview": { "permissions": ["read", "write"] } }' });
      const { org, site } = makeOrgSite();
      const result = await loadDocSource({ org, site, pathname: '/drafts/page' });

      const expected = `${AEM_API}/${org}/sites/${site}/source/drafts/page.html`;
      expect(result.sourceUrl).to.equal(expected);
      expect(calls.find((c) => c.method === 'HEAD').url).to.equal(expected);
      expect(result.permissions).to.deep.equal(['read', 'write']);
      expect(calls.some((c) => c.url.startsWith(DA_ADMIN))).to.equal(false);
    });

    it('takes the permissions of a hlx6 document from its status', async () => {
      installFetch({ pingHlx6: true, body: '{ "preview": { "permissions": ["list", "read"] } }' });
      const { org, site } = makeOrgSite();
      const { permissions } = await loadDocSource({ org, site, pathname: '/drafts/' });
      expect(permissions).to.deep.equal(['list', 'read']);
      expect(calls.some((c) => c.url === `${AEM_API}/${org}/sites/${site}/status/drafts/`)).to.equal(true);
    });

    it('grants no write when the hlx6 status has no preview permissions', async () => {
      installFetch({ pingHlx6: true, body: '{ "preview": { "status": 403 } }' });
      const { permissions } = await loadDocSource({ ...makeOrgSite(), pathname: '/page' });
      expect(permissions).to.deep.equal(['read']);
    });

    it('fails when the hlx6 status cannot be read', async () => {
      installFetch({ pingHlx6: true });
      const sourceFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url.includes('/status/')) return new Response('', { status: 503 });
        return sourceFetch(url, opts);
      };
      let message;
      try {
        await loadDocSource({ ...makeOrgSite(), pathname: '/page' });
      } catch (error) {
        message = error.message;
      }
      expect(message).to.equal('Could not read the permissions (503)');
    });

    it('waits as long as a rate limited hlx6 status asks before it reads the permissions again', async () => {
      installFetch({ pingHlx6: true, body: '{ "preview": { "permissions": ["read", "write"] } }' });
      const sourceFetch = window.fetch;
      const times = [];
      window.fetch = async (url, opts) => {
        if (!url.includes('/status/')) return sourceFetch(url, opts);
        times.push(Date.now());
        if (times.length > 1) return sourceFetch(url, opts);
        return new Response('', { status: 429, headers: { 'retry-after': '0.5' } });
      };
      const { permissions } = await loadDocSource({ ...makeOrgSite(), pathname: '/page' });
      expect(permissions).to.deep.equal(['read', 'write']);
      expect(times.length).to.equal(2);
      expect(times[1] - times[0]).to.be.at.least(490);
    });

    it('uses the da-admin source url on legacy sites', async () => {
      installFetch({ headers: { 'x-da-actions': '/org/site/drafts/page.html=read' } });
      const { org, site } = makeOrgSite();
      const result = await loadDocSource({ org, site, pathname: '/drafts/page' });

      const expected = `${DA_ADMIN}/source/${org}/${site}/drafts/page.html`;
      expect(result.sourceUrl).to.equal(expected);
      expect(calls.some((c) => c.url.includes('/status/'))).to.equal(false);
      expect(lastCall().url).to.equal(expected);
      expect(result.permissions).to.deep.equal(['read']);
    });

    it('keeps read and write when a legacy response has no permission hints', async () => {
      installFetch();
      const { org, site } = makeOrgSite();
      const { permissions } = await loadDocSource({ org, site, pathname: '/page' });
      expect(permissions).to.deep.equal(['read', 'write']);
    });

    it('maps a folder path to its index document', async () => {
      installFetch({ pingHlx6: true });
      const { org, site } = makeOrgSite();
      const { sourceUrl } = await loadDocSource({ org, site, pathname: '/drafts/' });
      expect(sourceUrl).to.equal(`${AEM_API}/${org}/sites/${site}/source/drafts/index.html`);
    });

    it('maps the root path to the index document', async () => {
      installFetch();
      const { org, site } = makeOrgSite();
      const { sourceUrl } = await loadDocSource({ org, site, pathname: '/' });
      expect(sourceUrl).to.equal(`${DA_ADMIN}/source/${org}/${site}/index.html`);
    });

    it('uses the da-admin source url when the upgrade check fails', async () => {
      installFetch();
      const { org, site } = makeOrgSite();
      const pingFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url.startsWith(`${HLX_ADMIN}/ping/`)) throw new TypeError('Failed to fetch');
        return pingFetch(url, opts);
      };
      const result = await loadDocSource({ org, site, pathname: '/page' });

      const expected = `${DA_ADMIN}/source/${org}/${site}/page.html`;
      expect(result.sourceUrl).to.equal(expected);
      expect(lastCall().url).to.equal(expected);
      expect(lastCall().method).to.equal('HEAD');
      expect(result.permissions).to.deep.equal(['read', 'write']);
    });

    it('returns no source url when the document cannot be read', async () => {
      installFetch({ status: 403 });
      const { org, site } = makeOrgSite();
      const result = await loadDocSource({ org, site, pathname: '/page' });
      expect(result.sourceUrl).to.equal(undefined);
    });
  });
});
