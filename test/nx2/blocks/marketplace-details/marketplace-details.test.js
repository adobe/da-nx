import { expect } from '@esm-bundle/chai';
import init, { findItemByHash } from '../../../../nx2/blocks/marketplace-details/marketplace-details.js';
import { MARKETPLACE_PATH, resetMarketplaceCache } from '../../../../nx2/blocks/marketplace/marketplace-utils.js';

const TRELLO = 'https://github.com/o/trello';
const MSM = 'https://github.com/o/apps/tree/main/msm';
const ROWS = [
  {
    Title: 'Trello', Description: 'Cards on boards', 'Doc Url': TRELLO, 'Try Url': 'https://example.com/try',
  },
  { Title: 'MSM', Description: 'Multi site', 'Doc Url': MSM },
  { Title: 'Docs', Description: 'Elsewhere', 'Doc Url': 'https://www.aem.live/docs' },
];
const READMES = {
  'https://raw.githubusercontent.com/o/trello/HEAD/README.md': '# Trello\n\n## Setup\n\n![shot](img/shot.png)',
  'https://raw.githubusercontent.com/o/apps/main/msm/README.md': '# MSM\n\n## Usage',
};

describe('findItemByHash', () => {
  const items = [
    { title: 'Trello', docHref: `${TRELLO}/` },
    { title: 'Docs', docHref: 'https://www.aem.live/docs' },
  ];

  it('matches plain, encoded and slash variants of a doc url', () => {
    [`#${TRELLO}`, `#${TRELLO}/`, `#${encodeURIComponent(TRELLO)}`].forEach((hash) => {
      expect(findItemByHash({ items, hash })?.title, hash).to.equal('Trello');
    });
  });

  it('returns undefined for empty, malformed, unknown and non-GitHub hashes', () => {
    ['', '#', '#%E0%A4%A', '#https://github.com/o/other', '#https://www.aem.live/docs'].forEach((hash) => {
      expect(findItemByHash({ items, hash }), hash).to.equal(undefined);
    });
  });
});

describe('nx-marketplace-details', () => {
  let div;
  let origFetch;
  let readmeStatus;

  async function waitForRender(el, selector = '.readme, .error') {
    for (let i = 0; i < 100; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
      if (el.shadowRoot.querySelector(selector)) break;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    await el.updateComplete;
  }

  function mount(hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    div = document.createElement('div');
    div.innerHTML = '<div><div>ignored</div></div>';
    document.body.append(div);
    init(div);
    return div.firstElementChild;
  }

  beforeEach(() => {
    resetMarketplaceCache();
    readmeStatus = 200;
    origFetch = window.fetch;
    window.fetch = async (url, opts) => {
      const href = String(url);
      if (new URL(href, window.location.origin).pathname === MARKETPLACE_PATH) {
        return new Response(JSON.stringify({ data: ROWS }), { status: 200 });
      }
      if (READMES[href]) return new Response(READMES[href], { status: readmeStatus });
      return origFetch(url, opts);
    };
  });

  afterEach(() => {
    window.fetch = origFetch;
    div?.remove();
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  });

  it('replaces the block content with the element', () => {
    const el = mount(`#${TRELLO}`);
    expect(el.tagName).to.equal('NX-MARKETPLACE-DETAILS');
    expect(div.children.length).to.equal(1);
    expect(div.style.display).to.equal('contents');
  });

  it('renders the sheet row as header and the README below', async () => {
    const el = mount(`#${TRELLO}`);
    await waitForRender(el);
    const { shadowRoot } = el;
    expect(shadowRoot.querySelector('h1').textContent.trim()).to.equal('Trello');
    expect(shadowRoot.querySelector('.header p').textContent.trim()).to.equal('Cards on boards');
    const links = [...shadowRoot.querySelectorAll('.header-actions a')];
    expect(links.map((a) => [a.textContent.trim(), a.href, a.target])).to.deep.equal([
      ['Try out', 'https://example.com/try', '_blank'],
      ['View on GitHub', TRELLO, '_blank'],
    ]);
    expect(shadowRoot.querySelector('.readme h2').textContent).to.equal('Setup');
    expect(shadowRoot.querySelector('.readme img').getAttribute('src'))
      .to.equal('https://raw.githubusercontent.com/o/trello/HEAD/img/shot.png');
  });

  it('links back to the parent page', async () => {
    const el = mount(`#${TRELLO}`);
    await waitForRender(el);
    const parent = window.location.pathname.replace(/\/[^/]*\/?$/, '') || '/';
    expect(el.shadowRoot.querySelector('.back').getAttribute('href')).to.equal(parent);
  });

  it('shows not found for a url that is not in the marketplace', async () => {
    const el = mount('#https://github.com/evil/phish');
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('.error').textContent.trim()).to.equal('Extension not found.');
    expect(el.shadowRoot.querySelector('h1')).to.equal(null);
    expect(el.shadowRoot.querySelector('.back')).to.not.equal(null);
  });

  it('keeps the header and links to GitHub when the README fails', async () => {
    readmeStatus = 404;
    const el = mount(`#${TRELLO}`);
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('h1').textContent.trim()).to.equal('Trello');
    expect(el.shadowRoot.querySelector('.error').textContent.trim()).to.equal('Could not load the README.');
    expect(el.shadowRoot.querySelector('.readme')).to.equal(null);
  });

  it('re-renders when the hash changes', async () => {
    const el = mount(`#${TRELLO}`);
    await waitForRender(el);
    window.history.replaceState(null, '', `${window.location.pathname}#${MSM}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitForRender(el, '.readme h2');
    for (let i = 0; i < 100 && el.shadowRoot.querySelector('h1')?.textContent.trim() !== 'MSM'; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    expect(el.shadowRoot.querySelector('h1').textContent.trim()).to.equal('MSM');
    expect(el.shadowRoot.querySelector('.readme h2').textContent).to.equal('Usage');
  });
});
