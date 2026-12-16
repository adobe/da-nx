import { expect } from '@esm-bundle/chai';
import { addDnt, removeDnt } from '../../../nx/blocks/loc/dnt/dnt.js';
import {
  addDnt as addGlaasDnt,
  removeDnt as removeGlaasDnt,
} from '../../../nx/blocks/loc/connectors/glaas/dnt.js';
import { splitHtml, rejoinHtml } from '../../../nx/blocks/loc/connectors/google/splitHtml.js';
import { installFetch, makeSite, restoreFetch } from '../hlx6/mock-fetch.js';

const SCHEMA = {
  type: 'object',
  properties: {
    metadata: { $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0' },
    data: {
      type: 'object',
      properties: {
        featured: { type: 'string', pattern: '^/', format: 'fragment' },
        tabs: { type: 'array', items: { $ref: '#/$defs/Shortcut', title: 'Tab' } },
        labels: {
          type: 'object',
          properties: { points: { type: 'string' }, empty: { type: 'string' } },
        },
        intro: { type: 'string', 'x-semantic-type': 'long-text' },
        body: { type: 'string', 'x-semantic-type': 'rich-text' },
        count: { type: 'number' },
        zip: { type: 'string' },
        on: { type: 'boolean' },
        id: { type: 'string', pattern: '.*' },
      },
    },
  },
  $defs: {
    Shortcut: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        icon: { type: 'string', enum: ['home', 'calendar'] },
        opens: { type: 'string', pattern: '^(home|/.*)$' },
      },
    },
  },
};

const DOC = {
  metadata: { schemaName: 'frescopa-app', title: 'experience' },
  data: {
    featured: '/fragments/campaigns/member-week',
    tabs: [
      { label: 'Home', icon: 'home', opens: 'home' },
      { label: 'Events', icon: 'calendar', opens: '/en/experiences' },
    ],
    labels: { points: 'points', empty: '' },
    intro: 'Line one\nLine two',
    body: '<p>Hello <strong>world</strong></p>',
    count: 3,
    zip: '8001',
    on: true,
    extra: 'not in the schema',
  },
};

const TRANSLATED = {
  ...DOC,
  data: {
    ...DOC.data,
    tabs: [
      { label: 'HOME', icon: 'home', opens: 'home' },
      { label: 'EVENTS', icon: 'calendar', opens: '/en/experiences' },
    ],
    labels: { points: 'POINTS', empty: '' },
    intro: 'LINE ONE\nLINE TWO',
    body: '<p>HELLO <strong>WORLD</strong></p>',
    zip: '8001',
  },
};

function translate(html) {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const walker = dom.createTreeWalker(dom.body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  texts
    .filter((text) => !text.parentElement.closest('[translate="no"]'))
    .forEach((text) => { text.nodeValue = text.nodeValue.toUpperCase(); });
  return dom.documentElement.outerHTML;
}

describe('structured content translation', () => {
  const text = JSON.stringify(DOC);

  it('translates the text fields of a structured content document and keeps the rest', async () => {
    const html = await addDnt(text, {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html: translate(html), ext: 'json',
    });
    expect(JSON.parse(json)).to.deep.equal(TRANSLATED);
  });

  it('translates the fields of a referenced schema and of its siblings', async () => {
    const schema = {
      type: 'object',
      properties: {
        data: {
          $ref: '#/$defs/Card',
          properties: { caption: { type: 'string' }, title: { description: 'Shown first' } },
        },
      },
      $defs: {
        Card: {
          type: 'object',
          properties: { title: { type: 'string' }, code: { type: 'string', pattern: '.*' } },
        },
      },
    };
    const doc = { metadata: { schemaName: 'card' }, data: { title: 'Hello', caption: 'World', code: 'abc' } };
    const html = await addDnt(JSON.stringify(doc), {}, { fileType: 'json', schema });
    const json = await removeDnt({
      org: 'org', site: 'site', html: translate(html), ext: 'json',
    });
    expect(JSON.parse(json).data).to.deep.equal({ title: 'HELLO', caption: 'WORLD', code: 'abc' });
  });

  it('gives back the document unchanged when nothing is translated', async () => {
    const html = await addDnt(text, {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html, ext: 'json',
    });
    expect(JSON.parse(json)).to.deep.equal(DOC);
  });

  it('keeps the whitespace around each source value', async () => {
    const doc = { ...DOC, data: { ...DOC.data, zip: ' 8001 ' } };
    const html = await addDnt(JSON.stringify(doc), {}, { fileType: 'json', schema: SCHEMA });
    const padded = translate(html).replace(/(data-type="sc-value"[^>]*>)/g, '$1 ');
    const json = await removeDnt({
      org: 'org', site: 'site', html: padded, ext: 'json',
    });
    const { data } = JSON.parse(json);
    expect(data.labels.points).to.equal('POINTS');
    expect(data.body).to.equal('<p>HELLO <strong>WORLD</strong></p>');
    expect(data.zip).to.equal(' 8001 ');
  });

  it('keeps a large document intact when Google splits it', async () => {
    const results = await Promise.all([0, 1, 2, 3].map(async (pad) => {
      const doc = {
        ...DOC,
        metadata: { ...DOC.metadata, schemaName: `app${'x'.repeat(pad)}` },
        data: { ...DOC.data, id: `${'😀'.repeat(3000)}${'a & b '.repeat(500)}` },
      };
      const html = await addDnt(JSON.stringify(doc), {}, { fileType: 'json', schema: SCHEMA });
      const sent = splitHtml(html, 5000)
        .map((chunk) => new TextDecoder().decode(new TextEncoder().encode(chunk)));
      const json = await removeDnt({
        org: 'org', site: 'site', html: rejoinHtml(sent.join('')), ext: 'json',
      });
      return JSON.parse(json).data.id === doc.data.id;
    }));
    expect(results).to.deep.equal([true, true, true, true]);
  });

  it('keeps the links of rich text as they are', async () => {
    const body = '<p><a href="/x">Hi</a> <a href="https://main--other--org.aem.live/y">there</a></p>';
    const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
    const expected = '<p><a href="/x">HI</a> <a href="https://main--other--org.aem.live/y">THERE</a></p>';
    const html = await addDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html: translate(html), ext: 'json',
    });
    expect(JSON.parse(json).data.body).to.equal(expected);
  });

  it('keeps the icons of rich text through an unchanged round trip', async () => {
    const body = '<p><span class="icon icon-home"></span> Hi</p>';
    const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
    const html = await addDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html, ext: 'json',
    });
    expect(JSON.parse(json).data.body).to.equal(body);
  });

  it('reads a line break written as CRLF as one line break', async () => {
    const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, intro: 'one\r\ntwo' } });
    const html = await addDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html: translate(html), ext: 'json',
    });
    expect(JSON.parse(json).data.intro).to.equal('ONE\nTWO');
  });

  it('does not translate structured content without its schema', async () => {
    let error;
    try {
      await addDnt(text, {}, { fileType: 'json' });
    } catch (e) {
      error = e;
    }
    expect(error?.message).to.equal('Structured content needs its schema to be translated.');
  });

  it('keeps sheets as they are', async () => {
    const sheet = { ':type': 'sheet', data: [{ key: 'a', value: 'b' }] };
    const html = await addDnt(JSON.stringify(sheet), {}, { fileType: 'json', schema: SCHEMA });
    const json = await removeDnt({
      org: 'org', site: 'site', html, ext: 'json',
    });
    expect(JSON.parse(json).data).to.deep.equal(sheet.data);
  });

  describe('through GLaaS', () => {
    afterEach(() => restoreFetch());

    it('translates the text fields of a structured content document and keeps the rest', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const html = await addGlaasDnt(text, {}, { fileType: 'json', schema: SCHEMA });
      const json = await removeGlaasDnt(translate(html), org, site, { fileType: 'json' });
      expect(JSON.parse(json)).to.deep.equal(TRANSLATED);
    });

    it('keeps the links of rich text as they are', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const body = '<p><a href="/x">Hi</a> <a href="https://main--other--org.aem.live/y">there</a></p>';
      const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
      const html = await addGlaasDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
      const json = await removeGlaasDnt(translate(html), org, site, { fileType: 'json' });
      expect(JSON.parse(json).data.body)
        .to.equal('<p><a href="/x">HI</a> <a href="https://main--other--org.aem.live/y">THERE</a></p>');
    });

    it('keeps the images of rich text as they are', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const body = '<p><img src="https://main--other--org.aem.page/media_x.png" alt="Cup"> hi</p>';
      const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
      const html = await addGlaasDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
      const json = await removeGlaasDnt(translate(html), org, site, { fileType: 'json' });
      expect(JSON.parse(json).data.body)
        .to.equal('<p><img src="https://main--other--org.aem.page/media_x.png" alt="Cup"> HI</p>');
    });

    it('keeps the icons of rich text as they are', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const body = '<p><span class="icon icon-home"></span> hi</p>';
      const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
      const html = await addGlaasDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
      const json = await removeGlaasDnt(translate(html), org, site, { fileType: 'json' });
      expect(JSON.parse(json).data.body).to.equal('<p><span class="icon icon-home"></span> HI</p>');
    });

    it('keeps the media refs of rich text when the Helix 6 check fails', async () => {
      installFetch();
      const { org, site } = makeSite();
      const body = '<p><img src="./media_x.png" alt="Cup"> hi</p>';
      const doc = JSON.stringify({ ...DOC, data: { ...DOC.data, body } });
      const html = await addGlaasDnt(doc, {}, { fileType: 'json', schema: SCHEMA });
      const json = await removeGlaasDnt(translate(html), org, site, { fileType: 'json' });
      expect(JSON.parse(json).data.body).to.equal('<p><img src="./media_x.png" alt="Cup"> HI</p>');
    });
  });
});
