import { expect } from '@esm-bundle/chai';
import {
  fragmentPath, trackFragments, tagFragmentHtml, installFragmentFetch, withFragmentTracking,
} from '../../../../../nx/public/plugins/quick-edit/src/fragments.js';

const mainOf = (html) => {
  const main = document.createElement('main');
  main.innerHTML = html;
  return main;
};

const FRAGMENT_HTML = '<div><h2>Promo</h2><div class="cards"><div><div>x</div></div></div></div><div><p><picture><img src="a.png"></picture></p></div>';

describe('fragmentPath', () => {
  it('normalizes relative and absolute hrefs to a bare pathname', () => {
    expect(fragmentPath('/fragments/promo')).to.equal('/fragments/promo');
    expect(fragmentPath('https://main--site--org.aem.page/fragments/promo.html')).to.equal('/fragments/promo');
    expect(fragmentPath('/fragments/promo.plain.html')).to.equal('/fragments/promo');
    expect(fragmentPath('')).to.equal(null);
  });
});

describe('tagFragmentHtml', () => {
  it('tags every section child with the source index and path', () => {
    const tpl = document.createElement('template');
    tpl.innerHTML = tagFragmentHtml({ html: FRAGMENT_HTML, index: '12', path: '/fragments/promo' });
    const tagged = [...tpl.content.querySelectorAll('[data-fragment]')];
    expect(tagged.map((el) => el.tagName)).to.deep.equal(['H2', 'DIV', 'P']);
    expect(tagged.every((el) => el.getAttribute('data-block-index') === '12')).to.equal(true);
    expect(tagged[0].getAttribute('data-fragment')).to.equal('/fragments/promo');
    expect([...tpl.content.children].some((s) => s.hasAttribute('data-fragment'))).to.equal(false);
  });
});

describe('fragment fetch tagging', () => {
  const originalFetch = window.fetch;
  const requests = [];

  before(() => {
    window.fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.includes('missing')) return new Response('nope', { status: 404 });
      return new Response(url.includes('nested')
        ? '<div><p>inner</p></div>'
        : `${FRAGMENT_HTML}<div><p><a href="/fragments/nested">n</a></p></div>`);
    };
    installFragmentFetch();
  });

  after(() => { window.fetch = originalFetch; });

  beforeEach(() => { requests.length = 0; });

  const indicesOf = async (url) => {
    const html = await (await window.fetch(url)).text();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    return [...new Set([...tpl.content.querySelectorAll('[data-block-index]')]
      .map((el) => el.getAttribute('data-block-index')))];
  };

  it('tags a fragment block source and skips the cache', async () => {
    trackFragments(mainOf('<div><div class="fragment" data-block-index="5"><div><div><a href="/fragments/promo">p</a></div></div></div></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['5']);
    expect(requests[0].init.cache).to.equal('no-store');
  });

  it('tags a bare top-level fragment link with its paragraph index', async () => {
    trackFragments(mainOf('<div><p data-prose-index="9"><a href="/fragments/promo">p</a></p></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['9']);
  });

  it('ignores a fragment link inside a sentence', async () => {
    trackFragments(mainOf('<div><p data-prose-index="9">Read <a href="/fragments/promo">our promo</a> first.</p></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal([]);
  });

  it('ignores fragment links inside other blocks', async () => {
    trackFragments(mainOf('<div><div class="cards" data-block-index="3"><div><div><p data-prose-index="4"><a href="/fragments/promo">p</a></p></div></div></div></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal([]);
  });

  it('assigns duplicate paths in order and nested fragments the outer index', async () => {
    trackFragments(mainOf('<div><p data-prose-index="2"><a href="/fragments/promo">a</a></p><p data-prose-index="30"><a href="/fragments/promo">b</a></p></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['2']);
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['30']);
    expect(await indicesOf('/fragments/nested.plain.html')).to.deep.equal(['2']);
  });

  it('keeps document order across bare links and fragment blocks', async () => {
    trackFragments(mainOf('<div><p data-prose-index="2"><a href="/fragments/promo">a</a></p><div class="fragment" data-block-index="30"><div><div><a href="/fragments/promo">b</a></div></div></div></div>'));
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['2']);
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['30']);
  });

  it('tracks the document main for loaders that reload the whole page', async () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<main><div><p data-prose-index="7"><a href="/fragments/promo">p</a></p></div></main>';
    const calls = [];
    const reload = withFragmentTracking((...args) => {
      calls.push(args);
      return 'done';
    });
    expect(await reload(doc)).to.equal('done');
    expect(calls).to.deep.equal([[doc, undefined]]);
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['7']);
  });

  it('tracks a re-rendered fragment block that is itself the scope', async () => {
    const block = mainOf('<div class="fragment" data-block-index="5"><div><div><a href="/fragments/promo">p</a></div></div></div>').firstElementChild;
    const replaced = { type: 'block', el: block };
    await withFragmentTracking(() => {})(document, replaced);
    expect(await indicesOf('/fragments/promo.plain.html')).to.deep.equal(['5']);
  });

  it('passes untracked and failed fetches through untouched', async () => {
    trackFragments(mainOf('<div><div class="fragment" data-block-index="5"><div><div>/fragments/missing</div></div></div></div>'));
    expect(await indicesOf('/fragments/other.plain.html')).to.deep.equal([]);
    expect(requests[0].init).to.equal(undefined);
    const resp = await window.fetch('/fragments/missing.plain.html');
    expect(resp.status).to.equal(404);
  });
});
