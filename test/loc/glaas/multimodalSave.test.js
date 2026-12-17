import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { DA_ADMIN } from '../../../nx2/utils/utils.js';
import { source as daSource } from '../../../nx2/utils/api.js';
import {
  blobContentTypeForDaSource,
  buildTranslatedImageSourcePath,
  TRANSLATED_IMAGE_MAX_BYTES,
  saveTranslatedImageToDaSource,
  prepareMultimodalPageForSave,
  siteRelativePathFromImageUrl,
  rewriteContentDaLiveImageUrls,
  fetchMultimodalImage,
  normalizeImages,
  preserveTranslatedImagesForOverwrite,
  resetV2AssetCacheForTests,
} from '../../../nx/blocks/loc/connectors/glaas/multimodalApi.js';
import { LOC_SRC_ATTR } from '../../../nx/blocks/loc/connectors/glaas/dnt.js';
import { DA_ETC } from '../../../nx/utils/utils.js';
import { checkSite } from '../../../nx/blocks/loc/utils/source.js';
import { regionalDiff } from '../../../nx/public/loc/regional-diff.js';

function docWithMain(mainHtml) {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = `<main>${mainHtml}</main>`;
  return doc;
}

describe('GLaaS multimodal save', () => {
  beforeEach(() => {
    resetV2AssetCacheForTests();
  });

  it('strips content.da.live org/site segments from image URL', () => {
    expect(siteRelativePathFromImageUrl(
      'https://content.da.live/adobecom/da-dc/acrobat/online/test/.acrobat-pro/report.png',
    )).to.equal('/acrobat/online/test/.acrobat-pro/report.png');
  });

  it('uses the full pathname for non-content.da.live hosts (no org/site prefix)', () => {
    expect(siteRelativePathFromImageUrl(
      'https://main--site--org.aem.live/media_abc.jpg',
    )).to.equal('/media_abc.jpg');
  });

  it('reads the path of a relative media bus ref', () => {
    expect(siteRelativePathFromImageUrl('./media_abc.png#width=10&height=5')).to.equal('/media_abc.png');
  });

  afterEach(() => {
    sinon.restore();
    resetV2AssetCacheForTests();
  });

  describe('DA source save path', () => {
    // The save checks once per site whether it is on Helix 6; answer it before stubbing the save.
    before(async () => {
      const ping = sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
      await checkSite('org', 'site');
      ping.restore();
    });

    [
      { name: 'unsuccessful response', stub: (save) => save.resolves(new Response('', { status: 403 })) },
      { name: 'network failure', stub: (save) => save.rejects(new Error('Network error')) },
    ].forEach(({ name, stub }) => {
      it(`uses Experience Workspace in the translated-image save error on ${name}`, async () => {
        stub(sinon.stub(daSource, 'save'));
        const result = await saveTranslatedImageToDaSource({
          org: 'org',
          site: 'site',
          langCode: 'de',
          glaasName: '/hero.png',
          blob: new Blob(['x'], { type: 'image/png' }),
        });

        expect(result.error).to.equal('Error saving translated image to Experience Workspace.');
      });
    });

    it('saveTranslatedImageToDaSource saves to /source/{org}/{site}/translated-images/{lang}{site-relative path}', async () => {
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
      const blob = new Blob(['x'], { type: 'image/png' });
      const org = 'adobecom';
      const site = 'da-dc';
      const langCode = 'de';
      const glaasName = '/acrobat/shared/hero.png';

      const result = await saveTranslatedImageToDaSource({
        org,
        site,
        langCode,
        glaasName,
        blob,
        contentType: 'image/png',
      });

      const expectedPath = buildTranslatedImageSourcePath({ langCode, glaasName });
      expect(result.url).to.equal(`https://content.da.live/${org}/${site}${expectedPath}`);
      const saveCall = fetchStub.getCalls().find((call) => String(call.args[0]).includes('/source/'));
      expect(saveCall).to.exist;
      expect(saveCall.args[0]).to.equal(`${DA_ADMIN}/source/${org}/${site}${expectedPath}`);
      expect(saveCall.args[0]).to.equal(`${DA_ADMIN}/source/adobecom/da-dc/translated-images/de/acrobat/shared/hero.png`);
      expect(saveCall.args[0]).not.to.include('/translated-images/de/adobecom/da-dc/');
      expect(saveCall.args[1].method).to.equal('POST');
      expect(saveCall.args[1].body).to.be.instanceOf(FormData);
    });

    it('saveTranslatedImageToDaSource supports nested paths and locale codes with hyphens', async () => {
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
      await saveTranslatedImageToDaSource({
        org: 'adobecom',
        site: 'da-dc',
        langCode: 'fr-CA',
        glaasName: '/acrobat/online/test/report.png',
        blob: new Blob(['x'], { type: 'image/png' }),
        contentType: 'image/png',
      });
      const saveCall = fetchStub.getCalls().find((call) => String(call.args[0]).includes('/source/'));
      expect(saveCall.args[0]).to.equal(`${DA_ADMIN}/source/adobecom/da-dc/translated-images/fr-CA/acrobat/online/test/report.png`);
    });

    it('saveTranslatedImageToDaSource skips images above the DA source size limit without saving', async () => {
      const fetchStub = sinon.stub(window, 'fetch');
      const oversized = new Blob([new Uint8Array(TRANSLATED_IMAGE_MAX_BYTES + 1)], { type: 'image/jpeg' });
      const result = await saveTranslatedImageToDaSource({
        org: 'adobecom',
        site: 'da-dc',
        langCode: 'de',
        glaasName: '/hero/large.jpg',
        blob: oversized,
        contentType: 'image/jpeg',
      });
      expect(fetchStub.called).to.be.false;
      expect(result.skipped).to.be.true;
      expect(result.warning).to.include('hero/large.jpg');
      expect(result.warning).to.include('20.00 MiB');
      expect(result.warning).to.include('keeping source URL');
    });
  });

  it('builds translated image source path from GLaaS lang code and site-relative glaas name', () => {
    const glaasName = '/acrobat/shared/hero.png';
    expect(buildTranslatedImageSourcePath({ langCode: 'de', glaasName }))
      .to.equal('/translated-images/de/acrobat/shared/hero.png');

    expect(buildTranslatedImageSourcePath({ langCode: '/fr-CA', glaasName }))
      .to.equal('/translated-images/fr-CA/acrobat/shared/hero.png');
  });

  describe('preserveTranslatedImagesForOverwrite', () => {
    const destination = '/adobecom/da-dc/langstore/de/page.html';
    const source = 'https://content.da.live/adobecom/da-dc/shared/hero%20one.png';
    const translated = 'https://content.da.live/adobecom/da-dc/translated-images/de/shared/hero%20one.png';

    it('preserves matching translated URLs but overwrites all other destination content', async () => {
      const html = `<html><head><title>Incoming</title></head><body>
        <main><h1>Incoming text</h1><picture>
          <source srcset="${source} 1x" media="(min-width: 600px)">
          <img src="${source}" alt="Incoming alt" width="640">
        </picture><img src="${source}"></main>
        <div class="da-metadata"><div><div>key</div><div>incoming</div></div></div>
      </body></html>`;
      const regional = `<main><h1>Regional text</h1><img src="${translated}" alt="Regional alt"></main>
        <div class="da-metadata"><div><div>key</div><div>regional</div></div></div>`;
      const get = sinon.stub(daSource, 'get').resolves(new Response(regional));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });
      const doc = new DOMParser().parseFromString(result.text, 'text/html');

      expect(get.calledOnceWithExactly(destination)).to.be.true;
      expect([...doc.querySelectorAll('img')].map((img) => img.src))
        .to.deep.equal([translated, translated]);
      expect(doc.querySelector('source').getAttribute('srcset')).to.equal(translated);
      expect(doc.querySelector('source').getAttribute('media')).to.equal('(min-width: 600px)');
      expect(doc.querySelector('img').alt).to.equal('Incoming alt');
      expect(doc.querySelector('img').getAttribute('width')).to.equal('640');
      expect(doc.title).to.equal('Incoming');
      expect(result.text).to.include('Incoming text');
      expect(result.text).to.include('incoming');
      expect(result.text).not.to.include('Regional');
      expect(result.text).not.to.include('regional');
      expect(result.text).not.to.include('da-diff');
    });

    it('retains a fresh translation while preserving another image from the destination', async () => {
      const fresh = 'https://content.da.live/adobecom/da-dc/translated-images/de/shared/fresh.png';
      const old = 'https://content.da.live/adobecom/da-dc/translated-images/fr/shared/fresh.png';
      const html = `<main><img src="${source}"><picture>
        <source srcset="${fresh}"><img src="${fresh}">
      </picture></main>`;
      sinon.stub(daSource, 'get').resolves(new Response(
        `<main><img src="${translated}"><img src="${old}"></main>`,
      ));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });
      const doc = new DOMParser().parseFromString(result.text, 'text/html');

      expect([...doc.querySelectorAll('img')].map((img) => img.src))
        .to.deep.equal([translated, fresh]);
      expect(doc.querySelector('source').getAttribute('srcset')).to.equal(fresh);
    });

    it('matches AEM and content.da.live images by their canonical path', async () => {
      const html = '<img src="https://main--da-dc--adobecom.aem.live/shared/hero%20one.png">';
      sinon.stub(daSource, 'get').resolves(new Response(`<img src="${translated}">`));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });

      expect(result.text).to.include(translated);
    });

    it('keeps a preserved translated URL encoded when the destination has a raw space', async () => {
      const html = `<picture><source srcset="${source}"><img src="${source}"></picture>`;
      sinon.stub(daSource, 'get').resolves(new Response(
        '<img src="https://content.da.live/adobecom/da-dc/translated-images/de/shared/hero one.png">',
      ));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });
      const doc = new DOMParser().parseFromString(result.text, 'text/html');

      expect(doc.querySelector('source').getAttribute('srcset')).to.equal(translated);
      expect(doc.querySelector('img').getAttribute('src')).to.equal(translated);
    });

    it('preserves an earlier media bus translation named by its source image', async () => {
      const mediaTranslation = './media_bbb222.png#width=10&height=5&loc-source=media_aaa111.png';
      const html = `<main><picture><source srcset="./media_aaa111.png#width=10&height=5">
        <img src="./media_aaa111.png#width=10&height=5"></picture></main>`;
      sinon.stub(daSource, 'get').resolves(new Response(`<main><img src="${mediaTranslation}"></main>`));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });
      const doc = new DOMParser().parseFromString(result.text, 'text/html');

      expect(doc.querySelector('img').getAttribute('src')).to.equal(mediaTranslation);
      expect(doc.querySelector('source').getAttribute('srcset')).to.equal(mediaTranslation);
    });

    it('keeps a media bus image when the destination only has translations of other images', async () => {
      const html = '<main><img src="./media_aaa111.png"></main>';
      sinon.stub(daSource, 'get').resolves(new Response(
        '<main><img src="./media_bbb222.png#loc-source=media_ccc333.png"><img src="./media_ddd444.png"></main>',
      ));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });

      expect(result.text).to.equal(html);
    });

    it('preserves translated filenames containing commas without splitting picture srcset', async () => {
      const filename = 'variant=default,%20width=half,%20content=feature.png';
      const originalSrc = `https://content.da.live/adobecom/da-dc/shared/${filename}`;
      const translatedSrc = `https://content.da.live/adobecom/da-dc/translated-images/de/shared/${filename}`;
      const html = `<picture><source srcset="${originalSrc}"><img src="${originalSrc}"></picture>`;
      sinon.stub(daSource, 'get').resolves(new Response(`<img src="${translatedSrc}">`));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });
      const doc = new DOMParser().parseFromString(result.text, 'text/html');

      expect(doc.querySelector('img').src).to.equal(translatedSrc);
      expect(doc.querySelector('source').getAttribute('srcset')).to.equal(translatedSrc);
    });

    it('does not adopt non-translated destination URLs or unrelated translated images', async () => {
      const html = `<img src="${source}">`;
      sinon.stub(daSource, 'get').resolves(new Response(
        `<img src="https://main--da-dc--adobecom.aem.page/shared/hero%20one.png">
         <img src="https://content.da.live/adobecom/da-dc/translated-images/de/shared/other.png">`,
      ));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });

      expect(result.text).to.equal(html);
    });

    [
      '<main><p>No images</p></main>',
      `<main><img src="${translated}"></main>`,
    ].forEach((html) => {
      it(`avoids reading the destination for ${html}`, async () => {
        const get = sinon.stub(daSource, 'get');

        const result = await preserveTranslatedImagesForOverwrite({ html, destination });

        expect(result.text).to.equal(html);
        expect(get.called).to.be.false;
      });
    });

    it('proceeds unchanged when the destination does not exist', async () => {
      const html = `<img src="${source}">`;
      sinon.stub(daSource, 'get').resolves(new Response('', { status: 404 }));

      const result = await preserveTranslatedImagesForOverwrite({ html, destination });

      expect(result).to.deep.equal({ text: html });
    });

    [401, 403, 500].forEach((status) => {
      it(`reports destination read status ${status} instead of returning overwrite content`, async () => {
        sinon.stub(daSource, 'get').resolves(new Response('', { status }));

        const result = await preserveTranslatedImagesForOverwrite({
          html: `<img src="${source}">`, destination,
        });

        expect(result.error).to.include(destination);
        expect(result.status).to.equal(status);
        expect(result).not.to.have.property('text');
      });
    });

    it('reports network failures instead of returning overwrite content', async () => {
      sinon.stub(daSource, 'get').rejects(new Error('Network unavailable'));

      const result = await preserveTranslatedImagesForOverwrite({
        html: `<img src="${source}">`, destination,
      });

      expect(result.error).to.include('Network unavailable');
      expect(result.error).to.include(destination);
      expect(result).not.to.have.property('text');
    });

    it('reports a missing authenticated response instead of returning overwrite content', async () => {
      sinon.stub(daSource, 'get').resolves({});

      const result = await preserveTranslatedImagesForOverwrite({
        html: `<img src="${source}">`, destination,
      });

      expect(result.error).to.include('no-response');
      expect(result.status).to.equal(0);
      expect(result).not.to.have.property('text');
    });

    it('reports an unreadable successful response instead of returning overwrite content', async () => {
      const response = new Response('');
      sinon.stub(response, 'text').rejects(new Error('Body read failed'));
      sinon.stub(daSource, 'get').resolves(response);

      const result = await preserveTranslatedImagesForOverwrite({
        html: `<img src="${source}">`, destination,
      });

      expect(result.error).to.include('parse-failed');
      expect(result).not.to.have.property('text');
    });
  });

  describe('normalizeImages', () => {
    it('adopts the regional translated-image src for an image not reselected this round', () => {
      const original = docWithMain('<img src="https://main--da-dc--adobecom.aem.live/media_bbb222.png">');
      const modified = docWithMain('<img src="https://content.da.live/adobecom/da-dc/translated-images/ja/media_bbb222.png">');

      normalizeImages(original, modified);

      expect(original.querySelector('img').src)
        .to.equal('https://content.da.live/adobecom/da-dc/translated-images/ja/media_bbb222.png');
    });

    it('leaves a genuinely new translation untouched (same deterministic path both sides)', () => {
      const src = 'https://content.da.live/adobecom/da-dc/translated-images/ja/media_aaa111.png';
      const original = docWithMain(`<img src="${src}">`);
      const modified = docWithMain(`<img src="${src}">`);

      normalizeImages(original, modified);

      expect(original.querySelector('img').src).to.equal(src);
    });

    it('leaves a first-time translation (no prior regional translated image) untouched', () => {
      const original = docWithMain('<img src="https://content.da.live/adobecom/da-dc/media_ccc333.png">');
      const modified = docWithMain('<img src="https://content.da.live/adobecom/da-dc/media_ccc333.png">');

      normalizeImages(original, modified);

      expect(original.querySelector('img').src)
        .to.equal('https://content.da.live/adobecom/da-dc/media_ccc333.png');
    });

    it('does not adopt a regional edit onto an unrelated image (different site-relative path)', () => {
      const original = docWithMain('<img src="https://main--da-dc--adobecom.aem.live/media_bbb222.png">');
      const modified = docWithMain('<img src="https://content.da.live/adobecom/da-dc/media_custom-author-upload.png">');

      normalizeImages(original, modified);

      // different site-relative paths - no match, no rewrite
      expect(original.querySelector('img').src)
        .to.equal('https://main--da-dc--adobecom.aem.live/media_bbb222.png');
    });

    it('propagates a freshly translated image onto modified instead of reverting it', () => {
      // Reproduces the production bug: modified still has the pre-translation src.
      const translated = 'https://content.da.live/adobecom/da-dc/translated-images/de/dc-shared/hero.png';
      const original = docWithMain(`<img src="${translated}">`);
      const modified = docWithMain('<img src="https://content.da.live/adobecom/da-dc/dc-shared/hero.png">');

      normalizeImages(original, modified);

      expect(original.querySelector('img').src).to.equal(translated);
      expect(modified.querySelector('img').src).to.equal(translated);
    });

    it('mirrors a propagated translated src onto modified\'s picture source[srcset] sibling', () => {
      const translated = 'https://content.da.live/adobecom/da-dc/translated-images/de/dc-shared/hero.png';
      const original = docWithMain(`<img src="${translated}">`);
      const modified = docWithMain(`
        <picture>
          <source srcset="https://content.da.live/adobecom/da-dc/dc-shared/hero.png">
          <img src="https://content.da.live/adobecom/da-dc/dc-shared/hero.png">
        </picture>
      `);

      normalizeImages(original, modified);

      expect(modified.querySelector('img').src).to.equal(translated);
      expect(modified.querySelector('source').getAttribute('srcset')).to.equal(translated);
    });

    it('adopts the regional media bus translation for an image not translated this round', () => {
      const translated = './media_bbb222.png#width=10&height=5&loc-source=media_aaa111.png';
      const original = docWithMain('<img src="./media_aaa111.png#width=10&height=5">');
      const modified = docWithMain(`<img src="${translated}">`);

      normalizeImages(original, modified);

      expect(original.querySelector('img').getAttribute('src')).to.equal(translated);
    });

    it('propagates a fresh media bus translation over the regional one', () => {
      const fresh = './media_ccc333.png#loc-source=media_aaa111.png';
      const original = docWithMain(`<img src="${fresh}">`);
      const modified = docWithMain('<img src="./media_bbb222.png#loc-source=media_aaa111.png">');

      normalizeImages(original, modified);

      expect(original.querySelector('img').getAttribute('src')).to.equal(fresh);
      expect(modified.querySelector('img').getAttribute('src')).to.equal(fresh);
    });

    it('does not swap unrelated media bus images', () => {
      const original = docWithMain('<img src="./media_aaa111.png">');
      const modified = docWithMain('<img src="./media_zzz999.png">');

      normalizeImages(original, modified);

      expect(original.querySelector('img').getAttribute('src')).to.equal('./media_aaa111.png');
    });

    it('leaves the same image untouched when its url has a raw space', () => {
      const src = 'https://content.da.live/o/s/shared/hero one.png';
      const original = docWithMain(`<img src="${src}">`);
      const modified = docWithMain(`<img src="${src}">`);

      normalizeImages(original, modified);

      expect(original.querySelector('img').getAttribute('src')).to.equal(src);
      expect(modified.querySelector('img').getAttribute('src')).to.equal(src);
    });

    it('shows no regional diff for the same image with a raw space in its url', async () => {
      const html = '<div><img src="https://content.da.live/o/s/shared/hero one.png"></div>';
      const original = docWithMain(html);
      const modified = docWithMain(html);

      const main = await regionalDiff(original, modified, undefined, undefined, {
        normalizeImages,
      });

      expect(main.innerHTML).not.to.include('da-diff');
    });

    it('mirrors the adopted src onto a picture source[srcset] sibling', () => {
      const original = docWithMain(`
        <picture>
          <source srcset="https://main--da-dc--adobecom.aem.live/media_bbb222.png">
          <img src="https://main--da-dc--adobecom.aem.live/media_bbb222.png">
        </picture>
      `);
      const modified = docWithMain('<img src="https://content.da.live/adobecom/da-dc/translated-images/ja/media_bbb222.png">');

      normalizeImages(original, modified);

      const translated = 'https://content.da.live/adobecom/da-dc/translated-images/ja/media_bbb222.png';
      expect(original.querySelector('img').src).to.equal(translated);
      expect(original.querySelector('source').getAttribute('srcset')).to.equal(translated);
    });
  });

  it('infers image/png for langstore uploads when GLaaS returns octet-stream', () => {
    const daSourcePath = '/adobecom/da-dc/langstore/de/acrobat/foo/rectangle 810724.png';
    const blob = new Blob([], { type: 'application/octet-stream' });
    expect(blobContentTypeForDaSource({
      daSourcePath,
      blob,
      contentType: 'application/octet-stream',
    })).to.equal('image/png');
  });

  it('prepareMultimodalPageForSave saves images under DA /translated-images and rewrites html', async () => {
    const org = 'adobecom';
    const site = 'da-dc';
    const imageGlaasName = '/acrobat/shared/hero.png';
    const htmlAssetName = '/drafts/page.html';
    const contentDaLiveUrl = `https://content.da.live/${org}/${site}/acrobat/shared/hero.png`;
    const translatedHtml = `<img src="${contentDaLiveUrl}">`;
    const expectedSourcePath = buildTranslatedImageSourcePath({ langCode: 'de', glaasName: imageGlaasName });
    const expectedSourceSave = `${DA_ADMIN}/source/${org}/${site}${expectedSourcePath}`;
    const expectedDeliveryUrl = `https://content.da.live/${org}/${site}${expectedSourcePath}`;

    const fetchStub = sinon.stub(window, 'fetch').callsFake((url) => {
      const href = String(url);
      if (href.includes('/api/l10n/v2.0/') && href.includes(encodeURI(imageGlaasName))) {
        return Promise.resolve(new Response(
          JSON.stringify({ signedURL: 'https://signed.example/image' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
      }
      if (href.includes('/api/l10n/v2.0/') && href.includes(encodeURI(htmlAssetName))) {
        return Promise.resolve(new Response(
          JSON.stringify({ signedURL: 'https://signed.example/html' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
      }
      if (href === 'https://signed.example/image') {
        return Promise.resolve(new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 }));
      }
      if (href === 'https://signed.example/html') {
        return Promise.resolve(new Response(translatedHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }));
      }
      if (href === expectedSourceSave) {
        return Promise.resolve(new Response('', { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    });

    const result = await prepareMultimodalPageForSave({
      service: { origin: 'https://glaas.example', clientid: 'client' },
      token: 'token',
      task: { name: 'task-1', code: 'de', workflow: 'P/P' },
      org,
      site,
      langCode: 'de',
      pageAsset: {
        images: [{ glaasName: imageGlaasName, contentDaLiveUrl }],
      },
      htmlAssetName,
    });

    expect(fetchStub.calledWith(expectedSourceSave, sinon.match({ method: 'POST' }))).to.be.true;
    expect(result.text).to.include(expectedDeliveryUrl);
    expect(result.text).not.to.include(contentDaLiveUrl);
  });

  it('prepareMultimodalPageForSave skips oversized images and keeps source URLs in html', async () => {
    const org = 'adobecom';
    const site = 'da-dc';
    const imageGlaasName = '/acrobat/shared/hero-large.jpg';
    const htmlAssetName = '/drafts/page.html';
    const contentDaLiveUrl = `https://content.da.live/${org}/${site}/acrobat/shared/hero-large.jpg`;
    const translatedHtml = `<img src="${contentDaLiveUrl}">`;
    const oversized = new Blob([new Uint8Array(TRANSLATED_IMAGE_MAX_BYTES + 1)], { type: 'image/jpeg' });
    const warnings = [];

    const fetchStub = sinon.stub(window, 'fetch').callsFake((url) => {
      const href = String(url);
      if (href.includes('/api/l10n/v2.0/') && href.includes(encodeURI(imageGlaasName))) {
        return Promise.resolve(new Response(
          JSON.stringify({ signedURL: 'https://signed.example/image' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
      }
      if (href.includes('/api/l10n/v2.0/') && href.includes(encodeURI(htmlAssetName))) {
        return Promise.resolve(new Response(
          JSON.stringify({ signedURL: 'https://signed.example/html' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
      }
      if (href === 'https://signed.example/image') {
        return Promise.resolve(new Response(oversized, { status: 200 }));
      }
      if (href === 'https://signed.example/html') {
        return Promise.resolve(new Response(translatedHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    });

    const result = await prepareMultimodalPageForSave({
      service: { origin: 'https://glaas.example', clientid: 'client' },
      token: 'token',
      task: { name: 'task-1', code: 'de', workflow: 'P/P' },
      org,
      site,
      langCode: 'de',
      pageAsset: {
        images: [{ glaasName: imageGlaasName, contentDaLiveUrl }],
      },
      htmlAssetName,
      onWarning: (message) => warnings.push(message),
    });

    const sourceSaves = fetchStub.getCalls()
      .filter((call) => String(call.args[0]).includes('/translated-images/'));
    expect(sourceSaves).to.have.length(0);
    expect(result.text).to.include(contentDaLiveUrl);
    expect(result.skippedImages).to.have.length(1);
    expect(result.skippedImages[0].glaasName).to.equal(imageGlaasName);
    expect(warnings).to.have.length(1);
    expect(warnings[0].type).to.equal('warning');
    expect(warnings[0].text).to.include('keeping source URL');
    expect(warnings[0].text).to.include('hero-large.jpg');
  });

  it('rewrites img[src] and mirrors delivery URL onto picture source[srcset]', () => {
    const deliveryUrl = 'https://main--da-dc--adobecom.aem.page/media_abc.avif';
    const html = `
      <picture>
        <source srcset="https://content.da.live/adobecom/da-dc/acrobat/foo/rect%201.png 1x">
        <source srcset="https://content.da.live/adobecom/da-dc/acrobat/foo/rect%201.png 1x" media="(min-width: 600px)">
        <img src="https://content.da.live/adobecom/da-dc/acrobat/foo/rect%201.png">
      </picture>
    `;
    const pathToNewUrl = new Map([
      ['https://content.da.live/adobecom/da-dc/acrobat/foo/rect%201.png', deliveryUrl],
    ]);
    const out = rewriteContentDaLiveImageUrls(html, pathToNewUrl);
    expect(out).to.include(`src="${deliveryUrl}"`);
    expect(out).to.include(`srcset="${deliveryUrl}"`);
    expect(out).not.to.include('content.da.live/adobecom/da-dc/acrobat/foo/rect%201.png');
  });

  it('rewrites comma-containing filenames without srcset comma splitting', () => {
    const contentDaLiveUrl = 'https://content.da.live/adobecom/da-dc/drafts/demo/.hero/variant=default,%20width=half%20or%20third,%20content=feature%20image.png';
    const deliveryUrl = 'https://main--da-dc--adobecom.aem.page/media_hero.avif';
    const html = `
      <picture>
        <source srcset="${contentDaLiveUrl}">
        <source srcset="${contentDaLiveUrl}" media="(min-width: 600px)">
        <img src="${contentDaLiveUrl}">
      </picture>
    `;
    const pathToNewUrl = new Map([
      [contentDaLiveUrl, deliveryUrl],
    ]);
    const out = rewriteContentDaLiveImageUrls(html, pathToNewUrl);
    expect(out).to.include(`src="${deliveryUrl}"`);
    expect((out.match(/srcset="/g) ?? []).length).to.equal(2);
    expect(out).not.to.include('content.da.live');
    expect(out).not.to.include('variant=default,');
  });

  it('resolves a DNT-relativized marked image via LOC_SRC_ATTR and removes the attribute after rewriting', () => {
    // Regression: pathToNewUrl is keyed by the original absolute href (see fetchMultimodalImage),
    // but a marked AEM-hosted image's src has already been relativized by DNT by this point -
    // LOC_SRC_ATTR (see dnt.js) is what lets this still resolve to the right entry.
    const originalSrc = 'https://main--cc--adobecom.aem.live/media_abc.png';
    const deliveryUrl = 'https://main--da-dc--adobecom.aem.page/media_translated.avif';
    const html = `<img src="./media_abc.png" ${LOC_SRC_ATTR}="${originalSrc}">`;
    const pathToNewUrl = new Map([[originalSrc, deliveryUrl]]);
    const out = rewriteContentDaLiveImageUrls(html, pathToNewUrl);
    expect(out).to.include(`src="${deliveryUrl}"`);
    expect(out).not.to.include(LOC_SRC_ATTR);
  });

  it('rewrites a media bus ref of a Helix 6 page to its translated image', () => {
    const href = 'https://main--site--org.aem.page/media_1a2b3c.png';
    const html = '<picture><source srcset="./media_1a2b3c.png"><img src="./media_1a2b3c.png"></picture>';
    const pathToNewUrl = new Map([[href, './media_9f8e7d.png']]);
    const out = rewriteContentDaLiveImageUrls(html, pathToNewUrl, { org: 'org', site: 'site' });
    expect(out).to.include('src="./media_9f8e7d.png"');
    expect(out).to.include('srcset="./media_9f8e7d.png"');
    expect(out).not.to.include('media_1a2b3c');
  });

  describe('fetchMultimodalImage', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('routes a plain absolute image URL (e.g. published .aem.live media) through the CORS proxy', async () => {
      // A bare fetch() to published .aem.live media is CORS-blocked from da.live - same
      // proxy pattern already used by the trados connector and media-library.
      const imageUrl = 'https://main--cc--adobecom.aem.live/media_abc.png';
      const blob = new Blob(['fake-bytes'], { type: 'image/png' });
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response(blob, { status: 200 }));

      const result = await fetchMultimodalImage({ imageIndex: 1, imageUrl });

      expect(fetchStub.calledOnce).to.be.true;
      const [proxyUrl] = fetchStub.firstCall.args;
      expect(proxyUrl).to.equal(`${DA_ETC}/cors?url=${encodeURIComponent(imageUrl)}`);
      expect(result.error).to.equal(undefined);
      expect(result.imageBlob.size).to.equal(blob.size);
      expect(result.imageBlob.type).to.equal(blob.type);
    });

    it('routes an arbitrary external host through the CORS proxy too', async () => {
      const imageUrl = 'https://example.com/photo.jpg';
      const blob = new Blob(['fake-bytes'], { type: 'image/jpeg' });
      const fetchStub = sinon.stub(window, 'fetch').resolves(new Response(blob, { status: 200 }));

      await fetchMultimodalImage({ imageIndex: 1, imageUrl });

      const [proxyUrl] = fetchStub.firstCall.args;
      expect(proxyUrl).to.equal(`${DA_ETC}/cors?url=${encodeURIComponent(imageUrl)}`);
    });

    it('returns an error when the proxied fetch is not ok', async () => {
      sinon.stub(window, 'fetch').resolves(new Response('', { status: 404 }));
      const result = await fetchMultimodalImage({
        imageIndex: 1,
        imageUrl: 'https://main--cc--adobecom.aem.live/media_missing.png',
      });
      expect(result.error).to.be.a('string');
      expect(result.status).to.equal(404);
    });
  });
});
