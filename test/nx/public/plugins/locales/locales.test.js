import { expect } from '@esm-bundle/chai';
import { provideSdk } from 'https://da.live/nx/utils/sdk.js';
import '../../../../../nx/public/plugins/locales/locales.js';
import { setContext } from '../../../../../nx/public/plugins/locales/index.js';
import {
  DA_ADMIN, calls, installFetch, makeSite, restoreFetch, waitFor,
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

// Like the DA SDK's actions.daFetch: a network error comes back as a 500.
const daFetch = async (url, opts) => {
  try {
    return await window.fetch(url, opts);
  } catch {
    return new Response(null, { status: 500 });
  }
};

describe('Locales panel', function panel() {
  // Publishing starts at most 2.5 calls a second.
  this.timeout(5000);

  const opened = [];
  let el;

  const install = (getStatus, configStatus = 200) => installFetch((call) => (
    call.url.endsWith('/translate.json')
      ? new Response(JSON.stringify(CONFIG), { status: configStatus })
      : new Response(null, { status: getStatus(call) })
  ));

  // Opens the panel on /en/page; getStatus answers all later calls.
  const open = async (getStatus, {
    configStatus, siteOpts = { hlx6: true }, fetch = daFetch,
  } = {}) => {
    install(getStatus, configStatus);
    const { org, site } = makeSite(siteOpts);
    setContext({ org, repo: site, path: '/en/page', fetch });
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
  const getError = () => el.shadowRoot.querySelector('.error-message')?.textContent;
  const methods = () => calls.map(({ method }) => method);

  beforeEach(() => {
    setMockIms({ token: null });
    opened.length = 0;
  });

  afterEach(() => {
    el.remove();
    resetMockIms();
    restoreFetch();
  });

  it('loads the languages with the fetch of the editor', async () => {
    install(() => 200);
    const { org, site } = makeSite();
    const sdkCalls = [];
    provideSdk({
      context: { org, repo: site, path: '/en/page' },
      actions: { daFetch: (url, opts) => { sdkCalls.push(url); return daFetch(url, opts); } },
    });
    await waitFor(() => document.querySelector('nx-locales')?.shadowRoot.querySelector('button'));
    el = document.querySelector('nx-locales');
    expect(sdkCalls[1]).to.equal(`${DA_ADMIN}/source/${org}/${site}/.da/translate.json`);
  });

  it('copies a missing page and opens it', async () => {
    const site = await open(({ method }) => (method === 'GET' ? 404 : 200));
    click('Edit', 'French');
    await waitFor(() => opened.length);
    expect(methods()).to.deep.equal(['GET', 'PUT']);
    expect(opened).to.deep.equal([`${site}/fr/page`]);
    expect(getError()).to.equal(undefined);
  });

  it('copies on legacy DA when the site check fails', async () => {
    const site = await open(({ method }) => (method === 'GET' ? 404 : 204), { siteOpts: { pingFails: true } });
    click('Edit', 'French');
    await waitFor(() => opened.length);
    expect(calls[1].url).to.equal(`${DA_ADMIN}/copy${site}/en/page.html`);
  });

  it('opens an existing page without copying', async () => {
    const site = await open(() => 200);
    click('Edit', 'German');
    await waitFor(() => opened.length);
    expect(methods()).to.deep.equal(['GET']);
    expect(opened).to.deep.equal([`${site}/de/page`]);
  });

  it('opens a page that was created in the meantime', async () => {
    const site = await open(({ method }) => (method === 'GET' ? 404 : 409));
    click('Edit', 'French');
    await waitFor(() => opened.length);
    expect(opened).to.deep.equal([`${site}/fr/page`]);
    expect(getError()).to.equal(undefined);
  });

  it('shows an error and stays on the page when the copy fails', async () => {
    const site = await open(({ method }) => (method === 'GET' ? 404 : 403));
    click('Edit', 'French');
    await waitFor(getError);
    expect(getError()).to.equal(`There was an error copying ${site}/en/page (403).`);
    expect(opened).to.deep.equal([]);
  });

  it('neither copies nor opens a page it cannot read', async () => {
    const site = await open(() => 403);
    click('Edit', 'German');
    await waitFor(getError);
    expect(getError()).to.equal(`There was an error reading ${site}/de/page (403).`);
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
      if (url.includes('/en/')) throw new TypeError('Failed to fetch');
      return url.includes('/de/') ? 403 : 404;
    });
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error publishing /en/page (500), /de/page (403).');
  });

  it('names a page that has a preview but could not be published', async () => {
    await open(({ url }) => (url.includes('/preview/en/') ? 200 : 404));
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error publishing /en/page (404).');
  });

  it('names a page whose publish request throws, once the others are done', async () => {
    await open(({ url }) => {
      if (url.includes('/preview/en/')) throw new TypeError('Failed to fetch');
      return 200;
    }, { fetch: (url, opts) => window.fetch(url, opts) });
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was an error publishing /en/page (Failed to fetch).');
    expect(calls.filter(({ url }) => url.includes('/live/')).length).to.equal(2);
  });

  it('says so when there was nothing to publish', async () => {
    await open(() => 404);
    click('Publish all', 'Global languages');
    await waitFor(getError);
    expect(getError()).to.equal('There was nothing to publish.');
  });

  it('shows no message once everything is published', async () => {
    await open(() => 200);
    click('Publish all', 'Global languages');
    await waitFor(() => calls.filter(({ url }) => url.includes('/live/')).length === 3);
    await waitFor(() => !el.shadowRoot.querySelector('.message, .error-message'));
  });

  it('shows an error when the languages cannot be read', async () => {
    await open(() => 200, { configStatus: 403 });
    expect(getError()).to.equal('There was an error fetching languages.');
  });
});
