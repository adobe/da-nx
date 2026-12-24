import { expect } from '@esm-bundle/chai';
import {
  getSource, saveSource, listSource, copySource, moveSource, createVersion, sourceFetch,
  createCopyConfigLoader,
} from '../../../nx/blocks/loc/utils/source.js';
import { getSiteLimiter } from '../../../nx2/utils/rate-limit.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch, waitFor,
} from './mock-fetch.js';

const loadCopyConfig = createCopyConfigLoader();
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

describe('loc source helpers', () => {
  afterEach(() => restoreFetch());

  describe('on a Helix 6 site', () => {
    it('reads from the source bus without a cache-control header', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const { signal } = new AbortController();
      await getSource(`/${org}/${site}/en/page.html`, { noCache: true, signal });
      expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/en/page.html`);
      expect(calls[0].headers['Cache-Control']).to.be.undefined;
      expect(calls[0].signal).to.equal(signal);
    });

    it('saves a raw body to the source bus', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const { org, site } = makeSite({ hlx6: true });
      const resp = await saveSource(`/${org}/${site}/.da/translation/active/1.json`, '{"a":1}');
      expect(resp.ok).to.equal(true);
      expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/.da/translation/active/1.json`);
      expect(calls[0].method).to.equal('POST');
      expect(calls[0].body).to.equal('{"a":1}');
      expect(calls[0].headers['Content-Type']).to.equal('application/json');
    });

    it('lists a folder through the source bus and reports a missing folder as 404', async () => {
      installFetch(() => new Response('', { status: 404 }));
      const { org, site } = makeSite({ hlx6: true });
      const result = await listSource(`/${org}/${site}/.da/translation/active`);
      expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/.da/translation/active/`);
      expect(result.ok).to.equal(false);
      expect(result.status).to.equal(404);
    });

    it('moves by copying within the site and deleting the original', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const { org, site } = makeSite({ hlx6: true });
      await moveSource(
        `/${org}/${site}/.da/translation/active/1.json`,
        `/${org}/${site}/.da/translation/archive/1.json`,
      );
      const copy = new URL(calls[0].url);
      expect(calls[0].method).to.equal('PUT');
      expect(`${copy.origin}${copy.pathname}`).to.equal(`${AEM_API}/${org}/sites/${site}/source/.da/translation/archive/1.json`);
      expect(copy.searchParams.get('source')).to.equal('/.da/translation/active/1.json');
      expect(copy.searchParams.get('collision')).to.equal('overwrite');
      expect(calls[1].method).to.equal('DELETE');
      expect(calls[1].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/.da/translation/active/1.json`);
    });

    it('copies without overwriting', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const { org, site } = makeSite({ hlx6: true });
      await copySource(`/${org}/${site}/en/page.html`, `/${org}/${site}/de/page.html`);
      expect(calls[0].method).to.equal('PUT');
      expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/de/page.html?source=%2Fen%2Fpage.html`);
    });

    it('retries each step of a move after a 429, so a retried delete does not copy again', async function retriesMove() {
      this.timeout(5000);
      const seen = new Set();
      installFetch(({ method }) => {
        if (!seen.has(method)) {
          seen.add(method);
          return new Response('', { status: 429, headers: { 'retry-after': '1' } });
        }
        return new Response(null, { status: method === 'DELETE' ? 204 : 201 });
      });
      const { org, site } = makeSite({ hlx6: true });
      const resp = await moveSource(
        `/${org}/${site}/.da/translation/active/1.json`,
        `/${org}/${site}/.da/translation/archive/1.json`,
      );
      expect(resp.ok).to.equal(true);
      expect(calls.map(({ method }) => method)).to.deep.equal(['PUT', 'PUT', 'DELETE', 'DELETE']);
    });

    it('creates a version with the label as comment', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const { org, site } = makeSite({ hlx6: true });
      await createVersion(`/${org}/${site}/de/page.html`, 'Project - Rolled Out');
      const url = new URL(calls[0].url);
      expect(calls[0].method).to.equal('POST');
      expect(`${url.origin}${url.pathname}`).to.equal(`${AEM_API}/${org}/sites/${site}/source/de/page.html/.versions`);
      expect(url.searchParams.get('comment')).to.equal('Project - Rolled Out');
    });

    it('maps the copy engine DA admin calls to the source bus', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const { org, site } = makeSite({ hlx6: true });
      const body = new FormData();
      body.append('data', new Blob(['{"a":1}'], { type: 'application/json' }));
      await sourceFetch(`${DA_ADMIN}/source/${org}/${site}/de/sheet.json`, { method: 'POST', body });
      await sourceFetch(`${DA_ADMIN}/versionsource/${org}/${site}/de/sheet.json`, {
        method: 'POST', body: JSON.stringify({ label: 'Project - Rolled Out' }),
      });
      await sourceFetch(`${DA_ADMIN}/source/${org}/${site}/de/page.html`);
      expect(calls[0].method).to.equal('POST');
      expect(calls[0].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/de/sheet.json`);
      expect(await calls[0].body.text()).to.equal('{"a":1}');
      const version = new URL(calls[1].url);
      expect(`${version.origin}${version.pathname}`).to.equal(`${AEM_API}/${org}/sites/${site}/source/de/sheet.json/.versions`);
      expect(version.searchParams.get('comment')).to.equal('Project - Rolled Out');
      expect(calls[2].method).to.equal('GET');
      expect(calls[2].url).to.equal(`${AEM_API}/${org}/sites/${site}/source/de/page.html`);
    });

    it('reads the copy config from the site only', async () => {
      installFetch(() => new Response('', { status: 404 }));
      const { org, site } = makeSite({ hlx6: true });
      const config = await loadCopyConfig({ org, site });
      expect(config).to.deep.equal({ config: { data: [] } });
      expect(calls.map((call) => call.url)).to.deep.equal([
        `${AEM_API}/${org}/sites/${site}/source/.da/translate.json`,
      ]);
    });

    it('does not send a request that was already cancelled', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const controller = new AbortController();
      controller.abort();
      const results = await Promise.allSettled([
        getSource(`/${org}/${site}/.da/translation/active/1.json`, { signal: controller.signal }),
        listSource(`/${org}/${site}/.da/translation/active`, { signal: controller.signal }),
      ]);
      expect(results.map(({ reason }) => reason?.name)).to.deep.equal(['AbortError', 'AbortError']);
      expect(calls).to.deep.equal([]);
    });

    it('does not send a request cancelled while it waits for its start', async () => {
      installFetch();
      const { org, site } = makeSite({ hlx6: true });
      const controller = new AbortController();
      const results = await Promise.allSettled([
        getSource(`/${org}/${site}/first.html`),
        getSource(`/${org}/${site}/cancelled.html`, { signal: controller.signal }),
        getSource(`/${org}/${site}/next.html`),
        delay(20).then(() => controller.abort()),
      ]);
      expect(results[1].reason?.name).to.equal('AbortError');
      expect(calls.map((call) => call.url)).to.deep.equal([
        `${AEM_API}/${org}/sites/${site}/source/first.html`,
        `${AEM_API}/${org}/sites/${site}/source/next.html`,
      ]);
    });

    it('does not retry a request cancelled in flight', async () => {
      installFetch(({ signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      }));
      const { org, site } = makeSite({ hlx6: true });
      const controller = new AbortController();
      const read = getSource(`/${org}/${site}/.da/translation/active/1.json`, { signal: controller.signal });
      await delay(20);
      controller.abort();
      let error;
      try {
        await read;
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(calls).to.have.length(1);
    });

    it('pauses the limiter it shares with the rest of the page on a 429', async function sharesLimiter() {
      this.timeout(5000);
      let first = true;
      installFetch(() => {
        if (first) {
          first = false;
          return new Response('', { status: 429, headers: { 'retry-after': '1' } });
        }
        return new Response('<main></main>', { status: 200 });
      });
      const { org, site } = makeSite({ hlx6: true });
      const read = getSource(`/${org}/${site}/en/page.html`);
      const limit = await getSiteLimiter({ org, site });
      await waitFor(() => limit.pausedFor() > 0);
      expect((await read).ok).to.equal(true);
    });

    it('holds the next start for a second when x-ratelimit-rate shows the site is busy', async function holdsWhenBusy() {
      this.timeout(5000);
      const starts = [];
      installFetch(() => {
        starts.push(performance.now());
        return new Response('<main></main>', {
          status: 200,
          headers: { 'x-ratelimit-rate': '8', 'x-ratelimit-limit': '10' },
        });
      });
      const { org, site } = makeSite({ hlx6: true });
      await getSource(`/${org}/${site}/en/a.html`);
      await getSource(`/${org}/${site}/en/b.html`);
      expect(starts[1] - starts[0]).to.be.at.least(990);
    });

    it('starts at most 2.5 calls per second per site', async () => {
      const starts = [];
      installFetch(() => {
        starts.push(performance.now());
        return new Response('<main></main>', { status: 200 });
      });
      const { org, site } = makeSite({ hlx6: true });
      const paths = Array.from({ length: 3 }, (_, i) => `/${org}/${site}/en/page-${i}.html`);
      const resps = await Promise.all(paths.map((path) => getSource(path)));
      expect(resps.every((resp) => resp.ok)).to.equal(true);
      const gaps = starts.slice(1).map((start, i) => start - starts[i]);
      expect(Math.min(...gaps)).to.be.at.least(390);
    });
  });

  describe('when the site check fails', () => {
    it('sends copy engine requests and config reads to admin.da.live, as main does', async () => {
      installFetch(({ url }) => (url.endsWith('/.da/translate.json')
        ? new Response('', { status: 404 })
        : new Response('', { status: 200 })));
      const { org, site } = makeSite({ pingFails: true });
      const page = `${DA_ADMIN}/source/${org}/${site}/de/page.html`;
      const version = `${DA_ADMIN}/versionsource/${org}/${site}/de/page.html`;
      const body = new FormData();
      body.append('data', new Blob(['<main></main>'], { type: 'text/html' }));
      const label = JSON.stringify({ label: 'Proj - Rolled Out' });
      const resps = await Promise.all([
        sourceFetch(page),
        sourceFetch(page, { method: 'POST', body }),
        sourceFetch(version, { method: 'POST', body: label }),
      ]);
      expect(resps.map(({ status }) => status)).to.deep.equal([200, 200, 200]);
      expect(await loadCopyConfig({ org, site })).to.deep.equal({ config: { data: [] } });
      expect(calls.map(({ method, url }) => `${method} ${url}`)).to.deep.equal([
        `GET ${page}`,
        `POST ${page}`,
        `POST ${version}`,
        `GET ${DA_ADMIN}/source/${org}/${site}/.da/translate.json`,
        `GET ${DA_ADMIN}/source/${org}/.da/translate.json`,
      ]);
      expect(calls[1].body).to.equal(body);
      expect(calls[2].body).to.equal(label);
    });

    it('sends the same reads and writes as main to the DA admin', async () => {
      installFetch(() => new Response('[]', { status: 200 }));
      const { org, site } = makeSite({ pingFails: true });
      const { signal } = new AbortController();
      const page = `/${org}/${site}/de/page.html`;
      const project = `/${org}/${site}/.da/translation/active/1.json`;
      await getSource(page, { noCache: true, signal });
      await saveSource(page, '<main></main>');
      await saveSource(project, '{"a":1}');
      const listed = await listSource(`/${org}/${site}/.da/translation/active`, { signal });
      await moveSource(project, `/${org}/${site}/.da/translation/archive/1.json`);
      await createVersion(page, 'Project - Rolled Out');
      await copySource(page, `/${org}/${site}/fr/page.html`);
      expect(calls.map(({ method, url }) => `${method} ${url}`)).to.deep.equal([
        `GET ${DA_ADMIN}/source${page}`,
        `POST ${DA_ADMIN}/source${page}`,
        `POST ${DA_ADMIN}/source${project}`,
        `GET ${DA_ADMIN}/list/${org}/${site}/.da/translation/active`,
        `POST ${DA_ADMIN}/move${project}`,
        `POST ${DA_ADMIN}/versionsource${page}`,
        `POST ${DA_ADMIN}/copy${page}`,
      ]);
      expect(calls[0].headers['Cache-Control']).to.equal('no-cache');
      expect(calls[0].signal).to.equal(signal);
      expect(calls[3].signal).to.equal(signal);
      expect(calls[1].body.get('data').type).to.equal('text/html');
      expect(await calls[1].body.get('data').text()).to.equal('<main></main>');
      expect(calls[2].body.get('data').type).to.equal('application/json');
      expect(calls[4].body.get('destination')).to.equal(`/${org}/${site}/.da/translation/archive/1.json`);
      expect(JSON.parse(calls[5].body)).to.deep.equal({ label: 'Project - Rolled Out' });
      expect(calls[6].body.get('destination')).to.equal(`/${org}/${site}/fr/page.html`);
      expect(listed).to.deep.include({ ok: true, items: [] });
    });

    it('reports a failed list like main does, with the status', async () => {
      installFetch(() => new Response('', { status: 404 }));
      const { org, site } = makeSite({ pingFails: true });
      const result = await listSource(`/${org}/${site}/.da/translation/active`);
      expect(result.ok).to.equal(false);
      expect(result.status).to.equal(404);
    });

    it('does not send a read or a write to the source bus', async () => {
      installFetch();
      const { org, site } = makeSite({ pingFails: true });
      await getSource(`/${org}/${site}/en/page.html`);
      await saveSource(`/${org}/${site}/de/page.html`, '<main></main>');
      expect(calls.filter(({ url }) => url.startsWith(AEM_API))).to.deep.equal([]);
    });
  });

  describe('on a legacy DA site', () => {
    it('reads from admin.da.live and keeps the cache-control header', async () => {
      installFetch();
      const { org, site } = makeSite();
      await getSource(`/${org}/${site}/en/page.html`, { noCache: true });
      expect(calls[0].url).to.equal(`${DA_ADMIN}/source/${org}/${site}/en/page.html`);
      expect(calls[0].headers['Cache-Control']).to.equal('no-cache');
    });

    it('saves as multipart form data', async () => {
      installFetch();
      const { org, site } = makeSite();
      await saveSource(`/${org}/${site}/de/page.html`, '<body><main></main></body>');
      expect(calls[0].url).to.equal(`${DA_ADMIN}/source/${org}/${site}/de/page.html`);
      expect(calls[0].body).to.be.instanceOf(FormData);
    });

    it('lists through /list and moves through /move', async () => {
      installFetch(() => new Response('[]', { status: 200 }));
      const { org, site } = makeSite();
      const result = await listSource(`/${org}/${site}/.da/translation/active`);
      expect(result.ok).to.equal(true);
      expect(calls[0].url).to.equal(`${DA_ADMIN}/list/${org}/${site}/.da/translation/active`);
      await moveSource(
        `/${org}/${site}/.da/translation/active/1.json`,
        `/${org}/${site}/.da/translation/archive/1.json`,
      );
      expect(calls[1].url).to.equal(`${DA_ADMIN}/move/${org}/${site}/.da/translation/active/1.json`);
      expect(calls[1].body.get('destination')).to.equal(`/${org}/${site}/.da/translation/archive/1.json`);
    });

    it('creates a version through /versionsource with a label body', async () => {
      installFetch();
      const { org, site } = makeSite();
      await createVersion(`/${org}/${site}/de/page.html`, 'Project - Rolled Out');
      expect(calls[0].url).to.equal(`${DA_ADMIN}/versionsource/${org}/${site}/de/page.html`);
      expect(JSON.parse(calls[0].body)).to.deep.equal({ label: 'Project - Rolled Out' });
    });

    it('passes the copy engine DA admin calls through unchanged', async () => {
      installFetch();
      const { org, site } = makeSite();
      const body = JSON.stringify({ label: 'Project - Rolled Out' });
      await sourceFetch(`${DA_ADMIN}/versionsource/${org}/${site}/de/page.html`, { method: 'POST', body });
      await sourceFetch(`${DA_ADMIN}/source/${org}/${site}/de/page.html`);
      expect(calls[0].url).to.equal(`${DA_ADMIN}/versionsource/${org}/${site}/de/page.html`);
      expect(calls[0].body).to.equal(body);
      expect(calls[1].url).to.equal(`${DA_ADMIN}/source/${org}/${site}/de/page.html`);
    });

    it('falls back to the org copy config', async () => {
      const { org, site } = makeSite();
      installFetch(({ url }) => (url.includes(`/${org}/.da/`)
        ? new Response(JSON.stringify({ from: 'org' }), { status: 200 })
        : new Response('', { status: 404 })));
      const config = await loadCopyConfig({ org, site });
      expect(config).to.deep.equal({ from: 'org' });
      expect(calls.map((call) => call.url)).to.deep.equal([
        `${DA_ADMIN}/source/${org}/${site}/.da/translate.json`,
        `${DA_ADMIN}/source/${org}/.da/translate.json`,
      ]);
    });

    it('does not throttle legacy reads', async () => {
      let active = 0;
      let peak = 0;
      installFetch(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await delay(20);
        active -= 1;
        return new Response('', { status: 200 });
      });
      const { org, site } = makeSite();
      const paths = Array.from({ length: 8 }, (_, i) => `/${org}/${site}/en/page-${i}.html`);
      await Promise.all(paths.map((path) => getSource(path)));
      expect(peak).to.equal(8);
    });
  });
});
