import { expect } from '@esm-bundle/chai';
import {
  prepareMultimodalPageForSave,
  saveTranslatedImageToDaSource,
} from '../../../nx/blocks/loc/connectors/glaas/multimodalApi.js';
import { removeDnt } from '../../../nx/blocks/loc/connectors/glaas/dnt.js';
import { validateConfig } from '../../../nx/blocks/loc/utils/validate-config.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from './mock-fetch.js';

const SIGNED_IMAGE = 'https://signed.example/image';
const SIGNED_HTML = 'https://signed.example/html';
const TRANSLATED = new Blob(['png'], { type: 'image/png' });

const json = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

// GLaaS hands out signed urls for the translated assets; the media bus answers with the new image.
const respondAsGlaasAndMediaBus = ({ org, site, translatedHtml = '' }) => ({ url, method }) => {
  if (url.includes('/api/l10n/v2.0/')) {
    return json({ signedURL: url.includes('.html') ? SIGNED_HTML : SIGNED_IMAGE });
  }
  if (url === SIGNED_IMAGE) return new Response(TRANSLATED, { status: 200 });
  if (url === SIGNED_HTML) return new Response(translatedHtml, { status: 200 });
  if (method === 'POST' && url.startsWith(`${AEM_API}/${org}/sites/${site}/media/`)) {
    return json({ uri: `https://main--${site}--${org}.aem.page/media_9f8e7d.png`, meta: { type: 'image/png' } });
  }
  return new Response('', { status: 404 });
};

const MEDIA_PAGE = '<body><main><picture><source srcset="./media_1a2b3c.png"><img src="./media_1a2b3c.png"></picture></main></body>';

const sheets = (keyPath) => ({
  languages: {
    data: [{
      name: 'German', code: 'de', location: '/de', actions: 'translate',
    }],
  },
  config: {
    data: [
      { key: 'translation.service.name', value: 'google' },
      { key: 'translation.service.key.path', value: keyPath },
    ],
  },
});

describe('loc GLaaS images', () => {
  afterEach(() => restoreFetch());

  describe('on a Helix 6 site', () => {
    it('stores a translated image in the media bus and links it by its media ref', async () => {
      const { org, site } = makeSite({ hlx6: true });
      installFetch(respondAsGlaasAndMediaBus({ org, site }));
      const result = await saveTranslatedImageToDaSource({
        org, site, langCode: 'de', glaasName: '/media_1a2b3c.png', blob: TRANSLATED,
      });
      expect(result.url).to.equal('./media_9f8e7d.png#loc-source=media_1a2b3c.png');
      expect(calls.map(({ method, url }) => `${method} ${url}`)).to.deep.equal([
        `POST ${AEM_API}/${org}/sites/${site}/media/translated-images/de/media_1a2b3c.png`,
      ]);
    });

    it('swaps the media ref of a translated image into the page without admin.da.live', async () => {
      const { org, site } = makeSite({ hlx6: true });
      const translatedHtml = '<body><main><img src="./media_1a2b3c.png"></main></body>';
      installFetch(respondAsGlaasAndMediaBus({ org, site, translatedHtml }));
      const result = await prepareMultimodalPageForSave({
        service: { origin: 'https://glaas.example', clientid: 'client' },
        token: 'token',
        task: { name: 'task-1', code: 'de', workflow: 'P/P' },
        org,
        site,
        langCode: 'de',
        pageAsset: {
          images: [{
            glaasName: '/media_1a2b3c.png',
            contentDaLiveUrl: `https://main--${site}--${org}.aem.page/media_1a2b3c.png`,
          }],
        },
        htmlAssetName: '/page.html',
      });
      expect(result.text).to.include('src="./media_9f8e7d.png#loc-source=media_1a2b3c.png"');
      expect(result.text).not.to.include('src="./media_1a2b3c.png"');
      expect(calls.filter(({ url }) => url.startsWith(DA_ADMIN) || url.includes('content.da.live')))
        .to.deep.equal([]);
    });

    it('keeps the media bus refs of a translated page', async () => {
      const { org, site } = makeSite({ hlx6: true });
      installFetch();
      const html = await removeDnt(MEDIA_PAGE, org, site);
      expect(html).to.include('<source srcset="./media_1a2b3c.png"><img src="./media_1a2b3c.png">');
    });

    it('reads a key sheet given as an admin.da.live url from the source bus', async () => {
      const { org, site } = makeSite({ hlx6: true });
      installFetch(() => json({ data: [] }));
      await validateConfig(sheets(`${DA_ADMIN}/source/${org}/${site}/.da/keys.json`));
      expect(calls.map(({ method, url }) => `${method} ${url}`))
        .to.deep.equal([`GET ${AEM_API}/${org}/sites/${site}/source/.da/keys.json`]);
    });
  });

  describe('on a legacy DA site', () => {
    it('turns the media refs of a translated page back into aem.live urls', async () => {
      const { org, site } = makeSite();
      installFetch();
      const media = `https://main--${site}--${org}.aem.live/media_1a2b3c.png`;
      const html = await removeDnt(MEDIA_PAGE, org, site);
      expect(html).to.include(`<source srcset="${media}"><img src="${media}">`);
    });

    it('reads the key sheet from admin.da.live', async () => {
      const { org, site } = makeSite();
      installFetch(() => json({ data: [] }));
      const keyPath = `${DA_ADMIN}/source/${org}/${site}/.da/keys.json`;
      await validateConfig(sheets(keyPath));
      expect(calls.map(({ method, url }) => `${method} ${url}`)).to.deep.equal([`GET ${keyPath}`]);
    });
  });
});
