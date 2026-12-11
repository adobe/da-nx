import { expect } from '@esm-bundle/chai';
import getPrefixDetails, { createRolloutCopy, loadSource } from '../../../nx/public/plugins/rollout/index.js';
import getPrefixDetailsNx2 from '../../../nx2/public/plugins/rollout/index.js';
import { fetchPageHtml, saveSelections } from '../../../nx/blocks/loc/connectors/glaas/plugin/index.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from './mock-fetch.js';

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

describe('loc plugins', () => {
  afterEach(() => restoreFetch());

  describe('rollout plugin on a Helix 6 site', () => {
    [['nx', getPrefixDetails], ['nx2', getPrefixDetailsNx2]].forEach(([name, fn]) => {
      it(`${name}: reads the translate config from the source bus`, async () => {
        installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
        const { org, site } = makeSite({ hlx6: true });
        const details = await fn(org, site, 'token', '/en/page');
        expect(details.prefixes.map(({ destination }) => destination))
          .to.deep.equal([`/${org}/${site}/apac/page.html`]);
        expect(calls.map(({ url }) => url))
          .to.deep.equal([`${AEM_API}/${org}/sites/${site}/source/.da/translate.json`]);
      });
    });

    it('loads rollout sources from the source bus', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const resp = await loadSource(`/${org}/${site}/en/page.html`, 'token');
      expect(await resp.text()).to.equal(PAGE);
      expect(calls.map(({ url }) => url))
        .to.deep.equal([`${AEM_API}/${org}/sites/${site}/source/en/page.html`]);
    });

    it('rolls a page out and saves its version on the source bus', async function rollsOut() {
      this.timeout(5000);
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const legacy = [];
      const url = { source: `/${org}/${site}/en/page.html`, destination: `/${org}/${site}/apac/page.html` };
      const copy = createRolloutCopy(async (href) => { legacy.push(href); });
      await copy.overwriteCopy(url, 'Rollout', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(legacy).to.deep.equal([]);
      expect(calls.map(({ method, url: href }) => `${method} ${new URL(href).pathname}`)).to.deep.equal([
        `GET /${org}/sites/${site}/source/.da/translate.json`,
        `GET /${org}/sites/${site}/source/en/page.html`,
        `POST /${org}/sites/${site}/source/apac/page.html`,
        `POST /${org}/sites/${site}/source/apac/page.html/.versions`,
      ]);
    });
  });

  describe('rollout plugin on a legacy DA site', () => {
    it('rolls a page out through admin.da.live with the plugin fetch', async () => {
      installFetch();
      const { org, site } = makeSite();
      const legacy = [];
      const legacyFetch = async (href, opts = {}) => {
        const method = opts.method || 'GET';
        legacy.push(`${method} ${href}`);
        return respondWithPage({ url: href, method });
      };
      const url = { source: `/${org}/${site}/en/page.html`, destination: `/${org}/${site}/apac/page.html` };
      await createRolloutCopy(legacyFetch).overwriteCopy(url, 'Rollout', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(calls).to.deep.equal([]);
      expect(legacy).to.deep.equal([
        `GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`,
        `GET ${DA_ADMIN}/source/${org}/.da/translate.json`,
        `GET ${DA_ADMIN}/source/${org}/${site}/en/page.html`,
        `POST ${DA_ADMIN}/source/${org}/${site}/apac/page.html`,
        `POST ${DA_ADMIN}/versionsource/${org}/${site}/apac/page.html`,
      ]);
    });
  });

  describe('GLaaS image plugin on a Helix 6 site', () => {
    it('reads the page from the source bus', async () => {
      installFetch(() => new Response(PAGE, { status: 200 }));
      const { org, site } = makeSite({ hlx6: true });
      const html = await fetchPageHtml({
        org, site, path: '/en/page', token: 'token',
      });
      expect(html).to.equal(PAGE);
      expect(calls.map(({ url }) => url))
        .to.deep.equal([`${AEM_API}/${org}/sites/${site}/source/en/page.html`]);
    });

    it('saves the selections to the source bus', async () => {
      installFetch(respondWithPage);
      const { org, site } = makeSite({ hlx6: true });
      const result = await saveSelections({
        org, site, path: '/en/page', token: 'token', initialRows: [], currentRows: [],
      });
      expect(result.ok).to.equal(true);
      expect(calls.map(({ method, url }) => `${method} ${url}`)).to.deep.equal([
        `GET ${AEM_API}/${org}/sites/${site}/source/en/page.html`,
        `POST ${AEM_API}/${org}/sites/${site}/source/en/page.html`,
      ]);
    });
  });
});
