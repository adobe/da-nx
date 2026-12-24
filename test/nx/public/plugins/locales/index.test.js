// Covers both nx and nx2 locales plugins (parametrized below).
import { expect } from '@esm-bundle/chai';
import * as nxPlugin from '../../../../../nx/public/plugins/locales/index.js';
import * as nx2Plugin from '../../../../../nx2/public/plugins/locales/index.js';
import { HLX_ADMIN } from '../../../../../nx2/utils/utils.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from '../../../../loc/hlx6/mock-fetch.js';

// Dynamic-expression import so the import-map plugin does not rewrite it.
const imsPath = '../../../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

const CONFIG = {
  languages: { data: [{ name: 'English', location: '/en' }, { name: 'German', location: '/de' }] },
  locales: { data: [{ name: 'Switzerland', location: '/ch' }] },
};

const SDK_AUTH = 'Bearer sdk-token';
const respondWithConfig = () => new Response(JSON.stringify(CONFIG), { status: 200 });
const authed = () => calls.map(({ method, url, headers }) => `${headers.Authorization} ${method} ${url}`);
const getError = (promise) => promise.then(() => undefined, (e) => e.message);

describe('Locales plugin calls', () => {
  // A plugin's page has no IMS session of its own.
  beforeEach(() => setMockIms({ token: null }));

  afterEach(() => {
    resetMockIms();
    restoreFetch();
  });

  [['nx', nxPlugin], ['nx2', nx2Plugin]].forEach(([name, plugin]) => {
    const setSite = (opts) => {
      const { org, site } = makeSite(opts);
      plugin.setContext({ org, repo: site, path: '/en/page', token: 'sdk-token' });
      return { org, site, base: `${AEM_API}/${org}/sites/${site}` };
    };

    describe(`${name} on a Helix 6 site`, () => {
      it('reads the languages and locales from the source bus', async () => {
        installFetch(respondWithConfig);
        const { base } = setSite({ hlx6: true });
        const { langs, locales } = await plugin.getLangsAndLocales();
        expect(langs.map(({ location }) => location)).to.deep.equal(['/en', '/de']);
        expect(locales[0].langs.map(({ location }) => location)).to.deep.equal(['/en-ch', '/de-ch']);
        expect(authed()).to.deep.equal([`${SDK_AUTH} GET ${base}/source/.da/translate.json`]);
      });

      it('checks a page on the source bus', async () => {
        installFetch(({ url }) => new Response('', { status: url.endsWith('/de/page.html') ? 200 : 404 }));
        const { org, site, base } = setSite({ hlx6: true });
        expect(await plugin.getPage(`/${org}/${site}/de/page`)).to.equal(true);
        expect(await plugin.getPage(`/${org}/${site}/fr/page`)).to.equal(false);
        expect(authed()).to.deep.equal([
          `${SDK_AUTH} GET ${base}/source/de/page.html`,
          `${SDK_AUTH} GET ${base}/source/fr/page.html`,
        ]);
      });

      it('copies a page on the source bus without overwriting', async () => {
        installFetch();
        const { org, site, base } = setSite({ hlx6: true });
        await plugin.copyPage(`/${org}/${site}/en/page`, `/${org}/${site}/fr/page`);
        expect(authed()).to.deep.equal([`${SDK_AUTH} PUT ${base}/source/fr/page.html?source=%2Fen%2Fpage.html`]);
      });

      it('previews and publishes pages through the AEM API', async () => {
        installFetch(({ url }) => (url.endsWith('/fr/page')
          ? new Response('', { status: 404 }) : respondWithConfig()));
        const { base } = setSite({ hlx6: true });
        await plugin.getLangsAndLocales();
        calls.length = 0;
        const pages = await plugin.publishPages([{ path: '/de/page' }, { path: '/fr/page' }]);
        expect(pages.map(({ path, status }) => `${path} ${status}`)).to.deep.equal(['/de/page 200', '/fr/page 404']);
        expect(authed()).to.have.members([
          `${SDK_AUTH} POST ${base}/preview/de/page`,
          `${SDK_AUTH} POST ${base}/live/de/page`,
          `${SDK_AUTH} POST ${base}/preview/fr/page`,
        ]);
      });
    });

    describe(`${name} on a legacy DA site`, () => {
      it('reads, checks and copies through admin.da.live', async () => {
        installFetch(respondWithConfig);
        const { org, site } = setSite();
        await plugin.getLangsAndLocales();
        await plugin.getPage(`/${org}/${site}/de/page`);
        await plugin.copyPage(`/${org}/${site}/en/page`, `/${org}/${site}/fr/page`);
        expect(authed()).to.deep.equal([
          `${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`,
          `${SDK_AUTH} GET ${DA_ADMIN}/source/${org}/${site}/de/page.html`,
          `${SDK_AUTH} POST ${DA_ADMIN}/copy/${org}/${site}/en/page.html`,
        ]);
        expect(calls[2].body.get('destination')).to.equal(`/${org}/${site}/fr/page.html`);
      });

      it('previews and publishes through the legacy admin', async () => {
        installFetch(respondWithConfig);
        const { org, site } = setSite();
        await plugin.getLangsAndLocales();
        calls.length = 0;
        await plugin.publishPages([{ path: '/de/page' }]);
        expect(authed()).to.deep.equal([
          `${SDK_AUTH} POST ${HLX_ADMIN}/preview/${org}/${site}/main/de/page`,
          `${SDK_AUTH} POST ${HLX_ADMIN}/live/${org}/${site}/main/de/page`,
        ]);
      });
    });

    it(`${name}: reports a page it can't read instead of calling it missing`, async () => {
      installFetch(() => new Response('', { status: 403 }));
      const { org, site } = setSite();
      expect(await getError(plugin.getPage(`/${org}/${site}/de/page`)))
        .to.equal(`Reading /${org}/${site}/de/page failed (403)`);
    });

    it(`${name}: reports a failed copy`, async () => {
      installFetch(() => new Response('', { status: 410 }));
      const { org, site } = setSite();
      expect(await getError(plugin.copyPage(`/${org}/${site}/en/page`, `/${org}/${site}/fr/page`)))
        .to.equal(`Copying /${org}/${site}/en/page failed (410)`);
    });
  });
});
