import { expect } from '@esm-bundle/chai';
import { provideSdk } from 'https://da.live/nx/utils/sdk.js';
import {
  calls, installFetch, makeSite, restoreFetch, waitFor,
} from '../../../../loc/hlx6/mock-fetch.js';

// Dynamic-expression import so the import-map plugin does not rewrite it.
const imsPath = '../../../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

const CONFIG = {
  languages: {
    data: [
      { name: 'English', location: '/en' },
      { name: 'German', location: '/de' },
      { name: 'French', location: '/fr' },
    ],
  },
  locales: { data: [{ name: 'Switzerland', location: '/ch' }] },
};

describe('Locales panel', () => {
  const opened = [];
  let setContext;
  let el;

  // Opens the panel on /en/page of a Helix 6 site; getStatus answers all later calls.
  const open = async (getStatus, { configStatus = 200 } = {}) => {
    installFetch((call) => (call.url.endsWith('/translate.json')
      ? new Response(JSON.stringify(CONFIG), { status: configStatus })
      : new Response('', { status: getStatus(call) })));
    const { org, site } = makeSite({ hlx6: true });
    setContext({ org, repo: site, path: '/en/page', token: 'sdk-token' });
    el = document.createElement('nx-locales');
    Object.assign(el, {
      org, site, path: '/en/page', actions: { setHash: (hash) => opened.push(hash) },
    });
    document.body.append(el);
    await waitFor(() => el.shadowRoot.querySelector('button, .error-message'));
    calls.length = 0;
    return `/${org}/${site}`;
  };

  const click = (label, name) => {
    const rows = [...el.shadowRoot.querySelectorAll('li, .lang-group-header')];
    const row = rows.find((item) => item.querySelector('p').textContent === name);
    [...row.querySelectorAll('button')].find((button) => button.textContent === label).click();
  };
  const getError = () => el.shadowRoot.querySelector('.error-message')?.textContent.trim();
  const methods = () => calls.map(({ method }) => method);

  before(async () => {
    installFetch(() => new Response(JSON.stringify(CONFIG), { status: 200 }));
    await import('../../../../../nx/public/plugins/locales/locales.js');
    ({ setContext } = await import('../../../../../nx/public/plugins/locales/index.js'));
    const { org, site } = makeSite();
    provideSdk({ context: { org, repo: site, path: '/en/page' }, token: 'sdk-token', actions: {} });
    await waitFor(() => document.querySelector('nx-locales')?.shadowRoot.querySelector('button'));
    document.querySelector('nx-locales').remove();
    restoreFetch();
  });

  beforeEach(() => {
    setMockIms({ token: null });
    opened.length = 0;
  });

  afterEach(() => {
    el.remove();
    resetMockIms();
    restoreFetch();
  });

  it('copies a missing page and opens it', async () => {
    const site = await open(({ method }) => (method === 'GET' ? 404 : 200));
    click('Edit', 'French');
    await waitFor(() => opened.length);
    expect(methods()).to.deep.equal(['GET', 'PUT']);
    expect(opened).to.deep.equal([`${site}/fr/page`]);
    expect(getError()).to.equal(undefined);
  });

  it('opens an existing page without copying', async () => {
    const site = await open(() => 200);
    click('Edit', 'German');
    await waitFor(() => opened.length);
    expect(methods()).to.deep.equal(['GET']);
    expect(opened).to.deep.equal([`${site}/de/page`]);
  });

  it('shows an error and stays on the page when the copy fails', async () => {
    await open(({ method }) => (method === 'GET' ? 404 : 403));
    click('Edit', 'French');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error opening the French page.');
    expect(opened).to.deep.equal([]);
  });

  it('neither copies nor opens a page it cannot read', async () => {
    await open(() => 403);
    click('Edit', 'German');
    await waitFor(getError);
    expect(methods()).to.deep.equal(['GET']);
    expect(opened).to.deep.equal([]);
  });

  it('clears an error on the next try', async () => {
    await open(({ url }) => (url.includes('/de/') ? 403 : 200));
    click('Edit', 'German');
    await waitFor(getError);
    click('Edit', 'French');
    await waitFor(() => opened.length);
    expect(getError()).to.equal(undefined);
  });

  it('names the pages it could not publish, except those that do not exist', async () => {
    await open(({ url }) => {
      if (url.includes('/de/')) return 403;
      return url.includes('/fr/') ? 404 : 200;
    });
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error publishing /de/page.');
  });

  it('reports only the page whose request fails', async () => {
    await open(({ url }) => {
      if (url.includes('/de/')) throw new TypeError('Failed to fetch');
      return 200;
    });
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error publishing /de/page.');
  });

  it('shows no message once everything is published', async () => {
    await open(() => 200);
    click('Publish all', 'Global languages');
    await waitFor(() => calls.filter(({ url }) => url.includes('/live/')).length === 3);
    await waitFor(() => !el.shadowRoot.querySelector('.message'));
  });

  it('shows an error when the languages cannot be read', async () => {
    await open(() => 200, { configStatus: 403 });
    expect(getError()).to.equal('There was an error fetching languages.');
  });
});
