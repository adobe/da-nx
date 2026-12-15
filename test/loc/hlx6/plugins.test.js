import { expect } from '@esm-bundle/chai';
import getPrefixDetails, { createRolloutCopy, loadSource } from '../../../nx/public/plugins/rollout/index.js';
import getPrefixDetailsNx2 from '../../../nx2/public/plugins/rollout/index.js';
import { fetchPageHtml, saveSelections } from '../../../nx/blocks/loc/connectors/glaas/plugin/index.js';
import { sourceFetch } from '../../../nx/blocks/loc/utils/source.js';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from './mock-fetch.js';

// Dynamic-expression import so the import-map plugin does not rewrite it.
const imsPath = '../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

const CONFIG = {
  config: { data: [{ key: 'source.language', value: 'English' }] },
  languages: { data: [{ name: 'English', location: '/en', locales: '/apac' }] },
};
const PAGE = '<body><header></header><main><div><p>Hello</p></div></main><footer></footer></body>';

const respondWithPage = ({ url, method }) => {
  if (method === 'POST') return new Response('', { status: 201 });
  if (url.endsWith('/en/page.html')) return new Response(PAGE, { status: 200 });
  return new Response('', { status: 404 });
};

const SDK_AUTH = 'Bearer sdk-token';
const sdkCalls = [];
// Like the DA SDK's actions.daFetch: adds the editor's token to every request.
const sdkFetch = (url, opts = {}) => {
  sdkCalls.push(url);
  return window.fetch(url, { ...opts, headers: { ...opts.headers, Authorization: SDK_AUTH } });
};
const authed = () => calls.map(({ method, url, headers }) => `${headers.Authorization} ${method} ${url}`);

// A plugin's page has no IMS session of its own.
describe('loc plugins', () => {
  beforeEach(() => {
    setMockIms({ token: null });
    sdkCalls.length = 0;
  });

  afterEach(() => {
    resetMockIms();
    restoreFetch();
  });

  describe('rollout plugin on a Helix 6 site', () => {
    [['nx', getPrefixDetails], ['nx2', getPrefixDetailsNx2]].forEach(([name, fn]) => {
      it(`${name}: reads the translate config from the source bus with the SDK fetch`, async () => {
        installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
        const { org, site } = makeSite({ hlx6: true });
        const details = await fn(org, site, sdkFetch, '/en/page');
        expect(details.prefixes.map(({ destination }) => destination))
          .to.deep.equal([`/${org}/${site}/apac/page.html`]);
        expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
        expect(authed())
          .to.deep.equal([`${SDK_AUTH} GET ${AEM_API}/${org}/sites/${site}/source/.da/translate.json`]);
      });

      it(`${name}: reads the translate config from the source bus with an IMS token`, async () => {
        installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
        const { org, site } = makeSite({ hlx6: true });
        const details = await fn(org, site, 'ims-token', '/en/page');
        expect(details.prefixes.map(({ destination }) => destination))
          .to.deep.equal([`/${org}/${site}/apac/page.html`]);
        expect(authed())
          .to.deep.equal([`Bearer ims-token GET ${AEM_API}/${org}/sites/${site}/source/.da/translate.json`]);
      });
    });

    it('loads rollout sources from the source bus with the SDK fetch', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const resp = await loadSource(`/${org}/${site}/en/page.html`, { fetch: sdkFetch });
      expect(await resp.text()).to.equal(PAGE);
      expect(authed())
        .to.deep.equal([`${SDK_AUTH} GET ${AEM_API}/${org}/sites/${site}/source/en/page.html`]);
    });

    it('rolls a page out and saves its version on the source bus', async function rollsOut() {
      this.timeout(5000);
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const url = { source: `/${org}/${site}/en/page.html`, destination: `/${org}/${site}/apac/page.html` };
      await createRolloutCopy(sdkFetch).overwriteCopy(url, 'Rollout', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
      expect(calls.map(({ method, url: href, headers }) => `${headers.Authorization} ${method} ${new URL(href).pathname}`)).to.deep.equal([
        `${SDK_AUTH} GET /${org}/sites/${site}/source/.da/translate.json`,
        `${SDK_AUTH} GET /${org}/sites/${site}/source/en/page.html`,
        `${SDK_AUTH} POST /${org}/sites/${site}/source/apac/page.html`,
        `${SDK_AUTH} POST /${org}/sites/${site}/source/apac/page.html/.versions`,
      ]);
    });
  });

  describe('copy engine fetch on a Helix 6 site', () => {
    it('checks the site and reads the page with the SDK fetch', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const resp = await sourceFetch(`${DA_ADMIN}/source/${org}/${site}/en/page.html`, {}, { fetch: sdkFetch });
      expect(await resp.text()).to.equal(PAGE);
      expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
      expect(authed())
        .to.deep.equal([`${SDK_AUTH} GET ${AEM_API}/${org}/sites/${site}/source/en/page.html`]);
    });
  });

  describe('rollout plugin on a legacy DA site', () => {
    it('reads the translate config from admin.da.live with the SDK fetch', async () => {
      installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
      const { org, site } = makeSite();
      const details = await getPrefixDetails(org, site, sdkFetch, '/en/page');
      expect(details.prefixes.map(({ destination }) => destination))
        .to.deep.equal([`/${org}/${site}/apac/page.html`]);
      expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
      expect(authed()).to.deep.equal([`${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`]);
    });

    it('reads the translate config from admin.da.live with an IMS token', async () => {
      installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
      const { org, site } = makeSite();
      const details = await getPrefixDetails(org, site, 'ims-token', '/en/page');
      expect(details.prefixes.map(({ destination }) => destination))
        .to.deep.equal([`/${org}/${site}/apac/page.html`]);
      expect(authed()).to.deep.equal([`Bearer ims-token GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`]);
    });

    it('returns no prefix details for a site without a translate config', async () => {
      installFetch(() => new Response('', { status: 404 }));
      const { org, site } = makeSite();
      expect(await getPrefixDetails(org, site, sdkFetch, '/en/page')).to.equal(null);
    });

    it('rolls a page out through admin.da.live with the SDK fetch', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite();
      const url = { source: `/${org}/${site}/en/page.html`, destination: `/${org}/${site}/apac/page.html` };
      await createRolloutCopy(sdkFetch).overwriteCopy(url, 'Rollout', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
      expect(authed()).to.deep.equal([
        `${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`,
        `${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/.da/translate.json`,
        `${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/${site}/en/page.html`,
        `${SDK_AUTH} POST ${DA_ADMIN}/source/${org}/${site}/apac/page.html`,
        `${SDK_AUTH} POST ${DA_ADMIN}/versionsource/${org}/${site}/apac/page.html`,
      ]);
    });
  });

  describe('GLaaS image plugin on a Helix 6 site', () => {
    it('reads the page from the source bus with the SDK fetch', async () => {
      installFetch(() => new Response(PAGE, { status: 200 }));
      const { org, site } = makeSite({ hlx6: true });
      const html = await fetchPageHtml({
        org, site, path: '/en/page', token: 'token', fetch: sdkFetch,
      });
      expect(html).to.equal(PAGE);
      expect(sdkCalls[0]).to.equal(`${HLX_ADMIN}/ping/${org}/${site}`);
      expect(authed())
        .to.deep.equal([`${SDK_AUTH} GET ${AEM_API}/${org}/sites/${site}/source/en/page.html`]);
    });

    it('saves the selections to the source bus with the SDK fetch', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const result = await saveSelections({
        org, site, path: '/en/page', token: 'token', fetch: sdkFetch, initialRows: [], currentRows: [],
      });
      expect(result.ok).to.equal(true);
      expect(authed()).to.deep.equal([
        `${SDK_AUTH} GET ${AEM_API}/${org}/sites/${site}/source/en/page.html`,
        `${SDK_AUTH} POST ${AEM_API}/${org}/sites/${site}/source/en/page.html`,
      ]);
    });
  });
});
