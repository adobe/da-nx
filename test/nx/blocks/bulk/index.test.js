import { expect } from '@esm-bundle/chai';
import {
  formatUrls, sendAction, sendBatches, runBulk,
} from '../../../../nx/blocks/bulk/index.js';
import { DA_ORIGIN } from '../../../../nx2/public/utils/constants.js';
import { AEM_API, HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import {
  calls, callsTo, installFetch, lastCall, restoreFetch,
} from '../../../nx2/mocks/fetch.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

function serve(handler, { pingHlx6 = true } = {}) {
  installFetch({ pingHlx6 });
  const recorded = window.fetch;
  window.fetch = async (url, opts) => {
    const fallback = await recorded(url, opts);
    return (await handler(url.toString(), opts)) ?? fallback;
  };
}

const jobOf = (resources) => json({ job: { state: 'stopped', data: { resources } } });

const answerAll = (status) => (url, opts) => {
  if (opts?.method !== 'POST' || !opts.body) return undefined;
  const { paths } = JSON.parse(opts.body);
  return jobOf(paths.map((path) => ({ path, status })));
};

const urlList = (site, paths, host = 'aem.page') => paths
  .map((path) => `https://main--${site}--org.${host}${path}`).join('\n');

const bulkCalls = (site, route) => calls.filter((c) => c.url === `${AEM_API}/org/sites/${site}/${route}/`);

const pathsOf = (call) => JSON.parse(call.body).paths;

describe('bulk operations', () => {
  afterEach(() => restoreFetch());

  it('previews a Helix 6 page through the site API', async () => {
    installFetch({ pingHlx6: true });
    const [url] = formatUrls('https://main--preview-site--org.aem.page/about', 'preview');
    const result = await sendAction(url);
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/preview-site/preview/about`);
    expect(lastCall().method).to.equal('POST');
    expect(result.ok).to.equal(true);
    expect(result.status).to.equal(200);
  });

  it('publishes a Helix 6 page through the site API and reports its status', async () => {
    installFetch({ pingHlx6: true, status: 404 });
    const [url] = formatUrls('https://branch--publish-site--org.aem.page/about', 'live');
    const result = await sendAction(url);
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/publish-site/live/about`);
    expect(lastCall().method).to.equal('POST');
    expect(result.ok).to.equal(false);
    expect(result.status).to.equal(404);
  });

  it('unpublishes a Helix 6 page with DELETE', async () => {
    installFetch({ pingHlx6: true });
    const [url] = formatUrls('https://main--unpublish-site--org.aem.live/about', 'live', true);
    await sendAction(url);
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/unpublish-site/live/about`);
    expect(lastCall().method).to.equal('DELETE');
  });

  it('keeps the URL ref when previewing a legacy page', async () => {
    installFetch();
    const [url] = formatUrls('https://branch--legacy-site--org.aem.page/about', 'preview');
    await sendAction(url);
    expect(lastCall().url).to.equal(`${HLX_ADMIN}/preview/org/legacy-site/branch/about`);
    expect(lastCall().method).to.equal('POST');
  });

  it('keeps the legacy route when the upgrade probe fails', async () => {
    installFetch();
    const mockFetch = window.fetch;
    window.fetch = async (url, opts) => {
      if (url.startsWith(`${HLX_ADMIN}/ping/`)) throw new TypeError('Failed to fetch');
      return mockFetch(url, opts);
    };
    const [url] = formatUrls('https://branch--probe-fails--org.aem.page/about', 'live');
    await sendAction(url);
    expect(lastCall().url).to.equal(`${HLX_ADMIN}/live/org/probe-fails/branch/about`);
    expect(lastCall().method).to.equal('POST');
  });

  it('marks a URL as failed when the request throws', async () => {
    installFetch();
    window.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const [url] = formatUrls('https://main--request-fails--org.aem.page/about', 'index');
    const result = await sendAction(url);
    expect(result.ok).to.equal(false);
    expect(result.status).to.equal(0);
  });

  it('versions a legacy page through DA with its label', async () => {
    installFetch();
    const [url] = formatUrls('https://main--legacy-version--org.aem.page/about', 'versionsource');
    await sendAction(url, 'Before edit');
    expect(lastCall().url).to.equal(`${DA_ORIGIN}/versionsource/org/legacy-version/about.html`);
    expect(lastCall().method).to.equal('POST');
    expect(JSON.parse(lastCall().body)).to.deep.equal({ label: 'Before edit' });
    expect(callsTo(AEM_API)).to.have.lengthOf(0);
  });

  it('keeps Index of a legacy page on the legacy Admin API', async () => {
    installFetch();
    const [url] = formatUrls('https://branch--legacy-index--org.aem.page/about', 'index');
    await sendAction(url);
    expect(lastCall().url).to.equal(`${HLX_ADMIN}/index/org/legacy-index/branch/about`);
    expect(lastCall().method).to.equal('POST');
    expect(callsTo(AEM_API)).to.have.lengthOf(0);
  });

  it('versions a Helix 6 page through the source API with its label as comment', async () => {
    installFetch({ pingHlx6: true });
    const [url] = formatUrls('https://main--hlx6-version--org.aem.page/folder/', 'versionsource');
    const result = await sendAction(url, 'Before edit');
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/hlx6-version/source/folder/index.html/.versions?comment=Before+edit`);
    expect(lastCall().method).to.equal('POST');
    expect(lastCall().body).to.equal(undefined);
    expect(result.ok).to.equal(true);
    expect(callsTo(DA_ORIGIN)).to.have.lengthOf(0);
  });

  it('indexes a single Helix 6 page through the site API', async () => {
    installFetch({ pingHlx6: true });
    const [url] = formatUrls('https://main--hlx6-index-one--org.aem.live/about', 'index');
    await sendAction(url);
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/hlx6-index-one/index/about`);
    expect(lastCall().method).to.equal('POST');
  });

  it('removes a Helix 6 page from the index with DELETE', async () => {
    installFetch({ pingHlx6: true });
    const [url] = formatUrls('https://main--hlx6-index-del--org.aem.live/about', 'index', 'on');
    await sendAction(url);
    expect(lastCall().url).to.equal(`${AEM_API}/org/sites/hlx6-index-del/index/about`);
    expect(lastCall().method).to.equal('DELETE');
  });

  describe('Helix 6 bulk jobs', () => {
    it('previews pages as one job and reports each path\'s status', async () => {
      serve((url, opts) => (opts?.method === 'POST' && opts.body ? jobOf([
        { path: '/', status: 200, resourcePath: '/index.md' },
        { path: '/about', status: 200, resourcePath: '/about.md' },
        { path: '/folder/', status: 304, resourcePath: '/folder/index.md' },
        { path: '/missing', status: 404 },
      ]) : undefined));
      const urls = formatUrls(urlList('bulk-preview', ['/', '/about', '/folder/', '/missing']), 'preview');
      const singles = await sendBatches({ urls });

      const [call] = bulkCalls('bulk-preview', 'preview');
      expect(bulkCalls('bulk-preview', 'preview')).to.have.lengthOf(1);
      expect(call.method).to.equal('POST');
      expect(JSON.parse(call.body)).to.deep.equal({ paths: ['/', '/about', '/folder/', '/missing'] });
      expect(urls.map(({ ok, status }) => [ok, status])).to.deep.equal([
        [true, 200], [true, 200], [true, 304], [false, 404],
      ]);
      expect(singles).to.deep.equal([]);
    });

    it('splits a preview into jobs of at most 100 paths', async () => {
      serve(answerAll(200));
      const paths = [...Array(250).keys()].map((i) => `/page-${i}`);
      const urls = formatUrls(urlList('bulk-preview-100', paths), 'preview');
      await sendBatches({ urls });

      expect(bulkCalls('bulk-preview-100', 'preview').map((c) => pathsOf(c).length)).to.deep.equal([100, 100, 50]);
      expect(urls.every(({ ok, status }) => ok && status === 200)).to.equal(true);
    });

    it('splits a publish into jobs of at most 200 paths', async () => {
      serve(answerAll(200));
      const paths = [...Array(450).keys()].map((i) => `/page-${i}`);
      const urls = formatUrls(urlList('bulk-publish-200', paths), 'live');
      await sendBatches({ urls });

      expect(bulkCalls('bulk-publish-200', 'live').map((c) => pathsOf(c).length)).to.deep.equal([200, 200, 50]);
      expect(urls.every(({ ok }) => ok)).to.equal(true);
    });

    it('unpreviews in jobs of at most 200 paths', async () => {
      serve((url, opts) => {
        if (opts?.method !== 'POST' || !opts.body) return undefined;
        const { paths } = JSON.parse(opts.body);
        return jobOf(paths.map((webPath) => ({ webPath, status: 204 })));
      });
      const paths = [...Array(250).keys()].map((i) => `/page-${i}`);
      const urls = formatUrls(urlList('bulk-unpreview', paths), 'preview', 'on');
      await sendBatches({ urls });

      const jobs = bulkCalls('bulk-unpreview', 'preview');
      expect(jobs.map((c) => pathsOf(c).length)).to.deep.equal([200, 50]);
      expect(JSON.parse(jobs[0].body).delete).to.equal(true);
      expect(urls.every(({ ok, status }) => ok && status === 204)).to.equal(true);
    });

    it('unpublishes as a job and returns the rows it has no result for', async () => {
      serve((url, opts) => (opts?.method === 'POST' && opts.body
        ? jobOf([{ webPath: '/gone', resourcePath: '/gone.md', status: 204 }])
        : undefined));
      const urls = formatUrls(urlList('bulk-unpublish', ['/gone', '/never-published', '/metadata.json']), 'live', 'on');
      const singles = await sendBatches({ urls });

      const [call] = bulkCalls('bulk-unpublish', 'live');
      expect(JSON.parse(call.body)).to.deep.equal({
        paths: ['/gone', '/never-published', '/metadata.json'], delete: true,
      });
      expect([urls[0].ok, urls[0].status]).to.deep.equal([true, 204]);
      expect(singles.map(({ pathname }) => pathname)).to.deep.equal(['/never-published', '/metadata.json']);
      expect(singles.every(({ ok }) => ok === undefined)).to.equal(true);
    });

    it('sends a path once when two URLs point at it', async () => {
      serve(answerAll(200));
      const urls = formatUrls(`${urlList('bulk-dupes', ['/about', '/news'])}\n${urlList('bulk-dupes', ['/about'], 'aem.live')}`, 'live');
      await sendBatches({ urls });

      expect(pathsOf(bulkCalls('bulk-dupes', 'live')[0])).to.deep.equal(['/about', '/news']);
      expect(urls.map(({ ok }) => ok)).to.deep.equal([true, true, true]);
    });

    it('gives every row of a job the status of a failed job request', async () => {
      serve((url, opts) => (opts?.method === 'POST' ? json({}, 429) : undefined));
      const urls = formatUrls(urlList('bulk-429', ['/a', '/b', '/c']), 'preview');
      const singles = await sendBatches({ urls });

      expect(urls.map(({ ok, status }) => [ok, status])).to.deep.equal([
        [false, 429], [false, 429], [false, 429],
      ]);
      expect(singles).to.deep.equal([]);
    });

    it('marks every row of a job as failed when the job request throws', async () => {
      serve((url, opts) => {
        if (opts?.method === 'POST') throw new TypeError('Failed to fetch');
        return undefined;
      });
      const urls = formatUrls(urlList('bulk-throws', ['/a', '/b']), 'live');
      const singles = await sendBatches({ urls });

      expect(urls.map(({ ok, status }) => [ok, status])).to.deep.equal([[false, 0], [false, 0]]);
      expect(singles).to.deep.equal([]);
    });

    it('returns the rows of a job the API rejects with 400', async () => {
      serve((url, opts) => (opts?.method === 'POST' ? json({}, 400) : undefined));
      const urls = formatUrls(urlList('bulk-400', ['/a', '/My_Folder/b']), 'preview');
      const singles = await sendBatches({ urls });

      expect(singles.map(({ pathname }) => pathname)).to.deep.equal(['/a', '/My_Folder/b']);
      expect(urls.every(({ ok }) => ok === undefined)).to.equal(true);
    });

    it('indexes pages with one bulk index request', async () => {
      serve((url, opts) => (opts?.method === 'POST' ? json({ job: { state: 'stopped', data: {} } }) : undefined));
      const urls = formatUrls(urlList('bulk-index', ['/a', '/b', '/folder/']), 'index');
      const singles = await sendBatches({ urls });

      const jobs = bulkCalls('bulk-index', 'index');
      expect(jobs).to.have.lengthOf(1);
      expect(jobs[0].method).to.equal('POST');
      expect(JSON.parse(jobs[0].body)).to.deep.equal({ paths: ['/a', '/b', '/folder/'] });
      expect(urls.map(({ ok, status }) => [ok, status])).to.deep.equal([
        [true, 200], [true, 200], [true, 200],
      ]);
      expect(singles).to.deep.equal([]);
    });

    it('returns the rows of an index job that reports an error', async () => {
      serve((url, opts) => (opts?.method === 'POST' ? json({ job: { state: 'stopped', error: 'index failed' } }) : undefined));
      const urls = formatUrls(urlList('bulk-index-error', ['/a', '/b']), 'index');
      const singles = await sendBatches({ urls });

      expect(singles.map(({ pathname }) => pathname)).to.deep.equal(['/a', '/b']);
    });

    it('splits an index into requests of at most 200 paths', async () => {
      serve((url, opts) => (opts?.method === 'POST' ? json({ job: { state: 'stopped', data: {} } }) : undefined));
      const paths = [...Array(201).keys()].map((i) => `/page-${i}`);
      const urls = formatUrls(urlList('bulk-index-200', paths), 'index');
      await sendBatches({ urls });

      const sizes = bulkCalls('bulk-index-200', 'index').map((c) => pathsOf(c).length);
      expect(sizes).to.deep.equal([200]);
    });

    it('returns a lone path of a site for the single-path request', async () => {
      serve(answerAll(200));
      const urls = formatUrls(urlList('bulk-lone', ['/only']), 'live');
      const singles = await sendBatches({ urls });

      expect(bulkCalls('bulk-lone', 'live')).to.have.lengthOf(0);
      expect(singles).to.deep.equal(urls);
    });

    it('returns legacy pages, versions and index removals for per-URL requests', async () => {
      serve(answerAll(200), { pingHlx6: false });
      const legacy = formatUrls(urlList('bulk-legacy', ['/a', '/b']), 'live');
      expect(await sendBatches({ urls: legacy })).to.deep.equal(legacy);

      restoreFetch();
      serve(answerAll(200));
      const versionsUrls = formatUrls(urlList('bulk-versions', ['/a', '/b']), 'versionsource');
      expect(await sendBatches({ urls: versionsUrls })).to.deep.equal(versionsUrls);
      const unindex = formatUrls(urlList('bulk-unindex', ['/a', '/b']), 'index', 'on');
      expect(await sendBatches({ urls: unindex })).to.deep.equal(unindex);
      expect(calls.filter((c) => c.method === 'POST' && c.body)).to.have.lengthOf(0);
    });

    it('sends no job once canceled', async () => {
      serve(answerAll(200));
      const urls = formatUrls(urlList('bulk-cancel', ['/a', '/b']), 'preview');
      const singles = await sendBatches({ urls, isCanceled: () => true });

      expect(bulkCalls('bulk-cancel', 'preview')).to.have.lengthOf(0);
      expect(singles).to.deep.equal([]);
      expect(urls.every(({ ok }) => ok === undefined)).to.equal(true);
    });
  });

  describe('runBulk', () => {
    it('sends the rows a job has no result for one by one', async () => {
      serve((url, opts) => (opts?.method === 'POST' && opts.body
        ? jobOf([{ webPath: '/gone', status: 204 }])
        : undefined));
      const urls = formatUrls(urlList('run-unpublish', ['/gone', '/metadata.json']), 'live', 'on');
      let updates = 0;
      await runBulk({ urls, onUpdate: () => { updates += 1; } });

      expect(lastCall().url).to.equal(`${AEM_API}/org/sites/run-unpublish/live/metadata.json`);
      expect(lastCall().method).to.equal('DELETE');
      expect(urls.map(({ ok, status }) => [ok, status])).to.deep.equal([[true, 204], [true, 200]]);
      expect(updates).to.be.greaterThan(0);
    });

    it('versions Helix 6 pages one request per URL', async () => {
      installFetch({ pingHlx6: true, status: 201 });
      const urls = formatUrls(urlList('run-version', ['/a', '/b']), 'versionsource');
      await runBulk({ urls, label: 'v1' });

      const posts = calls.filter((c) => c.method === 'POST');
      expect(posts.map((c) => c.url).sort()).to.deep.equal([
        `${AEM_API}/org/sites/run-version/source/a.html/.versions?comment=v1`,
        `${AEM_API}/org/sites/run-version/source/b.html/.versions?comment=v1`,
      ]);
      expect(urls.every(({ ok, status }) => ok && status === 201)).to.equal(true);
    });
  });
});
