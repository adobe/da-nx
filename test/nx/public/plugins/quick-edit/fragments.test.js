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

  describe('repeated fragments', () => {
    const bareLink = (index, path = '/fragments/promo') => `<div><p data-prose-index="${index}"><a href="${path}">p</a></p></div>`;
    const fragmentBlock = (index, path = '/fragments/promo') => `<div><div class="fragment" data-block-index="${index}"><div><div><a href="${path}">p</a></div></div></div></div>`;
    let main;

    const render = (html) => {
      main = mainOf(html);
      document.body.append(main);
      trackFragments(main);
      return [...main.querySelectorAll('a')];
    };
    const load = async (href) => mainOf(await (await window.fetch(`${href}.plain.html`)).text());
    const loadLink = async (a) => {
      const fragment = await load(a.getAttribute('href'));
      a.parentElement.replaceWith(...fragment.children);
    };
    const settle = () => new Promise((resolve) => { setTimeout(resolve); });
    const indices = (selector = 'h2') => [...main.querySelectorAll(selector)]
      .map((el) => el.getAttribute('data-block-index'));

    afterEach(() => main.remove());

    it('gives each copy the index of the source it replaces', async () => {
      const [block, link] = render(`${fragmentBlock(2)}${bareLink(30)}`);
      await loadLink(link);
      const fragment = await load('/fragments/promo');
      block.closest('.fragment').replaceChildren(...fragment.children);
      await settle();
      expect(indices()).to.deep.equal(['2', '30']);
    });

    it('still tags a fragment that an outdated page load requested first', async () => {
      const [link] = render(bareLink(30));
      await load('/fragments/promo');
      await loadLink(link);
      await settle();
      expect(indices()).to.deep.equal(['30']);
    });

    it('still tags each copy when an outdated page load requested the fragment first', async () => {
      const [first, second] = render(`${bareLink(2)}${bareLink(30)}`);
      await load('/fragments/promo');
      await load('/fragments/promo');
      await loadLink(second);
      await loadLink(first);
      await settle();
      expect(indices()).to.deep.equal(['2', '30']);
    });

    it('leaves a copy outside main untagged', async () => {
      const [link] = render(bareLink(30));
      await loadLink(link);
      const footer = document.createElement('footer');
      footer.innerHTML = '<div><a href="/fragments/promo">p</a></div>';
      document.body.append(footer);
      try {
        const fragment = await load('/fragments/promo');
        footer.firstElementChild.replaceWith(...fragment.children);
        await settle();
        expect(indices()).to.deep.equal(['30']);
        expect(footer.querySelector('h2').hasAttribute('data-block-index')).to.equal(false);
      } finally {
        footer.remove();
      }
    });

    it('follows content inserted before its source is removed', async () => {
      const [first, second] = render(`<div>${fragmentBlock(2)}</div>${bareLink(30)}`);
      await loadLink(second);
      const fragment = await load('/fragments/promo');
      const wrapper = first.closest('.fragment').parentElement;
      [...fragment.children].forEach((child) => wrapper.before(child));
      wrapper.remove();
      await settle();
      expect(indices()).to.deep.equal(['2', '30']);
    });

    it('leaves a copy without an index when its link is in a sentence', async () => {
      const [sentence, link] = render(`<div><p data-prose-index="2">Read <a href="/fragments/promo">our promo</a> first.</p></div>${bareLink(30)}`);
      await loadLink(sentence);
      await loadLink(link);
      await settle();
      expect(indices()).to.deep.equal([null, '30']);
    });

    it('gives a nested copy the index of its outer fragment', async () => {
      const [outer, link] = render(`${bareLink(2)}${bareLink(30, '/fragments/nested')}`);
      await loadLink(outer);
      await settle();
      await loadLink(main.querySelector('a'));
      await loadLink(link);
      await settle();
      const inner = [...main.querySelectorAll('p')].filter((el) => el.textContent === 'inner');
      expect(inner.map((el) => el.getAttribute('data-block-index'))).to.deep.equal(['2', '30']);
    });

    it('gives a nested copy the index of its outer fragment when it lands last', async () => {
      const [outer, link] = render(`${bareLink(2)}${bareLink(30, '/fragments/nested')}`);
      await loadLink(outer);
      await settle();
      const nested = main.querySelector('a');
      const fragment = await load(nested.getAttribute('href'));
      await loadLink(link);
      await settle();
      nested.parentElement.replaceWith(...fragment.children);
      await settle();
      const inner = [...main.querySelectorAll('p')].filter((el) => el.textContent === 'inner');
      expect(inner.map((el) => el.getAttribute('data-block-index'))).to.deep.equal(['2', '30']);
    });

    it('follows a source that is decorated outside the page', async () => {
      const [first, second] = render(`${fragmentBlock(2)}${bareLink(30)}`);
      const detached = mainOf('<div></div>');
      const section = main.firstElementChild;
      detached.append(section);
      await settle();
      await loadLink(second);
      const fragment = await load('/fragments/promo');
      first.closest('.fragment').replaceWith(...fragment.children);
      await settle();
      main.prepend(section);
      expect(indices()).to.deep.equal(['2', '30']);
    });

    it('keeps different fragments apart when they are inserted together', async () => {
      const [first, second] = render(`<div>${bareLink(2)}${bareLink(30, '/fragments/nested')}</div>`);
      const contents = await Promise.all([first, second].map((a) => load(a.getAttribute('href'))));
      main.firstElementChild.replaceChildren(...contents.flatMap(({ children }) => [...children]));
      await settle();
      expect(indices('[data-fragment="/fragments/promo"]').every((index) => index === '2')).to.equal(true);
      expect(indices('[data-fragment="/fragments/nested"]')).to.deep.equal(['30']);
    });

    it('uses the index the source has when its content lands', async () => {
      const [link] = render(bareLink(30));
      const fragment = await load(link.getAttribute('href'));
      link.parentElement.setAttribute('data-prose-index', '33');
      link.parentElement.replaceWith(...fragment.children);
      await settle();
      expect(indices()).to.deep.equal(['33']);
    });

    it('leaves the links alone', () => {
      const html = `${bareLink(2)}${fragmentBlock(30, '/fragments/promo?a=b')}`;
      render(html);
      expect(main.innerHTML).to.equal(html);
    });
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
