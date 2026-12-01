import { expect } from '@esm-bundle/chai';
import init, { findItem, getDocHref } from '../../../../nx2/blocks/marketplace-details/marketplace-details.js';
import { MARKETPLACE_PATH, resetMarketplaceCache } from '../../../../nx2/blocks/marketplace/marketplace-utils.js';
import { DA_ADMIN, HLX_ADMIN } from '../../../../nx2/utils/utils.js';

const TRELLO = 'https://github.com/o/trello';
// A local image, so the hero loads without a real network request.
const HERO = new URL('/nx2/img/icons/S2_Icon_Apps_20_N.svg', window.location.origin).href;
const MSM = 'https://github.com/o/apps/tree/main/msm';
const ROWS = [
  {
    Title: 'Trello',
    Description: 'Cards on boards',
    'Doc Url': TRELLO,
    'Try Url': 'https://example.com/try',
    Category: 'Extension',
    Status: 'Early Access',
    Image: HERO,
    Date: '2026-10-01',
    Type: 'App',
    Logo: HERO,
  },
  { Title: 'MSM', Description: 'Multi site', 'Doc Url': MSM },
  { Title: 'Docs', Description: 'Elsewhere', 'Doc Url': 'https://www.aem.live/docs' },
];
const READMES = {
  'https://raw.githubusercontent.com/o/trello/HEAD/README.md': '# Trello\n\n## Setup\n\n![shot](img/shot.png)',
  'https://raw.githubusercontent.com/o/apps/main/msm/README.md': '# MSM\n\n## Usage',
};

describe('getDocHref', () => {
  it('reads the ext query parameter', () => {
    expect(getDocHref({ search: `?x=1&ext=${TRELLO}`, hash: '#/org/site' })).to.equal(TRELLO);
    expect(getDocHref({ search: `?ext=${encodeURIComponent(TRELLO)}`, hash: '' })).to.equal(TRELLO);
  });

  it('still reads old links that carried the doc url as hash', () => {
    expect(getDocHref({ search: '', hash: `#${TRELLO}` })).to.equal(TRELLO);
    expect(getDocHref({ search: '', hash: `#${encodeURIComponent(TRELLO)}` })).to.equal(TRELLO);
  });

  it('returns undefined without a doc url', () => {
    [{ search: '', hash: '' }, { search: '', hash: '#/org/site' }, { search: '', hash: '#%E0%A4%A' }]
      .forEach((location) => expect(getDocHref(location), location.hash).to.equal(undefined));
  });
});

describe('findItem', () => {
  const items = [
    { title: 'Trello', docHref: `${TRELLO}/` },
    { title: 'Docs', docHref: 'https://www.aem.live/docs' },
  ];

  it('matches a doc url with or without a trailing slash', () => {
    [TRELLO, `${TRELLO}/`].forEach((docHref) => {
      expect(findItem({ items, docHref })?.title, docHref).to.equal('Trello');
    });
  });

  it('returns undefined for missing, unknown and non-GitHub doc urls', () => {
    [undefined, '', 'https://github.com/o/other', 'https://www.aem.live/docs'].forEach((docHref) => {
      expect(findItem({ items, docHref }), docHref).to.equal(undefined);
    });
  });
});

describe('nx-marketplace-details', () => {
  let div;
  let origFetch;
  let readmeStatus;
  let commitStatus;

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

  // `ext` holds the doc url, the hash the site, e.g. `?ext=<url>#/org/site`.
  function mount(docHref, site = '') {
    const url = new URL(window.location.href);
    url.searchParams.set('ext', docHref);
    url.hash = site;
    window.history.replaceState(null, '', url.href);
    div = document.createElement('div');
    div.innerHTML = '<div><div>ignored</div></div>';
    document.body.append(div);
    init(div);
    return div.firstElementChild;
  }

  let siteConfig;
  let configStatus;
  let configActions;
  let saved;

  beforeEach(() => {
    resetMarketplaceCache();
    readmeStatus = 200;
    commitStatus = 200;
    siteConfig = { ':type': 'sheet', ':sheetname': 'data', data: [] };
    configStatus = 200;
    configActions = 'read,write';
    saved = [];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const href = String(url);
      if (href.startsWith(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
      if (href.startsWith(`${DA_ADMIN}/config/o/s/`)) {
        const headers = { 'x-da-actions': `/o/s/=${configActions}` };
        if (opts.method === 'PUT') {
          saved.push(JSON.parse(opts.body.get('config')));
          return new Response('', { status: configStatus, headers });
        }
        return new Response(JSON.stringify(siteConfig), { status: 200, headers });
      }
      if (new URL(href, window.location.origin).pathname === MARKETPLACE_PATH) {
        return new Response(JSON.stringify({ data: ROWS }), { status: 200 });
      }
      if (READMES[href]) return new Response(READMES[href], { status: readmeStatus });
      if (href.startsWith('https://api.github.com/repos/o/trello/commits')) {
        const body = [{ commit: { committer: { date: '2026-10-28T10:00:00Z' } } }];
        return new Response(JSON.stringify(body), { status: commitStatus });
      }
      if (href.startsWith('https://api.github.com/')) return new Response('[]', { status: 200 });
      return origFetch(url, opts);
    };
  });

  afterEach(() => {
    window.fetch = origFetch;
    div?.remove();
    const url = new URL(window.location.href);
    url.searchParams.delete('ext');
    url.hash = '';
    window.history.replaceState(null, '', url.href);
  });

  it('replaces the block content with the element', () => {
    const el = mount(TRELLO);
    expect(el.tagName).to.equal('NX-MARKETPLACE-DETAILS');
    expect(div.children.length).to.equal(1);
    expect(div.style.display).to.equal('contents');
  });

  it('renders the sheet row as header and the README below', async () => {
    const el = mount(TRELLO);
    await waitForRender(el);
    const { shadowRoot } = el;
    expect(shadowRoot.querySelector('.hero').getAttribute('src')).to.equal(HERO);
    expect(shadowRoot.querySelector('.info h1').textContent.trim()).to.equal('Trello');
    expect(shadowRoot.querySelector('.status').textContent.trim()).to.equal('Early Access');
    expect(shadowRoot.querySelector('.description').textContent.trim()).to.equal('Cards on boards');
    expect(shadowRoot.querySelector('.item-icon')).to.equal(null);
    const links = [...shadowRoot.querySelectorAll('.info a')];
    expect(links.map((a) => [a.textContent.trim(), a.href, a.target])).to.deep.equal([
      ['View on GitHub', TRELLO, '_blank'],
    ]);
    expect(shadowRoot.querySelector('.readme h2').textContent).to.equal('Setup');
    expect(shadowRoot.querySelector('.readme img').getAttribute('src'))
      .to.equal('https://raw.githubusercontent.com/o/trello/HEAD/img/shot.png');
  });

  const getMeta = (el) => [...el.shadowRoot.querySelectorAll('.meta > div')]
    .map((row) => [row.querySelector('dt').textContent.trim(), row.querySelector('dd').textContent.trim()]);

  async function waitForMeta(el, label) {
    for (let i = 0; i < 100 && !getMeta(el).some(([dt]) => dt === label); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
    }
  }

  it('lists creator, category and last commit date', async () => {
    const el = mount(TRELLO);
    await waitForRender(el);
    await waitForMeta(el, 'Updated');
    expect(getMeta(el)).to.deep.equal([
      ['Created by', 'o'],
      ['Category', 'Extension'],
      ['Updated', 'Oct 28, 2026'],
    ]);
  });

  it('falls back to the sheet date when GitHub limits the request', async () => {
    commitStatus = 403;
    const el = mount(TRELLO);
    await waitForRender(el);
    await waitForMeta(el, 'Updated');
    expect(getMeta(el).at(-1)).to.deep.equal(['Updated', 'Oct 1, 2026']);
  });

  it('hides rows and the hero it has no data for', async () => {
    const el = mount(MSM);
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('.hero')).to.equal(null);
    expect(el.shadowRoot.querySelector('.status')).to.equal(null);
    expect(getMeta(el)).to.deep.equal([['Created by', 'o']]);
  });

  it('hides the hero when the image fails to load', async () => {
    const el = mount(TRELLO);
    await waitForRender(el);
    el.shadowRoot.querySelector('.hero').dispatchEvent(new Event('error'));
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.hero')).to.equal(null);
  });

  it('links back to the parent page', async () => {
    const el = mount(TRELLO);
    await waitForRender(el);
    const parent = window.location.pathname.replace(/\/[^/]*\/?$/, '') || '/';
    const back = el.shadowRoot.querySelector('.back');
    expect(back.getAttribute('href')).to.equal(parent);
    expect(back.textContent.trim()).to.equal('Back');
  });

  it('shows not found for a url that is not in the marketplace', async () => {
    const el = mount('https://github.com/evil/phish');
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('.error').textContent.trim()).to.equal('Extension not found.');
    expect(el.shadowRoot.querySelector('h1')).to.equal(null);
    expect(el.shadowRoot.querySelector('.back')).to.not.equal(null);
  });

  it('keeps the header and links to GitHub when the README fails', async () => {
    readmeStatus = 404;
    const el = mount(TRELLO);
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('h1').textContent.trim()).to.equal('Trello');
    expect(el.shadowRoot.querySelector('.error').textContent.trim()).to.equal('Could not load the README.');
    expect(el.shadowRoot.querySelector('.readme')).to.equal(null);
  });

  it('still renders old links with the doc url as hash', async () => {
    const url = new URL(window.location.href);
    url.hash = TRELLO;
    window.history.replaceState(null, '', url.href);
    div = document.createElement('div');
    document.body.append(div);
    init(div);
    const el = div.firstElementChild;
    await waitForRender(el);
    expect(el.shadowRoot.querySelector('.info h1').textContent.trim()).to.equal('Trello');
  });

  const installButton = (el) => [...el.shadowRoot.querySelectorAll('.actions button')]
    .find((b) => b.textContent.trim() === 'Install');
  // Booleans keep failure reports small; serializing a DOM node can crash the test browser.
  const hasInstall = (el) => Boolean(installButton(el));
  const isShownInstalled = (el) => Boolean(el.shadowRoot.querySelector('.installed'));

  async function waitFor(el, check) {
    for (let i = 0; i < 100 && !check(); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
    }
  }

  it('shows installed when the try url is in the apps sheet of the site', async () => {
    siteConfig = {
      ':type': 'multi-sheet', ':names': ['apps'], apps: { data: [{ title: 'Trello', path: 'https://example.com/try' }] },
    };
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => el.shadowRoot.querySelector('.installed'));
    expect(el.shadowRoot.querySelector('.installed').textContent.trim()).to.equal('Installed');
    expect(hasInstall(el)).to.equal(false);
  });

  it('installs into the apps sheet with name, url and icon', async () => {
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => installButton(el));
    installButton(el).click();
    await waitFor(el, () => el.shadowRoot.querySelector('.installed'));
    expect(saved).to.have.length(1);
    expect(saved[0].apps.data).to.deep.equal([{ title: 'Trello', path: 'https://example.com/try', image: HERO }]);
    expect(saved[0].data.data).to.deep.equal([]);
    expect(hasInstall(el)).to.equal(false);
  });

  it('installs into the latest config, keeping changes made after the page loaded', async () => {
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => installButton(el));
    siteConfig = {
      ':type': 'multi-sheet', ':names': ['data'], data: { data: [{ key: 'added-later', value: '1' }] },
    };
    installButton(el).click();
    await waitFor(el, () => isShownInstalled(el));
    expect(saved).to.have.length(1);
    expect(saved[0].data.data).to.deep.equal([{ key: 'added-later', value: '1' }]);
    expect(saved[0].apps.data).to.have.length(1);
  });

  it('does not save when the extension was installed in the meantime', async () => {
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => installButton(el));
    siteConfig = {
      ':type': 'multi-sheet', ':names': ['apps'], apps: { data: [{ title: 'Trello', path: 'https://example.com/try' }] },
    };
    installButton(el).click();
    await waitFor(el, () => isShownInstalled(el));
    expect(saved).to.have.length(0);
    expect(isShownInstalled(el)).to.equal(true);
  });

  it('saves to the site it was clicked on, even if the site changes meanwhile', async () => {
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => installButton(el));
    installButton(el).click();
    const url = new URL(window.location.href);
    url.hash = '/o/other';
    window.history.replaceState(null, '', url.href);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(el, () => saved.length);
    expect(saved).to.have.length(1);
    expect(isShownInstalled(el)).to.equal(false);
  });

  it('keeps the install button when saving fails', async () => {
    configStatus = 500;
    const el = mount(TRELLO, '#/o/s');
    await waitForRender(el);
    await waitFor(el, () => installButton(el));
    installButton(el).click();
    await waitFor(el, () => saved.length && !installButton(el)?.disabled);
    expect(isShownInstalled(el)).to.equal(false);
    expect(hasInstall(el)).to.equal(true);
  });

  it('hides install without write access, a site or an install url', async () => {
    configActions = 'read';
    const readOnly = mount(TRELLO, '#/o/s');
    await waitForRender(readOnly);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(hasInstall(readOnly)).to.equal(false);
    div.remove();

    configActions = 'read,write';
    const noSite = mount(TRELLO);
    await waitForRender(noSite);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(hasInstall(noSite)).to.equal(false);
    div.remove();

    const noTryUrl = mount(MSM, '#/o/s');
    await waitForRender(noTryUrl);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(hasInstall(noTryUrl)).to.equal(false);
  });

  it('updates the install state when the site changes', async () => {
    const el = mount(TRELLO);
    await waitForRender(el);
    expect(hasInstall(el)).to.equal(false);
    const url = new URL(window.location.href);
    url.hash = '/o/s';
    window.history.replaceState(null, '', url.href);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(el, () => installButton(el));
    expect(hasInstall(el)).to.equal(true);
  });
});
