import { expect } from '@esm-bundle/chai';
import {
  HLX_ADMIN, AEM_API, DA_ADMIN, DA_CONTENT,
} from '../../../nx2/utils/utils.js';
import {
  calls, installFetch, restoreFetch, lastCall, callsTo,
} from '../mocks/fetch.js';

import {
  daFetch,
  isHlx6,
  signout,
  fromPath,
  source,
  versions,
  config,
  org,
  status,
  aem,
  snapshot,
  jobs,
} from '../../../nx2/utils/api.js';

// Dynamic-expression import (not a literal string) so @web/dev-server-import-maps
// does not rewrite this to ...?wds-import-map=0. The same mock URL is reached at
// runtime via the inline importmap when api.js's dynamic IIFE imports ims.js, so
// both this test and api.js receive the *same* mock module instance.
const imsPath = '../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

const STORAGE_KEY = 'hlx6-upgrade';

let counter = 0;
const uniq = (label) => {
  counter += 1;
  return `${label}-${counter}-${Math.floor(Math.random() * 1e6)}`;
};

const makeOrgSite = ({ hlx6 = false } = {}) => {
  const o = uniq('org');
  const s = uniq('site');
  if (hlx6) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...(JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}),
      [`/${o}/${s}`]: true,
    }));
  }
  return { org: o, site: s };
};

// Stands in for the DA SDK's actions.daFetch, which adds its own token.
const sdkFetch = (url, opts = {}) => window.fetch(url, {
  ...opts, headers: { ...opts.headers, Authorization: 'Bearer sdk-token' },
});

const authHeaders = () => calls.map((c) => c.headers.Authorization);

describe('api.js', () => {
  beforeEach(() => {
    resetMockIms();
    installFetch();
  });

  afterEach(() => {
    restoreFetch();
  });

  describe('daFetch', () => {
    it('attaches Authorization for ALLOWED_TOKEN origins', async () => {
      await daFetch({ url: `${HLX_ADMIN}/ping/x/y` });
      expect(lastCall().headers.Authorization).to.equal('Bearer test-token');
    });

    it('also attaches x-content-source-authorization for HLX_ADMIN and AEM_API', async () => {
      await daFetch({ url: `${HLX_ADMIN}/ping/x/y` });
      expect(lastCall().headers['x-content-source-authorization']).to.equal('Bearer test-token');

      await daFetch({ url: `${AEM_API}/some/path` });
      expect(lastCall().headers['x-content-source-authorization']).to.equal('Bearer test-token');
    });

    it('does not attach auth for unknown origins', async () => {
      await daFetch({ url: 'https://example.com/foo' });
      expect(lastCall().headers.Authorization).to.be.undefined;
      expect(lastCall().headers['x-content-source-authorization']).to.be.undefined;
    });

    it('parses x-da-child-actions into permissions', async () => {
      restoreFetch();
      installFetch({ headers: { 'x-da-child-actions': 'role=read,write,delete' } });
      const resp = await daFetch({ url: `${AEM_API}/some/path` });
      expect(resp.permissions).to.deep.equal(['read', 'write', 'delete']);
    });

    it('falls back to x-da-actions when child actions missing', async () => {
      restoreFetch();
      installFetch({ headers: { 'x-da-actions': 'role=read,write' } });
      const resp = await daFetch({ url: `${AEM_API}/some/path` });
      expect(resp.permissions).to.deep.equal(['read', 'write']);
    });

    it('falls back to [read, write] when no permission headers on AEM_API', async () => {
      const resp = await daFetch({ url: `${AEM_API}/some/path` });
      expect(resp.permissions).to.deep.equal(['read', 'write']);
    });

    it('does not fake permissions when no permission headers on non-AEM_API origins', async () => {
      const respDaAdmin = await daFetch({ url: `${DA_ADMIN}/some/path` });
      expect(respDaAdmin.permissions).to.be.undefined;

      const respHlxAdmin = await daFetch({ url: `${HLX_ADMIN}/some/path` });
      expect(respHlxAdmin.permissions).to.be.undefined;
    });

    it('does not fake permissions on AEM_API auth errors (401/403) or server errors (5xx)', async () => {
      restoreFetch();
      installFetch({ status: 401 });
      const unauthorized = await daFetch({ url: `${AEM_API}/some/path` });
      expect(unauthorized.permissions).to.be.undefined;

      restoreFetch();
      installFetch({ status: 403 });
      const forbidden = await daFetch({ url: `${AEM_API}/some/path` });
      expect(forbidden.permissions).to.be.undefined;

      restoreFetch();
      installFetch({ status: 500 });
      const serverError = await daFetch({ url: `${AEM_API}/some/path` });
      expect(serverError.permissions).to.be.undefined;
    });

    it('fakes [read, write] on AEM_API 404s - a new/unsaved doc, not a denied request', async () => {
      restoreFetch();
      installFetch({ status: 404 });
      const notFound = await daFetch({ url: `${AEM_API}/some/path` });
      expect(notFound.permissions).to.deep.equal(['read', 'write']);
    });

    it('returns {} and signs in when no access token', async () => {
      setMockIms({ token: null });
      const resp = await daFetch({ url: `${HLX_ADMIN}/ping/a/b` });
      expect(resp).to.deep.equal({});
    });

    it('sets referrerPolicy to unsafe-url for HLX_ADMIN and AEM_API', async () => {
      await daFetch({ url: `${HLX_ADMIN}/ping/x/y` });
      expect(lastCall().referrerPolicy).to.equal('unsafe-url');

      await daFetch({ url: `${AEM_API}/some/path` });
      expect(lastCall().referrerPolicy).to.equal('unsafe-url');
    });

    it('does not set referrerPolicy for other origins', async () => {
      await daFetch({ url: `${DA_ADMIN}/some/path` });
      expect(lastCall().referrerPolicy).to.be.undefined;

      await daFetch({ url: 'https://example.com/foo' });
      expect(lastCall().referrerPolicy).to.be.undefined;
    });

    it('sends the request through a given fetch without an IMS token', async () => {
      setMockIms({ token: null });
      const resp = await daFetch({ url: `${AEM_API}/some/path`, fetch: sdkFetch });
      expect(lastCall().headers.Authorization).to.equal('Bearer sdk-token');
      expect(lastCall().referrerPolicy).to.equal('unsafe-url');
      expect(resp.permissions).to.deep.equal(['read', 'write']);
    });

    it('leaves auth headers to a given fetch', async () => {
      const plainFetch = (url, opts) => window.fetch(url, opts);
      await daFetch({ url: `${HLX_ADMIN}/ping/x/y`, fetch: plainFetch });
      expect(lastCall().headers.Authorization).to.be.undefined;
      expect(lastCall().headers['x-content-source-authorization']).to.be.undefined;

      await daFetch({ url: `${AEM_API}/some/path`, fetch: plainFetch });
      expect(lastCall().headers.Authorization).to.be.undefined;
      expect(lastCall().headers['x-content-source-authorization']).to.be.undefined;
    });

    describe('pacing', () => {
      const starts = [];
      const siteUrl = () => {
        const { org: o, site: s } = makeOrgSite();
        return `${AEM_API}/${o}/sites/${s}/source/index.html`;
      };

      beforeEach(() => {
        restoreFetch();
        starts.length = 0;
        installFetch();
        const recorded = window.fetch;
        window.fetch = (url, opts) => {
          starts.push(Date.now());
          return recorded(url, opts);
        };
      });

      it('paces the requests to a Helix 6 site on the API', async () => {
        const url = siteUrl();
        await daFetch({ url });
        await daFetch({ url });
        expect(starts[1] - starts[0]).to.be.at.least(190);
      });

      it('paces the requests sent through a given fetch', async () => {
        setMockIms({ token: null });
        const url = siteUrl();
        await daFetch({ url, fetch: sdkFetch });
        await daFetch({ url, fetch: sdkFetch });
        expect(starts[1] - starts[0]).to.be.at.least(190);
        expect(authHeaders()).to.deep.equal(['Bearer sdk-token', 'Bearer sdk-token']);
      });

      it('sends at once with pace: false', async () => {
        const url = siteUrl();
        await daFetch({ url, pace: false });
        await daFetch({ url, pace: false });
        expect(starts[1] - starts[0]).to.be.below(100);
      });

      it('answers a 429 without sending once the site stays paused past maxWaitMs', async () => {
        const url = siteUrl();
        restoreFetch();
        installFetch({ status: 429, headers: { 'retry-after': '60' } });
        await daFetch({ url, maxWaitMs: 1000 });
        const resp = await daFetch({ url, maxWaitMs: 1000 });
        expect(resp.status).to.equal(429);
        expect(calls.length).to.equal(1);
      });
    });
  });

  describe('isHlx6', () => {
    it('returns false when site is missing', async () => {
      const result = await isHlx6('myorg', null);
      expect(result).to.equal(false);
    });

    it('returns true when ping responds with x-api-upgrade-available', async () => {
      restoreFetch();
      installFetch({ pingHlx6: true });
      const o = uniq('org');
      const s = uniq('site');
      const result = await isHlx6(o, s);
      expect(result).to.equal(true);
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
      expect(stored[`/${o}/${s}`]).to.equal(true);
    });

    it('uses localStorage cache without fetching', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await isHlx6(o, s);
      expect(result).to.equal(true);
      // No ping call made (in-memory call may or may not occur but no /ping/ url)
      const pingCalls = calls.filter((c) => c.url.includes(`${HLX_ADMIN}/ping/`));
      expect(pingCalls).to.have.lengthOf(0);
    });

    it('returns false for the reserved .da folder without pinging', async () => {
      const result = await isHlx6(uniq('org'), '.da').catch(() => undefined);
      expect(result).to.equal(false);
      const pingCalls = calls.filter((c) => c.url.includes(`${HLX_ADMIN}/ping/`));
      expect(pingCalls).to.have.lengthOf(0);
    });

    it('pings through a given fetch', async () => {
      setMockIms({ token: null });
      restoreFetch();
      installFetch({ pingHlx6: true });
      const result = await isHlx6(uniq('org'), uniq('site'), { fetch: sdkFetch });
      expect(result).to.equal(true);
      expect(authHeaders()).to.deep.equal(['Bearer sdk-token']);
    });
  });

  describe('source', () => {
    it('source.get hits DA on legacy', async () => {
      const { org: o, site: s } = makeOrgSite();
      // Trigger a ping fetch by querying — it returns no upgrade header → legacy
      await source.get({ org: o, site: s, path: '/index.html' });
      const last = lastCall();
      expect(last.url).to.equal(`${DA_ADMIN}/source/${o}/${s}/index.html`);
      expect(last.method).to.equal('GET');
    });

    it('source.get hits AEM_API on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.get({ org: o, site: s, path: '/index.html' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/index.html`);
    });

    it('source.get sends its opts, such as an abort signal', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      let sentSignal;
      window.fetch = async (url, opts = {}) => {
        if (url.toString().startsWith(AEM_API)) sentSignal = opts.signal;
        return new Response('');
      };
      const { signal } = new AbortController();
      await source.get({ org: o, site: s, path: '/index.html', opts: { signal } });
      expect(sentSignal === signal).to.equal(true);
    });

    it('source.get passes opts (headers, signal) through to fetch', async () => {
      const { org: o, site: s } = makeOrgSite();
      const { signal } = new AbortController();
      await source.get({
        org: o, site: s, path: '/index.html', opts: { headers: { 'Cache-Control': 'no-cache' }, signal },
      });
      expect(lastCall().url).to.equal(`${DA_ADMIN}/source/${o}/${s}/index.html`);
      expect(lastCall().headers['Cache-Control']).to.equal('no-cache');
    });

    it('source.list uses /list on legacy', async () => {
      const { org: o, site: s } = makeOrgSite();
      await source.list({ org: o, site: s, path: '/folder' });
      expect(lastCall().url).to.equal(`${DA_ADMIN}/list/${o}/${s}/folder`);
    });

    it('source.list uses source URL with trailing slash on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.list({ org: o, site: s, path: '/folder' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/folder/`);
    });

    it('source.list root path hlx6 uses /', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.list({ org: o, site: s });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/`);
    });

    it('source.list org-only hits both DA legacy /list/{org} and hlx6 org source-bus', async () => {
      const o = uniq('org');
      await source.list({ org: o });
      expect(calls.filter((c) => c.url === `${DA_ADMIN}/list/${o}`)).to.have.lengthOf(1);
      expect(calls.filter((c) => c.url === `${AEM_API}/${o}/source/`)).to.have.lengthOf(1);
    });

    it('source.list org-level merges DA-legacy and hlx6 sites, deduping by name', async () => {
      restoreFetch();
      calls.length = 0;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {} });
        if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
        if (u.endsWith('/source/')) {
          return new Response(JSON.stringify([
            { name: 'shared-site/', 'content-type': 'application/folder' },
            { name: 'hlx6-only/', 'content-type': 'application/folder' },
          ]), { status: 200 });
        }
        return new Response(JSON.stringify([
          { path: '/o/shared-site', name: 'shared-site' },
          { path: '/o/legacy-only', name: 'legacy-only' },
        ]), { status: 200 });
      };
      const o = uniq('org');
      const result = await source.list({ org: o });
      expect(result.ok).to.equal(true);
      expect(result.items.map((i) => i.name).sort()).to.deep.equal(
        ['hlx6-only', 'legacy-only', 'shared-site'],
      );
      // Duplicate name: DA-legacy entry wins over the hlx6 one.
      const shared = result.items.find((i) => i.name === 'shared-site');
      expect(shared.path).to.equal('/o/shared-site');
    });

    it('source.list org-level returns hlx6 sites even when DA-legacy 404s', async () => {
      restoreFetch();
      calls.length = 0;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method || 'GET' });
        if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
        if (u.endsWith('/source/')) {
          return new Response(JSON.stringify([
            { name: 'only-site/', 'content-type': 'application/folder' },
          ]), { status: 200 });
        }
        return new Response('', { status: 404 });
      };
      const o = uniq('org');
      const result = await source.list({ org: o });
      expect(result.ok).to.equal(true);
      expect(result.items).to.have.length(1);
      expect(result.items[0].name).to.equal('only-site');
    });

    it('source.list org-level returns DA-legacy sites even when hlx6 source-bus 404s', async () => {
      restoreFetch();
      calls.length = 0;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method || 'GET' });
        if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
        if (u.endsWith('/source/')) return new Response('', { status: 404 });
        return new Response(JSON.stringify([
          { path: '/o/legacy-site', name: 'legacy-site' },
        ]), { status: 200 });
      };
      const o = uniq('org');
      const result = await source.list({ org: o });
      expect(result.ok).to.equal(true);
      expect(result.items).to.deep.equal([{ path: '/o/legacy-site', name: 'legacy-site' }]);
    });

    it('source.list org-level returns ok:false when both DA-legacy and hlx6 fail', async () => {
      restoreFetch();
      installFetch({ status: 500, body: '' });
      const o = uniq('org');
      const result = await source.list({ org: o });
      expect(result.ok).to.equal(false);
      expect(result.items).to.deep.equal([]);
    });

    it('source.list org-level only fetches hlx6 sites on the first page (no continuationToken)', async () => {
      restoreFetch();
      calls.length = 0;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {} });
        if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
        if (u.endsWith('/source/')) {
          return new Response(JSON.stringify([
            { name: 'hlx6-site/', 'content-type': 'application/folder' },
          ]), { status: 200 });
        }
        return new Response(JSON.stringify([{ path: '/o/legacy-site', name: 'legacy-site' }]), {
          status: 200,
        });
      };
      const o = uniq('org');
      const result = await source.list({ org: o, continuationToken: 'tok-1' });
      expect(calls.some((c) => c.url === `${AEM_API}/${o}/source/`)).to.equal(false);
      expect(result.items).to.deep.equal([{ path: '/o/legacy-site', name: 'legacy-site' }]);
    });

    it('source.list forwards continuationToken as da-continuation-token header', async () => {
      const { org: o, site: s } = makeOrgSite();
      await source.list({
        org: o,
        site: s,
        path: '/folder',
        continuationToken: 'tok-1',
      });
      expect(lastCall().headers['da-continuation-token']).to.equal('tok-1');
    });

    it('source.list forwards continuationToken from path-string call form', async () => {
      const { org: o, site: s } = makeOrgSite();
      const fullPath = `/${o}/${s}/folder`;
      const requestToken = 'tok-1';
      await source.list(fullPath, { continuationToken: requestToken });
      expect(lastCall().headers['da-continuation-token']).to.equal(requestToken);
      expect(lastCall().url).to.equal(`${DA_ADMIN}/list/${o}/${s}/folder`);
    });

    it('source.list returns { ok, items, continuationToken, permissions } with legacy items normalized', async () => {
      restoreFetch();
      installFetch({
        body: JSON.stringify([
          { path: '/o/s/folder/page.html', name: 'page', ext: 'html', lastModified: 1 },
        ]),
        headers: { 'da-continuation-token': 'tok-next', 'x-da-actions': 'role=read,write' },
      });
      const { org: o, site: s } = makeOrgSite();
      const result = await source.list({ org: o, site: s, path: '/folder' });
      expect(result.ok).to.equal(true);
      expect(result.items).to.have.length(1);
      expect(result.items[0]).to.deep.equal({
        path: '/o/s/folder/page.html', name: 'page', ext: 'html', lastModified: 1,
      });
      expect(result.continuationToken).to.equal('tok-next');
      expect(result.permissions).to.deep.equal(['read', 'write']);
    });

    it('source.list returns the status of a failed site listing', async () => {
      restoreFetch();
      installFetch({ status: 404, body: '' });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.list({ org: o, site: s, path: '/folder' });
      expect(result.ok).to.equal(false);
      expect(result.status).to.equal(404);
    });

    it('source.list normalizes hlx6 items via hlx6ToDaList using the parent path', async () => {
      restoreFetch();
      installFetch({
        // Make every non-ping fetch (including the source listing) return this body.
        // The hlx6 ping response (empty body, no upgrade header) keeps isHlx6 false…
        // so to exercise the hlx6 branch we use a pre-cached site.
        body: JSON.stringify([
          { name: 'demo.json', size: 1, 'content-type': 'application/json', 'last-modified': '2026-05-03T19:05:03.000Z' },
          { name: 'sub/', 'content-type': 'application/folder' },
        ]),
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.list({ org: o, site: s, path: '/parent' });
      expect(result.ok).to.equal(true);
      expect(result.items).to.have.length(2);
      const file = result.items.find((i) => i.name === 'demo');
      expect(file.ext).to.equal('json');
      expect(file.path).to.equal(`/${o}/${s}/parent/demo.json`);
      expect(file.lastModified).to.equal(new Date('2026-05-03T19:05:03.000Z').getTime());
      const folder = result.items.find((i) => i.name === 'sub');
      expect(folder.ext).to.be.undefined;
      expect(folder.path).to.equal(`/${o}/${s}/parent/sub`);
    });

    it('source.list hlx6 filters out hidden files and folders starting with "."', async () => {
      restoreFetch();
      installFetch({
        body: JSON.stringify([
          { name: 'visible.html', 'content-type': 'text/html', 'last-modified': '2026-05-03T19:05:03.000Z' },
          { name: '.trash/', 'content-type': 'application/folder' },
          { name: '.da/', 'content-type': 'application/folder' },
          { name: '.hidden-file.json', 'content-type': 'application/json' },
          { name: 'normal/', 'content-type': 'application/folder' },
        ]),
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.list({ org: o, site: s, path: '/parent' });
      expect(result.ok).to.equal(true);
      expect(result.items).to.have.length(2);
      expect(result.items.map((i) => i.name)).to.deep.equal(['visible', 'normal']);
    });

    it('source.list hlx6 filters out items with empty or missing name', async () => {
      restoreFetch();
      installFetch({
        body: JSON.stringify([
          { name: 'visible.html', 'content-type': 'text/html' },
          { name: '', 'content-type': 'text/html' },
          { name: '', 'content-type': 'application/folder' },
          { name: null, 'content-type': 'application/folder' },
          { 'content-type': 'application/folder' },
        ]),
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.list({ org: o, site: s, path: '/parent' });
      expect(result.ok).to.equal(true);
      expect(result.items).to.have.length(1);
      expect(result.items[0].name).to.equal('visible');
    });

    it('source.list returns { ok: false, items: [] } on non-ok response', async () => {
      restoreFetch();
      installFetch({ status: 403, body: '' });
      const { org: o, site: s } = makeOrgSite();
      const result = await source.list({ org: o, site: s, path: '/folder' });
      expect(result.ok).to.equal(false);
      expect(result.items).to.deep.equal([]);
      expect(result.continuationToken).to.equal(null);
    });

    it('source.save DA wraps data in FormData', async () => {
      const { org: o, site: s } = makeOrgSite();
      const data = new Blob(['<html></html>'], { type: 'text/html' });
      await source.save({ org: o, site: s, path: '/page.html', body: data });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(last.body).to.be.instanceof(FormData);
      const stored = last.body.get('data');
      expect(stored).to.be.instanceof(Blob);
      expect(stored.size).to.equal(data.size);
    });

    it('source.save hlx6 sets Content-Type for known text exts', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.save({ org: o, site: s, path: '/page.html', body: '<main></main>' });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(last.headers['Content-Type']).to.equal('text/html');
      expect(last.body).to.equal('<main></main>');
    });

    it('source.save hlx6 sets image Content-Type and preserves binary Blob body', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const blob = new Blob(['binary'], { type: 'image/png' });
      await source.save({ org: o, site: s, path: '/img.png', body: blob });
      const last = lastCall();
      expect(last.headers['Content-Type']).to.equal('image/png');
      // Blob passes through untouched — no UTF-8 decoding that would corrupt binary.
      expect(last.body).to.equal(blob);
    });

    it('source.save hlx6 maps .link to application/json', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.save({ org: o, site: s, path: '/foo.link', body: '{"externalUrl":"https://x"}' });
      expect(lastCall().headers['Content-Type']).to.equal('application/json');
    });

    it('source.save sends its opts, such as an abort signal, on hlx6 and DA', async () => {
      const hlx6 = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      restoreFetch();
      const sent = [];
      window.fetch = async (url, opts = {}) => {
        if (opts.method === 'POST') sent.push(opts.signal);
        return new Response('');
      };
      const { signal } = new AbortController();
      await source.save({ ...hlx6, path: '/page.html', body: '<main></main>', opts: { signal } });
      await source.save({ ...legacy, path: '/page.html', body: '<main></main>', opts: { signal } });
      expect(sent.length).to.equal(2);
      expect(sent.every((sentSignal) => sentSignal === signal)).to.equal(true);
    });

    it('source.save hlx6 omits Content-Type for unknown extensions', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const blob = new Blob(['payload']);
      await source.save({ org: o, site: s, path: '/file.xyz', body: blob });
      const last = lastCall();
      expect(last.headers['Content-Type']).to.be.undefined;
      expect(last.body).to.equal(blob);
    });

    it('source.save hlx6 normalizes empty body to { source: { contentUrl } }', async () => {
      restoreFetch();
      installFetch({ body: '' });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const blob = new Blob(['binary'], { type: 'image/png' });
      const resp = await source.save({ org: o, site: s, path: '/docs/.foo/image.png', body: blob });
      expect(resp.ok).to.equal(true);
      const json = await resp.json();
      expect(json.source.contentUrl).to.equal(`${AEM_API}/${o}/sites/${s}/source/docs/.foo/image.png`);
    });

    it('source.save hlx6 keeps permissions on the response', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.save({ org: o, site: s, path: '/page.html', body: '<main></main>' });
      expect(resp.ok).to.equal(true);
      expect(resp.permissions).to.deep.equal(['read', 'write']);
    });

    it('source.save hlx6 keeps permissions parsed from response headers', async () => {
      restoreFetch();
      installFetch({ headers: { 'x-da-actions': 'role=read,write,delete' } });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.save({ org: o, site: s, path: '/page.html', body: '<main></main>' });
      expect(resp.permissions).to.deep.equal(['read', 'write', 'delete']);
    });

    it('source.save hlx6 uses the response location header for contentUrl when present', async () => {
      restoreFetch();
      installFetch({ body: '', headers: { location: '/docs/renamed.png' } });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const blob = new Blob(['binary'], { type: 'image/png' });
      const resp = await source.save({ org: o, site: s, path: '/docs/image.png', body: blob });
      expect(resp.ok).to.equal(true);
      const json = await resp.json();
      expect(json.source.contentUrl).to.equal(`${AEM_API}/docs/renamed.png`);
      expect(json.source.contentUrl).to.be.a('string');
    });

    it('source.save hlx6 resolves an absolute location header as-is', async () => {
      restoreFetch();
      const absolute = 'https://example.com/other/path/image.png';
      installFetch({ body: '', headers: { location: absolute } });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.save({ org: o, site: s, path: '/docs/image.png', body: new Blob(['x']) });
      const json = await resp.json();
      expect(json.source.contentUrl).to.equal(absolute);
    });

    it('source.save hlx6 does not normalize non-ok responses', async () => {
      restoreFetch();
      installFetch({ status: 403, body: '' });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.save({ org: o, site: s, path: '/img.png', body: new Blob(['x']) });
      expect(resp.ok).to.equal(false);
      expect(resp.status).to.equal(403);
    });

    it('source.uploadMedia legacy delegates to _saveDA as FormData with no double-fetch', async () => {
      restoreFetch();
      installFetch({
        body: JSON.stringify({ source: { contentUrl: 'https://stage-content.da.live/o/s/img.png' } }),
      });
      const { org: o, site: s } = makeOrgSite();
      const data = new Blob(['binary'], { type: 'image/png' });
      await source.uploadMedia({ org: o, site: s, path: '/img.png', body: data });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(last.body).to.be.instanceof(FormData);
      const stored = last.body.get('data');
      expect(stored).to.be.instanceof(Blob);
      expect(stored.size).to.equal(data.size);
      expect(calls.some((c) => c.url.includes('/media'))).to.equal(false);
    });

    it('source.uploadMedia hlx6 POSTs to the media route with content-type header and raw body', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.png`, meta: {} }),
      });
      const blob = new Blob(['binary'], { type: 'image/png' });
      await source.uploadMedia({ org: o, site: s, path: '/img.png', body: blob });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/media/img.png`);
      expect(last.method).to.equal('POST');
      expect(last.headers['content-type']).to.equal('image/png');
      expect(last.body).to.equal(blob);
    });

    it('source.uploadMedia hlx6 falls back to application/octet-stream for unknown extensions', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1`, meta: {} }),
      });
      await source.uploadMedia({ org: o, site: s, path: '/file.xyz', body: new Blob(['x']) });
      expect(lastCall().headers['content-type']).to.equal('application/octet-stream');
    });

    it('source.uploadMedia hlx6 sends the blob type for extensions the type map lacks', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.heic`, meta: {} }),
      });
      await source.uploadMedia({ org: o, site: s, path: '/img.heic', body: new Blob(['x'], { type: 'image/heic' }) });
      expect(lastCall().headers['content-type']).to.equal('image/heic');
    });

    it('source.uploadMedia hlx6 sets image/avif content-type for .avif paths', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.avif`, meta: {} }),
      });
      const blob = new Blob(['binary'], { type: 'application/octet-stream' });

      await source.uploadMedia({ org: o, site: s, path: '/img.avif', body: blob });

      expect(lastCall().headers['content-type']).to.equal('image/avif');
    });

    it('source.uploadMedia hlx6 sets image/webp content-type for .webp paths', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.webp`, meta: {} }),
      });
      const blob = new Blob(['binary']);

      await source.uploadMedia({ org: o, site: s, path: '/img.webp', body: blob });

      expect(lastCall().headers['content-type']).to.equal('image/webp');
    });

    it('source.uploadMedia hlx6 cleans the file name the media route rejects', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.png`, meta: {} }),
      });

      await source.uploadMedia({ org: o, site: s, path: '/docs/.page/Screenshot 2026-12-18 at 13.50.02.png', body: new Blob(['x']) });

      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/media/docs/.page/screenshot-2026-12-18-at-13-50-02.png`);
      expect(lastCall().headers['content-type']).to.equal('image/png');
    });

    it('source.uploadMedia hlx6 sends no double dot in the file name', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.png`, meta: {} }),
      });

      await source.uploadMedia({ org: o, site: s, path: '/docs/.page/a. .png', body: new Blob(['x']) });

      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/media/docs/.page/a.png`);
    });

    it('source.uploadMedia hlx6 names a file without latin letters image', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.png`, meta: {} }),
      });

      await source.uploadMedia({ org: o, site: s, path: '/docs/.page/файл.png', body: new Blob(['x']) });

      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/media/docs/.page/image.png`);
    });

    it('source.uploadMedia legacy keeps the file name', async () => {
      restoreFetch();
      installFetch({ body: JSON.stringify({ source: { contentUrl: 'https://content.da.live/o/s/x.png' } }) });
      const { org: o, site: s } = makeOrgSite();

      await source.uploadMedia({ org: o, site: s, path: '/docs/.page/My Shot.png', body: new Blob(['x']) });

      expect(lastCall().url).to.equal(`${DA_ADMIN}/source/${o}/${s}/docs/.page/My Shot.png`);
    });

    it('source.uploadMedia hlx6 normalizes contentUrl by stripping the site aem.page prefix', async () => {
      restoreFetch();
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      installFetch({
        body: JSON.stringify({
          uri: `https://main--${s}--${o}.aem.page/media_123.png`,
          meta: { type: 'image/png', width: 640, height: 480 },
        }),
      });
      const resp = await source.uploadMedia({ org: o, site: s, path: '/img.png', body: new Blob(['x']) });
      const json = await resp.json();
      expect(json.source.contentUrl).to.equal('./media_123.png');
      expect(json.meta).to.deep.equal({ type: 'image/png', width: 640, height: 480 });
    });

    it('source.uploadMedia hlx6 leaves contentUrl unchanged when uri does not match the site prefix', async () => {
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: 'https://cdn.example.com/media_999.png', meta: {} }),
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.uploadMedia({ org: o, site: s, path: '/img.png', body: new Blob(['x']) });
      const json = await resp.json();
      expect(json.source.contentUrl).to.equal('https://cdn.example.com/media_999.png');
    });

    it('source.uploadMedia hlx6 returns the raw response on non-ok status without parsing the body', async () => {
      restoreFetch();
      installFetch({ status: 404, body: '' });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await source.uploadMedia({ org: o, site: s, path: '/img.png', body: new Blob(['x']) });
      expect(resp.ok).to.equal(false);
      expect(resp.status).to.equal(404);
    });

    it('source.uploadMedia accepts a path string with extras', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ uri: `https://main--${s}--${o}.aem.page/media_1.png`, meta: {} }),
      });
      const blob = new Blob(['x'], { type: 'image/png' });
      await source.uploadMedia(`/${o}/${s}/img.png`, { body: blob });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/media/img.png`);
    });

    it('source.getMetadata sends HEAD and returns { ok, status, headers }', async () => {
      restoreFetch();
      installFetch({ status: 200, headers: { 'last-modified': 'Mon, 01 Jan 2025 00:00:00 GMT' } });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.getMetadata({ org: o, site: s, path: '/x.html' });
      expect(lastCall().method).to.equal('HEAD');
      expect(result.ok).to.equal(true);
      expect(result.status).to.equal(200);
      expect(result.headers.get('last-modified')).to.equal('Mon, 01 Jan 2025 00:00:00 GMT');
    });

    it('source.getMetadata returns ok:false on 404', async () => {
      restoreFetch();
      installFetch({ status: 404 });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await source.getMetadata({ org: o, site: s, path: '/missing' });
      expect(result.ok).to.equal(false);
      expect(result.status).to.equal(404);
    });

    it('source.delete sends DELETE and returns Response with status 204', async () => {
      restoreFetch();
      // 204 is a null-body status; Response constructor rejects a non-null body.
      installFetch({ status: 204, body: null });
      const { org: o, site: s } = makeOrgSite();
      const result = await source.delete({ org: o, site: s, path: '/x.html' });
      expect(lastCall().method).to.equal('DELETE');
      expect(lastCall().body).to.be.undefined;
      expect(result.ok).to.equal(true);
      expect(result.status).to.equal(204);
    });

    ['delete', 'deleteFolder', 'copy', 'move', 'copyFolder'].forEach((method) => {
      it(`source.${method} forwards a continuation token and preserves the raw Response`, async () => {
        restoreFetch();
        installFetch({ status: 206, body: JSON.stringify({ continuationToken: 'next-page' }) });
        const { org: o, site: s } = makeOrgSite();
        const destination = `/${o}/${s}/.trash/folder`;
        const result = await source[method](`/${o}/${s}/folder`, {
          destination,
          continuationToken: 'current-page',
        });
        const last = lastCall();
        const deleting = method.startsWith('delete');
        const route = { delete: 'source', deleteFolder: 'source', copyFolder: 'copy' }[method] || method;
        const suffix = method === 'deleteFolder' ? '/' : '';
        expect(last.url).to.equal(`${DA_ADMIN}/${route}/${o}/${s}/folder${suffix}`);
        expect(last.method).to.equal(deleting ? 'DELETE' : 'POST');
        expect(last.body).to.be.instanceof(FormData);
        expect(last.body.get('continuation-token')).to.equal('current-page');
        if (!deleting) expect(last.body.get('destination')).to.equal(destination);
        expect(result).to.be.instanceof(Response);
        expect(result.status).to.equal(206);
        expect(result.bodyUsed).to.be.false;
        expect(await result.json()).to.deep.equal({ continuationToken: 'next-page' });
      });
    });

    it('source.copy hlx6 PUTs with source/collision query params', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const destination = `/${o}/${s}/dest.html`;
      await source.copy({ org: o, site: s, path: '/src.html', destination, collision: 'overwrite' });
      const last = lastCall();
      expect(last.method).to.equal('PUT');
      const u = new URL(last.url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/dest.html`);
      expect(u.searchParams.get('source')).to.equal('/src.html');
      expect(u.searchParams.get('collision')).to.equal('overwrite');
      expect(u.searchParams.get('move')).to.be.null;
    });

    it('source.copy legacy POSTs to /copy/{org}/{site}{path} with destination form field', async () => {
      const { org: o, site: s } = makeOrgSite();
      const destination = `/${o}/${s}/dest.html`;
      await source.copy({ org: o, site: s, path: '/src.html', destination });
      const last = lastCall();
      expect(last.url).to.equal(`${DA_ADMIN}/copy/${o}/${s}/src.html`);
      expect(last.method).to.equal('POST');
      expect(last.body).to.be.instanceof(FormData);
      expect(last.body.get('destination')).to.equal(destination);
    });

    it('source.move hlx6 emulates move via copy then delete of the original', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const destination = `/${o}/${s}/dest.html`;
      await source.move({
        org: o, site: s, path: '/src.html', destination, collision: 'overwrite',
      });
      const [copyCall, deleteCall] = calls;
      // copy: PUT the destination source path with the original as ?source, no ?move
      expect(copyCall.method).to.equal('PUT');
      const copyUrl = new URL(copyCall.url);
      expect(copyUrl.pathname).to.equal(`/${o}/sites/${s}/source/dest.html`);
      expect(copyUrl.searchParams.get('source')).to.equal('/src.html');
      expect(copyUrl.searchParams.get('collision')).to.equal('overwrite');
      expect(copyUrl.searchParams.get('move')).to.be.null;
      // delete: remove the original source path
      expect(deleteCall.method).to.equal('DELETE');
      expect(new URL(deleteCall.url).pathname).to.equal(`/${o}/sites/${s}/source/src.html`);
    });

    it('source.move hlx6 leaves the original in place when the copy fails', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ status: 500 });
      const resp = await source.move({
        org: o, site: s, path: '/src.html', destination: `/${o}/${s}/dest.html`,
      });
      expect(resp.ok).to.be.false;
      expect(calls.some((c) => c.method === 'DELETE')).to.be.false;
    });

    it('source.move legacy POSTs to /move/{org}/{site}{path} with destination form field', async () => {
      const { org: o, site: s } = makeOrgSite();
      await source.move({ org: o, site: s, path: '/src.html', destination: '/dest.html' });
      const last = lastCall();
      expect(last.url).to.equal(`${DA_ADMIN}/move/${o}/${s}/src.html`);
      expect(last.method).to.equal('POST');
      expect(last.body.get('destination')).to.equal('/dest.html');
    });

    it('source.copy cross-backend (DA source -> hlx6 dest) streams asset bytes to the source bus', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      const resp = await source.copy({
        org: so, site: ss, path: '/asset.pdf', destination: `/${dorg}/${dsite}/asset.pdf`,
      });
      // read the bytes from the legacy DA source
      expect(calls.some((c) => c.method === 'GET'
        && c.url === `${DA_ADMIN}/source/${so}/${ss}/asset.pdf`)).to.be.true;
      // write them to the hlx6 destination's source bus (not the media store)
      expect(calls.some((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/asset.pdf`)).to.be.true;
      expect(calls.some((c) => c.url.includes('/media/'))).to.be.false;
      expect(resp.ok).to.be.true;
    });

    it('source.copy cross-backend (hlx6 source -> DA dest) streams doc bytes via save', async () => {
      const { org: so, site: ss } = makeOrgSite({ hlx6: true });
      const { org: dorg, site: dsite } = makeOrgSite();
      const resp = await source.copy({
        org: so, site: ss, path: '/page.html', destination: `/${dorg}/${dsite}/page.html`,
      });
      // read the bytes from the hlx6 source bus
      expect(calls.some((c) => c.method === 'GET'
        && c.url === `${AEM_API}/${so}/sites/${ss}/source/page.html`)).to.be.true;
      // write the doc to the legacy DA source as multipart form data
      const saveCall = calls.find((c) => c.method === 'POST'
        && c.url === `${DA_ADMIN}/source/${dorg}/${dsite}/page.html`);
      expect(saveCall).to.exist;
      expect(saveCall.body).to.be.instanceof(FormData);
      expect(resp.ok).to.be.true;
    });

    it('source.copy cross-site hlx6 -> hlx6 streams asset bytes to the destination source bus', async () => {
      const { org: so, site: ss } = makeOrgSite({ hlx6: true });
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      const resp = await source.copy({
        org: so, site: ss, path: '/asset.pdf', destination: `/${dorg}/${dsite}/drafts/asset.pdf`,
      });
      // read from the source site's source bus
      expect(calls.some((c) => c.method === 'GET'
        && c.url === `${AEM_API}/${so}/sites/${ss}/source/asset.pdf`)).to.be.true;
      // write to the destination site's source bus (not the source site, not /media)
      expect(calls.some((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/drafts/asset.pdf`)).to.be.true;
      expect(calls.some((c) => c.url.includes('/media/'))).to.be.false;
      expect(resp.ok).to.be.true;
    });

    it('source.copy cross-site hlx6 -> hlx6 streams doc bytes via save', async () => {
      const { org: so, site: ss } = makeOrgSite({ hlx6: true });
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      const resp = await source.copy({
        org: so, site: ss, path: '/test-cards.html', destination: `/${dorg}/${dsite}/drafts/test-cards.html`,
      });
      expect(calls.some((c) => c.method === 'GET'
        && c.url === `${AEM_API}/${so}/sites/${ss}/source/test-cards.html`)).to.be.true;
      // write the doc to the destination site's source bus
      expect(calls.some((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/drafts/test-cards.html`)).to.be.true;
      expect(resp.ok).to.be.true;
    });

    it('source.copy cross-site rewrites relative media_ refs to source-absolute URLs (DA source)', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: '<main><img src="./media_abc.png"><img src="https://cdn.example.com/media_zzz.png"><a href="./other">x</a></main>',
      });
      await source.copy({
        org: so, site: ss, path: '/folder/page.html', destination: `/${dorg}/${dsite}/folder/page.html`,
      });
      const saveCall = calls.find((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/folder/page.html`);
      expect(saveCall).to.exist;
      // relative media_ ref absolutized against the DA source content origin
      expect(saveCall.body).to.include(`src="${DA_CONTENT}/${so}/${ss}/folder/media_abc.png"`);
      // already-absolute media and ordinary relative links are left untouched
      expect(saveCall.body).to.include('src="https://cdn.example.com/media_zzz.png"');
      expect(saveCall.body).to.include('href="./other"');
    });

    it('source.copy cross-site absolutizes a srcset media_ ref (bare url with query)', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: '<main><source srcset="./media_abc.png?width=750&format=webply" media="(min-width: 600px)"></main>',
      });
      await source.copy({
        org: so, site: ss, path: '/folder/page.html', destination: `/${dorg}/${dsite}/folder/page.html`,
      });
      const saveCall = calls.find((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/folder/page.html`);
      expect(saveCall.body).to.include(`srcset="${DA_CONTENT}/${so}/${ss}/folder/media_abc.png?width=750&format=webply"`);
      // sizing attributes on the source element are untouched
      expect(saveCall.body).to.include('media="(min-width: 600px)"');
    });

    it('source.copy cross-site rewrites relative media_ refs to source-absolute URLs (hlx6 source)', async () => {
      const { org: so, site: ss } = makeOrgSite({ hlx6: true });
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ body: '<main><img src="./media_abc.png"></main>' });
      await source.copy({
        org: so, site: ss, path: '/folder/page.html', destination: `/${dorg}/${dsite}/folder/page.html`,
      });
      const saveCall = calls.find((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/folder/page.html`);
      expect(saveCall.body).to.include(`src="https://main--${ss}--${so}.aem.page/folder/media_abc.png"`);
    });

    it('source.copy cross-backend returns the source response and writes nothing when the read fails', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ status: 404 });
      const resp = await source.copy({
        org: so, site: ss, path: '/missing.pdf', destination: `/${dorg}/${dsite}/missing.pdf`,
      });
      expect(resp.ok).to.be.false;
      expect(resp.status).to.equal(404);
      // read failed, so nothing was written to the destination
      expect(calls.some((c) => c.method === 'POST')).to.be.false;
    });

    it('source.move cross-backend (DA source -> hlx6 dest) copies then deletes the original', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      await source.move({
        org: so, site: ss, path: '/asset.pdf', destination: `/${dorg}/${dsite}/asset.pdf`,
      });
      // wrote to the hlx6 destination's source bus
      expect(calls.some((c) => c.method === 'POST'
        && c.url === `${AEM_API}/${dorg}/sites/${dsite}/source/asset.pdf`)).to.be.true;
      // deleted the original from the legacy DA source
      const del = calls.find((c) => c.method === 'DELETE');
      expect(del.url).to.equal(`${DA_ADMIN}/source/${so}/${ss}/asset.pdf`);
    });

    it('source.move cross-backend leaves the original in place when the copy fails', async () => {
      const { org: so, site: ss } = makeOrgSite();
      const { org: dorg, site: dsite } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ status: 404 });
      const resp = await source.move({
        org: so, site: ss, path: '/asset.pdf', destination: `/${dorg}/${dsite}/asset.pdf`,
      });
      expect(resp.ok).to.be.false;
      expect(calls.some((c) => c.method === 'DELETE')).to.be.false;
    });

    it('source.get accepts a full /org/site/path string', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.get(`/${o}/${s}/index.html`);
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/index.html`);
    });

    it('source.save accepts a path string with extras', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.save(`/${o}/${s}/page.html`, { body: '<main></main>' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/source/page.html`);
      expect(last.body).to.equal('<main></main>');
    });

    it('source.copy accepts a path string with extras', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.copy(`/${o}/${s}/src.html`, {
        destination: `/${o}/${s}/dest.html`,
        collision: 'overwrite',
      });
      const u = new URL(lastCall().url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/dest.html`);
      expect(u.searchParams.get('source')).to.equal('/src.html');
      expect(u.searchParams.get('collision')).to.equal('overwrite');
    });

    it('source.get logs an error when org is missing', async () => {
      const origErr = console.error;
      let errored = false;
      console.error = () => { errored = true; };
      try {
        await source.get('');
      } finally {
        console.error = origErr;
      }
      expect(errored).to.equal(true);
    });

    it('source.createFolder POSTs with trailing slash', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.createFolder({ org: o, site: s, path: '/folder' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/source/folder/`);
      expect(last.method).to.equal('POST');
    });

    it('source.deleteFolder DELETEs with trailing slash', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.deleteFolder({ org: o, site: s, path: '/folder' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/source/folder/`);
      expect(last.method).to.equal('DELETE');
    });

    it('source.deleteFolder on a site root DELETEs without a double slash', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.deleteFolder(`/${o}/${s}`);
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/source/`);
      expect(last.method).to.equal('DELETE');
    });

    it('source.copyFolder hlx6 PUTs with trailing-slash source/destination and collision query', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.copyFolder({
        org: o, site: s, path: '/src', destination: '/dest', collision: 'overwrite',
      });
      const last = lastCall();
      expect(last.method).to.equal('PUT');
      const u = new URL(last.url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/dest/`);
      expect(u.searchParams.get('source')).to.equal('/src/');
      expect(u.searchParams.get('collision')).to.equal('overwrite');
    });

    it('source.copyFolder legacy POSTs to /copy/{org}/{site}{path} with destination form field (no trailing slash)', async () => {
      const { org: o, site: s } = makeOrgSite();
      await source.copyFolder({ org: o, site: s, path: '/src', destination: '/dest' });
      const last = lastCall();
      expect(last.url).to.equal(`${DA_ADMIN}/copy/${o}/${s}/src`);
      expect(last.method).to.equal('POST');
      expect(last.body).to.be.instanceof(FormData);
      expect(last.body.get('destination')).to.equal('/dest');
    });

    it('source.copyFolder normalizes paths that already have a trailing slash', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.copyFolder({ org: o, site: s, path: '/src/', destination: '/dest/' });
      const u = new URL(lastCall().url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/dest/`);
      expect(u.searchParams.get('source')).to.equal('/src/');
    });

    it('source.copyFolder accepts a path string with extras', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.copyFolder(`/${o}/${s}/src`, { destination: '/dest' });
      const u = new URL(lastCall().url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/dest/`);
      expect(u.searchParams.get('source')).to.equal('/src/');
    });

    it('source.get pings and reads through a given fetch without an IMS token', async () => {
      setMockIms({ token: null });
      restoreFetch();
      installFetch({ pingHlx6: true });
      const { org: o, site: s } = makeOrgSite();
      const resp = await source.get({ org: o, site: s, path: '/index.html', fetch: sdkFetch });
      expect(resp.ok).to.equal(true);
      expect(calls.map((c) => c.url)).to.deep.equal([
        `${HLX_ADMIN}/ping/${o}/${s}`,
        `${AEM_API}/${o}/sites/${s}/source/index.html`,
      ]);
      expect(authHeaders()).to.deep.equal(['Bearer sdk-token', 'Bearer sdk-token']);
    });

    it('source.list sends site and org-level listings through a given fetch', async () => {
      const { org: o, site: s } = makeOrgSite();
      const hlx6 = makeOrgSite({ hlx6: true });
      await source.list({ org: o, site: s, path: '/folder', fetch: sdkFetch });
      await source.list({ org: o, fetch: sdkFetch });
      await source.list({ ...hlx6, path: '/folder', fetch: sdkFetch });
      expect(calls.map((c) => c.url).sort()).to.deep.equal([
        `${AEM_API}/${o}/source/`,
        `${AEM_API}/${hlx6.org}/sites/${hlx6.site}/source/folder/`,
        `${DA_ADMIN}/list/${o}`,
        `${DA_ADMIN}/list/${o}/${s}/folder`,
        `${HLX_ADMIN}/ping/${o}/${s}`,
      ].sort());
      expect(authHeaders()).to.deep.equal(Array(5).fill('Bearer sdk-token'));
    });

    it('source.save sends hlx6 and legacy saves through a given fetch', async () => {
      const hlx6 = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      await source.save(`/${hlx6.org}/${hlx6.site}/page.html`, { body: '<main></main>', fetch: sdkFetch });
      await source.save(`/${legacy.org}/${legacy.site}/page.html`, { body: '<main></main>', fetch: sdkFetch });
      expect(calls.map((c) => c.url)).to.deep.equal([
        `${AEM_API}/${hlx6.org}/sites/${hlx6.site}/source/page.html`,
        `${HLX_ADMIN}/ping/${legacy.org}/${legacy.site}`,
        `${DA_ADMIN}/source/${legacy.org}/${legacy.site}/page.html`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(3).fill('Bearer sdk-token'));
    });

    it('source.uploadMedia sends hlx6 and legacy uploads through a given fetch', async () => {
      const hlx6 = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      restoreFetch();
      installFetch({ body: JSON.stringify({ uri: 'https://example.com/media_1.png', meta: {} }) });
      const blob = new Blob(['binary'], { type: 'image/png' });
      await source.uploadMedia(`/${hlx6.org}/${hlx6.site}/img.png`, { body: blob, fetch: sdkFetch });
      await source.uploadMedia(`/${legacy.org}/${legacy.site}/img.png`, { body: blob, fetch: sdkFetch });
      expect(calls.map((c) => c.url)).to.deep.equal([
        `${AEM_API}/${hlx6.org}/sites/${hlx6.site}/media/img.png`,
        `${HLX_ADMIN}/ping/${legacy.org}/${legacy.site}`,
        `${DA_ADMIN}/source/${legacy.org}/${legacy.site}/img.png`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(3).fill('Bearer sdk-token'));
    });

    it('source.getMetadata and source.delete go through a given fetch', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.getMetadata(`/${o}/${s}/x.html`, { fetch: sdkFetch });
      await source.delete(`/${o}/${s}/x.html`, { fetch: sdkFetch });
      expect(calls.map((c) => c.method)).to.deep.equal(['HEAD', 'DELETE']);
      expect(authHeaders()).to.deep.equal(['Bearer sdk-token', 'Bearer sdk-token']);
    });

    it('source.copy sends same-site and cross-site copies through a given fetch', async () => {
      const src = makeOrgSite({ hlx6: true });
      const dest = makeOrgSite({ hlx6: true });
      await source.copy(`/${src.org}/${src.site}/a.html`, {
        destination: `/${src.org}/${src.site}/b.html`, fetch: sdkFetch,
      });
      await source.copy(`/${src.org}/${src.site}/a.html`, {
        destination: `/${dest.org}/${dest.site}/a.html`, fetch: sdkFetch,
      });
      const legacy = makeOrgSite();
      await source.copy(`/${legacy.org}/${legacy.site}/a.html`, {
        destination: `/${legacy.org}/${legacy.site}/b.html`, fetch: sdkFetch,
      });
      expect(calls.map((c) => `${c.method} ${new URL(c.url).origin}`)).to.deep.equal([
        `PUT ${AEM_API}`,
        `GET ${AEM_API}`,
        `POST ${AEM_API}`,
        `GET ${HLX_ADMIN}`,
        `POST ${DA_ADMIN}`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(5).fill('Bearer sdk-token'));
    });

    it('source.move sends hlx6 and legacy moves through a given fetch', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      await source.move(`/${o}/${s}/a.html`, { destination: `/${o}/${s}/b.html`, fetch: sdkFetch });
      await source.move(`/${legacy.org}/${legacy.site}/a.html`, {
        destination: `/${legacy.org}/${legacy.site}/b.html`, fetch: sdkFetch,
      });
      expect(calls.map((c) => `${c.method} ${new URL(c.url).origin}`)).to.deep.equal([
        `PUT ${AEM_API}`,
        `DELETE ${AEM_API}`,
        `GET ${HLX_ADMIN}`,
        `POST ${DA_ADMIN}`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(4).fill('Bearer sdk-token'));
    });

    it('source folder methods go through a given fetch', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await source.createFolder(`/${o}/${s}/folder`, { fetch: sdkFetch });
      await source.deleteFolder(`/${o}/${s}/folder`, { fetch: sdkFetch });
      await source.copyFolder(`/${o}/${s}/folder`, { destination: '/copy', fetch: sdkFetch });
      const legacy = makeOrgSite();
      await source.copyFolder(`/${legacy.org}/${legacy.site}/folder`, { destination: '/copy', fetch: sdkFetch });
      expect(calls.map((c) => `${c.method} ${new URL(c.url).origin}`)).to.deep.equal([
        `POST ${AEM_API}`,
        `DELETE ${AEM_API}`,
        `PUT ${AEM_API}`,
        `GET ${HLX_ADMIN}`,
        `POST ${DA_ADMIN}`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(5).fill('Bearer sdk-token'));
    });
  });

  describe('versions', () => {
    function installListingFetch({
      snapshots = [], audit = { entries: [], truncated: false },
      snapshotStatus = 200, auditStatus = 200,
    } = {}) {
      window.fetch = async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', headers: opts.headers });
        const isAudit = url.endsWith('/.history');
        if (!isAudit && !url.endsWith('/.versions')) throw new Error(`Unexpected request: ${url}`);
        return new Response(JSON.stringify(isAudit ? audit : snapshots), {
          status: isAudit ? auditStatus : snapshotStatus,
          headers: { 'content-type': 'application/json', 'x-da-actions': 'role=read' },
        });
      };
    }

    it('versions.list legacy hits /versionlist', async () => {
      const entries = [{ timestamp: 1000, users: [{ email: 'author@example.com' }] }];
      restoreFetch();
      installFetch({ body: JSON.stringify(entries) });
      const { org: o, site: s } = makeOrgSite();
      const resp = await versions.list({ org: o, site: s, path: '/x.html' });
      expect(lastCall().url).to.equal(`${DA_ADMIN}/versionlist/${o}/${s}/x.html`);
      expect(await resp.json()).to.deep.equal(entries);
    });

    it('versions.list hlx6 normalizes email strings and merges history without duplicate versions', async () => {
      const oldVersion = {
        version: 'old', 'version-date': '2026-01-01T00:00:00.000Z', 'version-by': 'old@example.com',
      };
      const version = {
        version: 'local',
        'version-date': '2026-01-03T00:00:00.000Z',
        'version-by': 'author@example.com',
        'version-comment': 'Checkpoint',
      };
      const edit = {
        id: 'edit',
        timestamp: Date.parse('2026-01-02T00:00:00.000Z'),
        firstTimestamp: 1000,
        operation: 'edit',
        users: ['one@example.com', 'two@example.com'],
        path: '/x.html',
      };
      const activity = {
        id: 'snapshot',
        timestamp: Date.parse('2026-01-03T00:00:00.000Z'),
        operation: 'version',
        users: ['author@example.com'],
        path: '/x.html',
        label: 'Checkpoint',
        snapshot: 'local',
      };
      installListingFetch({
        snapshots: [oldVersion, version], audit: { entries: [activity, edit], truncated: true },
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await versions.list({ org: o, site: s, path: '/x.html' });
      const url = `${AEM_API}/${o}/sites/${s}/source/x.html`;
      expect(calls.map((call) => call.url)).to.deep.equal([`${url}/.versions`, `${url}/.history`]);
      expect(await resp.json()).to.deep.equal([
        { ...version, ...activity, users: [{ email: 'author@example.com' }] },
        { ...edit, users: [{ email: 'one@example.com' }, { email: 'two@example.com' }] },
        oldVersion,
      ]);
      expect(resp.truncated).to.equal(true);
      expect(resp.permissions).to.deep.equal(['read']);
      expect(resp.headers.get('x-da-actions')).to.equal('role=read');
      expect(calls.every((call) => call.headers.Authorization === 'Bearer test-token')).to.equal(true);
    });

    it('versions.list supports older activity entries without users', async () => {
      const version = {
        version: 'local',
        'version-date': '2026-01-02T00:00:00.000Z',
        'version-by': 'author@example.com',
      };
      const edit = {
        id: 'edit',
        timestamp: Date.parse('2026-01-03T00:00:00.000Z'),
        operation: 'edit',
        path: '/x.html',
      };
      const activity = {
        id: 'snapshot',
        timestamp: Date.parse('2026-01-02T00:00:00.000Z'),
        operation: 'version',
        path: '/x.html',
        label: 'Checkpoint',
        snapshot: 'local',
      };
      installListingFetch({
        snapshots: [version], audit: { entries: [edit, activity], truncated: false },
      });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await versions.list({ org: o, site: s, path: '/x.html' });
      expect(resp.ok).to.equal(true);
      expect(await resp.json()).to.deep.equal([
        { ...edit, users: [] },
        { ...version, ...activity, users: [] },
      ]);
    });

    it('versions.list accepts a path string and returns an empty audit history', async () => {
      installListingFetch();
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await versions.list(`/${o}/${s}/x.html`);
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/x.html/.history`);
      expect(await resp.json()).to.deep.equal([]);
      expect(resp.truncated).to.equal(false);
    });

    it('versions.list retains snapshots when no audit entries exist', async () => {
      const entry = { version: 'local', 'version-date': '2026-01-01T00:00:00.000Z' };
      installListingFetch({ snapshots: [entry] });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await versions.list({ org: o, site: s, path: '/x.html' });
      expect(await resp.json()).to.deep.equal([entry]);
    });

    it('versions.list keeps unlisted snapshot references as activity entries', async () => {
      const version = { version: 'local', 'version-date': '2026-01-01T00:00:00.000Z' };
      const entries = [
        {
          id: 'missing',
          timestamp: Date.parse('2026-01-02T00:00:00.000Z'),
          operation: 'trash',
          users: [],
          path: '/.trash/x.html',
          sourcePath: '/x.html',
          snapshot: 'missing',
        },
      ];
      installListingFetch({ snapshots: [version], audit: { entries, truncated: false } });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const resp = await versions.list({ org: o, site: s, path: '/x.html' });
      expect(await resp.json()).to.deep.equal([...entries, version]);
    });

    [
      { snapshotStatus: 200, auditStatus: 503 },
      { snapshotStatus: 403, auditStatus: 200 },
    ].forEach(({ snapshotStatus, auditStatus }) => {
      it(`versions.list surfaces snapshot ${snapshotStatus} / audit ${auditStatus} failures`, async () => {
        const error = { error: 'History unavailable' };
        installListingFetch({
          snapshots: snapshotStatus === 200 ? [] : error,
          audit: auditStatus === 200 ? { entries: [], truncated: false } : error,
          snapshotStatus,
          auditStatus,
        });
        const { org: o, site: s } = makeOrgSite({ hlx6: true });
        const resp = await versions.list({ org: o, site: s, path: '/x.html' });
        expect(resp.ok).to.equal(false);
        expect(resp.status).to.equal(Math.max(snapshotStatus, auditStatus));
        expect(await resp.json()).to.deep.equal(error);
      });
    });

    it('versions.get accepts a path string with versionId in extras', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await versions.get(`/${o}/${s}/x.html`, { versionId: 'abc' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/x.html/.versions/abc`);
    });

    it('versions.get hlx6 hits source/.versions/{id}', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await versions.get({ org: o, site: s, path: '/x.html', versionId: 'abc' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/source/x.html/.versions/abc`);
    });

    it('versions.get legacy hits /versionsource/{org}/{versionId}', async () => {
      const { org: o, site: s } = makeOrgSite();
      await versions.get({ org: o, site: s, path: '/x.html', versionId: 'guid1/guid2.html' });
      expect(lastCall().url).to.equal(`${DA_ADMIN}/versionsource/${o}/${s}/guid1/guid2.html`);
    });

    it('versions.create hlx6 POSTs operation/comment as query params with no body', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await versions.create({ org: o, site: s, path: '/x.html', operation: 'preview', comment: 'note' });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      const u = new URL(last.url);
      expect(u.pathname).to.equal(`/${o}/sites/${s}/source/x.html/.versions`);
      expect(u.searchParams.get('operation')).to.equal('preview');
      expect(u.searchParams.get('comment')).to.equal('note');
      expect(last.body).to.be.undefined;
    });

    it('versions.create legacy POSTs comment as { label } JSON body', async () => {
      const { org: o, site: s } = makeOrgSite();
      await versions.create({ org: o, site: s, path: '/x.html', comment: 'My Label' });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(last.body).to.equal('{"label":"My Label"}');
    });

    it('versions.create with no comment sends no body', async () => {
      const { org: o, site: s } = makeOrgSite();
      await versions.create({ org: o, site: s, path: '/x.html' });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(last.body).to.be.undefined;
    });

    it('versions.list sends hlx6 and legacy listings through a given fetch', async () => {
      const hlx6 = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      await versions.list(`/${legacy.org}/${legacy.site}/x.html`, { fetch: sdkFetch });
      installListingFetch();
      await versions.list(`/${hlx6.org}/${hlx6.site}/x.html`, { fetch: sdkFetch });
      expect(calls.map((c) => new URL(c.url).pathname)).to.deep.equal([
        `/ping/${legacy.org}/${legacy.site}`,
        `/versionlist/${legacy.org}/${legacy.site}/x.html`,
        `/${hlx6.org}/sites/${hlx6.site}/source/x.html/.versions`,
        `/${hlx6.org}/sites/${hlx6.site}/source/x.html/.history`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(4).fill('Bearer sdk-token'));
    });

    it('versions.get and versions.create go through a given fetch', async () => {
      const hlx6 = makeOrgSite({ hlx6: true });
      const legacy = makeOrgSite();
      await versions.get(`/${hlx6.org}/${hlx6.site}/x.html`, { versionId: 'abc', fetch: sdkFetch });
      await versions.create(`/${hlx6.org}/${hlx6.site}/x.html`, { comment: 'note', fetch: sdkFetch });
      await versions.create(`/${legacy.org}/${legacy.site}/x.html`, { comment: 'note', fetch: sdkFetch });
      expect(calls.map((c) => new URL(c.url).pathname)).to.deep.equal([
        `/${hlx6.org}/sites/${hlx6.site}/source/x.html/.versions/abc`,
        `/${hlx6.org}/sites/${hlx6.site}/source/x.html/.versions`,
        `/ping/${legacy.org}/${legacy.site}`,
        `/versionsource/${legacy.org}/${legacy.site}/x.html`,
      ]);
      expect(authHeaders()).to.deep.equal(Array(4).fill('Bearer sdk-token'));
    });
  });

  describe('config', () => {
    it('config.get site-level uses AEM_API editor config on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await config.get({ org: o, site: s });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/config/editor/da.json`);
    });

    it('config.get org-only legacy', async () => {
      const o = uniq('org');
      await config.get({ org: o });
      expect(lastCall().url).to.equal(`${DA_ADMIN}/config/${o}/`);
    });

    it('config.save uses FormData with config field', async () => {
      const { org: o, site: s } = makeOrgSite();
      await config.save({ org: o, site: s, body: '{"foo":"bar"}' });
      const last = lastCall();
      expect(last.method).to.equal('PUT');
      expect(last.body).to.be.instanceof(FormData);
      expect(last.body.get('config')).to.equal('{"foo":"bar"}');
    });

    it('config.get on hlx6 converts the simple AEM_API response into sheet format', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ body: JSON.stringify({ library: [{ title: 'Foo' }] }) });

      const resp = await config.get({ org: o, site: s });

      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/config/editor/da.json`);
      expect(await resp.json()).to.deep.equal({
        total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }], ':sheetname': 'library', ':type': 'sheet',
      });
    });

    it('config.get on hlx6 converts a multi-key AEM_API response into a multi-sheet doc', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({
        body: JSON.stringify({ library: [{ title: 'Foo' }], permissions: [{ email: 'a@b.com' }] }),
      });

      const resp = await config.get({ org: o, site: s });

      expect(await resp.json()).to.deep.equal({
        ':type': 'multi-sheet',
        ':names': ['library', 'permissions'],
        library: { total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }] },
        permissions: { total: 1, limit: 1, offset: 0, data: [{ email: 'a@b.com' }] },
      });
    });

    it('config.get on hlx6 leaves non-ok responses untransformed', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      restoreFetch();
      installFetch({ status: 404, body: JSON.stringify({ error: 'not found' }) });

      const resp = await config.get({ org: o, site: s });

      expect(resp.ok).to.equal(false);
      expect(await resp.json()).to.deep.equal({ error: 'not found' });
    });

    it('config.save on hlx6 converts a sheet-format body into simple JSON for AEM_API', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const sheetBody = JSON.stringify({
        total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }], ':sheetname': 'library', ':type': 'sheet',
      });

      await config.save({ org: o, site: s, body: sheetBody });

      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/config/editor/da.json`);
      expect(last.method).to.equal('POST');
      expect(last.headers['content-type']).to.equal('application/json');
      expect(JSON.parse(last.body)).to.deep.equal({ library: [{ title: 'Foo' }] });
    });

    it('config.save on hlx6 converts a multi-sheet body into a multi-key simple object', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const sheetBody = JSON.stringify({
        ':type': 'multi-sheet',
        ':names': ['library', 'permissions'],
        library: { total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }] },
        permissions: { total: 1, limit: 1, offset: 0, data: [{ email: 'a@b.com' }] },
      });

      await config.save({ org: o, site: s, body: sheetBody });

      expect(JSON.parse(lastCall().body)).to.deep.equal({
        library: [{ title: 'Foo' }],
        permissions: [{ email: 'a@b.com' }],
      });
    });

    it('config.delete sends DELETE', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await config.delete({ org: o, site: s });
      expect(lastCall().method).to.equal('DELETE');
    });

    it('config.getAggregated is hlx6-only', async () => {
      const legacy = makeOrgSite();
      const r = await config.getAggregated({ org: legacy.org, site: legacy.site });
      expect(r.status).to.equal(501);

      const up = makeOrgSite({ hlx6: true });
      await config.getAggregated({ org: up.org, site: up.site });
      expect(lastCall().url).to.equal(`${AEM_API}/${up.org}/aggregated/${up.site}/config.json`);
    });
  });

  describe('org', () => {
    it('org.listSites hits AEM_API source-bus endpoint', async () => {
      const o = uniq('org');
      await org.listSites({ org: o });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/source/`);
    });
  });

  describe('status', () => {
    it('GETs single path on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await status.get({ org: o, site: s, path: '/page.html' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/status/page.html`);
      expect(last.method).to.equal('GET');
    });

    it('accepts a full /org/site/path string', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await status.get(`/${o}/${s}/page.html`);
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/status/page.html`);
    });

    it('legacy uses HLX_ADMIN with main ref', async () => {
      const { org: o, site: s } = makeOrgSite();
      await status.get({ org: o, site: s, path: '/page.html' });
      expect(lastCall().url).to.equal(`${HLX_ADMIN}/status/${o}/${s}/main/page.html`);
    });

    it('status.get passes opts (headers, signal) through to fetch', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const { signal } = new AbortController();
      await status.get({
        org: o, site: s, path: '/page.html', opts: { headers: { 'x-test': 'yes' }, signal },
      });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/status/page.html`);
      expect(lastCall().headers['x-test']).to.equal('yes');
    });
  });

  describe('aem (preview/live combined)', () => {
    it('aem.preview single POSTs', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.preview({ org: o, site: s, path: '/x.html' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/preview/x.html`);
      expect(last.method).to.equal('POST');
    });

    it('aem.preview accepts a path string', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.preview(`/${o}/${s}/x.html`);
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/preview/x.html`);
      expect(last.method).to.equal('POST');
    });

    it('aem.preview bulk posts paths to the Helix 6 resource root', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.preview({ org: o, site: s, path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/preview/`);
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'] });
    });

    it('aem.preview bulk keeps /* on legacy', async () => {
      const { org: o, site: s } = makeOrgSite();
      await aem.preview({ org: o, site: s, path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${HLX_ADMIN}/preview/${o}/${s}/main/*`);
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'] });
    });

    it('aem.unPreview single DELETEs', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.unPreview({ org: o, site: s, path: '/x.html' });
      expect(lastCall().method).to.equal('DELETE');
    });

    it('aem.unPreview bulk includes delete:true', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.unPreview({ org: o, site: s, path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/preview/`);
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'], delete: true });
    });

    it('aem.publish hits /live', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.publish({ org: o, site: s, path: '/x.html' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/live/x.html`);
    });

    it('aem.publish bulk posts paths to the Helix 6 resource root', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.publish({ org: o, site: s, path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/live/`);
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'] });
    });

    it('aem.unPublish bulk includes delete:true', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.unPublish({ org: o, site: s, path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/live/`);
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'], delete: true });
    });

    it('aem.preview single ignores forceUpdate (bulk-only flag)', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.preview({
        org: o, site: s, path: '/x.html', forceUpdate: true,
      });
      const last = lastCall();
      // Single-path URL has no query params for these flags.
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/preview/x.html`);
      expect(last.body).to.be.undefined;
    });

    it('aem.preview bulk folds forceUpdate into JSON body', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.preview({
        org: o, site: s, path: ['/a', '/b'], forceUpdate: true,
      });
      const last = lastCall();
      expect(JSON.parse(last.body)).to.deep.equal({
        paths: ['/a', '/b'], forceUpdate: true,
      });
    });

    it('aem.getPreview GETs', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.getPreview({ org: o, site: s, path: '/x' });
      expect(lastCall().method).to.equal('GET');
    });

    it('aem.getPublish GETs /live', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await aem.getPublish({ org: o, site: s, path: '/x' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/live/x`);
      expect(lastCall().method).to.equal('GET');
    });

    it('aem.getPreview returns Response (caller parses with asJson)', async () => {
      restoreFetch();
      installFetch({ body: '{"state":"complete"}' });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await aem.getPreview({ org: o, site: s, path: '/x' });
      expect(result.ok).to.equal(true);
      expect(await result.json()).to.deep.equal({ state: 'complete' });
    });

    it('aem.getPreview returns Response with ok:false when response is not ok', async () => {
      restoreFetch();
      installFetch({ status: 404 });
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await aem.getPreview({ org: o, site: s, path: '/x' });
      expect(result.ok).to.equal(false);
      expect(result.status).to.equal(404);
    });

    it('aem.preview bulk returns Response with permissions', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      const result = await aem.preview({ org: o, site: s, path: ['/a', '/b'] });
      expect(result.ok).to.equal(true);
      expect(result.permissions).to.deep.equal(['read', 'write']);
    });
  });

  describe('snapshot', () => {
    it('snapshot.list hits /snapshots on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.list({ org: o, site: s });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/snapshots`);
    });

    it('snapshot.list hits singular /snapshot on legacy', async () => {
      const { org: o, site: s } = makeOrgSite();
      await snapshot.list({ org: o, site: s });
      expect(lastCall().url).to.equal(`${HLX_ADMIN}/snapshot/${o}/${s}/main`);
    });

    it('snapshot.get retrieves manifest', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.get({ org: o, site: s, snapshotId: 'snap1' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/snapshots/snap1`);
    });

    it('snapshot.save POSTs body', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.save({ org: o, site: s, snapshotId: 'snap1', body: { title: 'hi' } });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ title: 'hi' });
    });

    it('snapshot.delete DELETEs', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.delete({ org: o, site: s, snapshotId: 'snap1' });
      expect(lastCall().method).to.equal('DELETE');
    });

    it('snapshot.addPath single POSTs to snapshotId/{path}', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.addPath({ org: o, site: s, snapshotId: 'snap1', path: '/x.html' });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/snapshots/snap1/x.html`);
      expect(last.method).to.equal('POST');
    });

    it('snapshot.addPath bulk POSTs to /* with paths', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.addPath({ org: o, site: s, snapshotId: 'snap1', path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.url).to.equal(`${AEM_API}/${o}/sites/${s}/snapshots/snap1/*`);
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'] });
    });

    it('snapshot.removePath bulk includes delete:true', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.removePath({ org: o, site: s, snapshotId: 'snap1', path: ['/a', '/b'] });
      const last = lastCall();
      expect(last.method).to.equal('POST');
      expect(JSON.parse(last.body)).to.deep.equal({ paths: ['/a', '/b'], delete: true });
    });

    it('snapshot.publish adds publish=true', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.publish({ org: o, site: s, snapshotId: 'snap1' });
      const u = new URL(lastCall().url);
      expect(u.searchParams.get('publish')).to.equal('true');
    });

    it('snapshot.review adds review=action', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await snapshot.review({ org: o, site: s, snapshotId: 'snap1', action: 'approve' });
      const u = new URL(lastCall().url);
      expect(u.searchParams.get('review')).to.equal('approve');
    });
  });

  describe('jobs', () => {
    it('jobs.get with name on hlx6', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await jobs.get({ org: o, site: s, topic: 'preview', name: 'job-123' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/jobs/preview/job-123`);
    });

    it('jobs.get without name lists topic', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await jobs.get({ org: o, site: s, topic: 'preview' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/jobs/preview`);
    });

    it('jobs.get legacy uses singular /job', async () => {
      const { org: o, site: s } = makeOrgSite();
      await jobs.get({ org: o, site: s, topic: 'preview', name: 'job-123' });
      expect(lastCall().url).to.equal(`${HLX_ADMIN}/job/${o}/${s}/main/preview/job-123`);
    });

    it('jobs.details GETs /details', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await jobs.details({ org: o, site: s, topic: 'preview', name: 'j1' });
      expect(lastCall().url).to.equal(`${AEM_API}/${o}/sites/${s}/jobs/preview/j1/details`);
    });

    it('jobs.stop DELETEs', async () => {
      const { org: o, site: s } = makeOrgSite({ hlx6: true });
      await jobs.stop({ org: o, site: s, topic: 'preview', name: 'j1' });
      expect(lastCall().method).to.equal('DELETE');
    });
  });

  describe('fromPath', () => {
    it('splits /org/site/file/path into { org, site, path }', () => {
      expect(fromPath('/adobe/aem-boilerplate/index.html')).to.deep.equal({
        org: 'adobe',
        site: 'aem-boilerplate',
        path: '/index.html',
      });
    });

    it('handles deep paths', () => {
      expect(fromPath('/adobe/site/folder/sub/page.html')).to.deep.equal({
        org: 'adobe',
        site: 'site',
        path: '/folder/sub/page.html',
      });
    });

    it('returns empty path when only org/site present', () => {
      expect(fromPath('/adobe/site')).to.deep.equal({
        org: 'adobe',
        site: 'site',
        path: '',
      });
    });
  });

  describe('signout', () => {
    it('hits DA_ADMIN/logout', async () => {
      signout();
      // signout is fire-and-forget; await microtask
      await Promise.resolve();
      await Promise.resolve();
      const logoutCalls = callsTo(DA_ADMIN).filter((c) => c.url.endsWith('/logout'));
      expect(logoutCalls.length).to.be.greaterThan(0);
    });
  });
});
