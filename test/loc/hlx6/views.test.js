import { expect } from '@esm-bundle/chai';
import { fetchProject, copyProject, archiveProject } from '../../../nx/blocks/loc/views/dashboard/index.js';
import createProjectData from '../../../nx/blocks/loc/views/dashboard/project-data.js';
import { rolloutLang } from '../../../nx/blocks/loc/views/rollout/index.js';
import { getUrls, copySourceLangs } from '../../../nx/blocks/loc/views/translate/index.js';
import { fetchBlockSchema, fetchKeywordsFile } from '../../../nx/blocks/loc/connectors/glaas/translationMetadata.js';
import { addDnt, removeDnt } from '../../../nx/blocks/loc/dnt/dnt.js';
import '../../../nx/blocks/loc/views/validate/validate.js';
import '../../../nx/blocks/loc/views/dashboard/dashboard.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch, waitFor,
} from './mock-fetch.js';

const DOC = '<body><header></header><main><div><p>Hello</p></div></main><footer></footer></body>';

const json = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

describe('loc views on Helix 6', () => {
  let org;
  let site;
  let base;

  beforeEach(() => {
    ({ org, site } = makeSite({ hlx6: true }));
    base = `${AEM_API}/${org}/sites/${site}/source`;
  });

  afterEach(() => restoreFetch());

  describe('dashboard', () => {
    // project-cache never closes its IndexedDB, so tests that read project details share one site.
    const detailSite = makeSite({ hlx6: true });

    it('fetches, copies and archives projects through the source bus', async function projectActions() {
      this.timeout(5000);
      installFetch(({ method }) => {
        if (method === 'GET') return json({ org, site, title: 'Proj', langs: [] });
        return new Response(null, { status: method === 'DELETE' ? 204 : 201 });
      });
      const projectPath = `/${org}/${site}/.da/translation/active/1`;
      const { signal } = new AbortController();

      const result = await fetchProject(`${projectPath}.json`, { signal });
      expect(result.ok).to.equal(true);
      expect(result.data.title).to.equal('Proj');
      expect(calls[0].url).to.equal(`${base}/.da/translation/active/1.json`);
      expect(calls[0].signal).to.equal(signal);

      const { path: newPath } = await copyProject({ path: projectPath }, 'me@example.com');
      const saved = calls.find((call) => call.method === 'POST');
      expect(saved.url).to.equal(`${base}${newPath.replace(`/${org}/${site}`, '')}.json`);
      expect(JSON.parse(saved.body).title).to.equal('Proj-copy');

      calls.length = 0;
      const archived = await archiveProject({ path: projectPath });
      expect(archived).to.equal(`/${org}/${site}/.da/translation/archive/1`);
      const copy = new URL(calls[0].url);
      expect(calls[0].method).to.equal('PUT');
      expect(`${copy.origin}${copy.pathname}`).to.equal(`${base}/.da/translation/archive/1.json`);
      expect(copy.searchParams.get('source')).to.equal('/.da/translation/active/1.json');
      expect(calls[1].method).to.equal('DELETE');
      expect(calls[1].url).to.equal(`${base}/.da/translation/active/1.json`);
    });

    it('reports a project copy the source bus refused', async () => {
      installFetch(({ method }) => (method === 'GET'
        ? json({ org, site, title: 'Proj', langs: [] })
        : new Response('', { status: 403 })));
      let error;
      try {
        await copyProject({ path: `/${org}/${site}/.da/translation/active/1` }, 'me@example.com');
      } catch (e) {
        error = e;
      }
      expect(error.message).to.equal('Error saving project: 403');
    });

    it('reports a project archive the source bus refused', async () => {
      installFetch(() => new Response('', { status: 403 }));
      let error;
      try {
        await archiveProject({ path: `/${org}/${site}/.da/translation/active/1` });
      } catch (e) {
        error = e;
      }
      expect(error.message).to.equal('Error archiving project: 403');
      expect(calls.map(({ method }) => method)).to.deep.equal(['PUT']);
    });

    it('says why a project archive failed', async () => {
      installFetch(() => new Response('', { status: 403 }));
      const messages = [];
      const Dashboard = customElements.get('nx-loc-dashboard');
      await Dashboard.prototype.handleArchive.call(
        { setErrorMessage: (text) => messages.push(text) },
        { path: `/${org}/${site}/.da/translation/active/1`, title: 'Proj' },
      );
      expect(messages).to.deep.equal(['Failed to archive project: "Proj" - Error archiving project: 403']);
    });

    it('reports a project list read that gets no answer', async () => {
      installFetch(() => { throw new Error('No answer'); });
      const errors = [];
      await createProjectData({
        org, site, currentUser: 'me', initialType: 'active', handleError: (e) => errors.push(e),
      });
      expect(errors[0].criticalError.message).to.equal('No answer');
    });

    it('marks a project it could not load and why', async () => {
      installFetch(({ url }) => {
        if (!url.endsWith('/')) throw new Error('No answer');
        return json([
          { name: '300.json', 'content-type': 'application/json', 'last-modified': '2026-10-03T00:00:00.000Z' },
        ]);
      });
      const data = await createProjectData({
        ...detailSite, currentUser: 'me', initialType: 'active', handleError: () => {},
      });
      const [project] = await data.getDetailsForProjects(0, 1);
      const projectPath = `/${detailSite.org}/${detailSite.site}/.da/translation/active/300`;
      expect(project.failedToLoad).to.equal(`Error while loading project ${projectPath} - No answer`);
    });

    it('keeps a project it could not load when a filter is on', async () => {
      installFetch(({ url }) => {
        if (url.endsWith('/')) {
          return json([
            { name: '400.json', 'content-type': 'application/json', 'last-modified': '2026-10-04T00:00:00.000Z' },
            { name: '500.json', 'content-type': 'application/json', 'last-modified': '2026-10-05T00:00:00.000Z' },
          ]);
        }
        if (url.endsWith('/400.json')) throw new Error('No answer');
        return json({ ...detailSite, title: 'Proj', langs: [] });
      });
      const data = await createProjectData({
        ...detailSite, currentUser: 'me', initialType: 'active', handleError: () => {},
      });
      await data.applyFilters({ searchQuery: 'proj', viewAllProjects: true, showArchivedProjects: false });
      const projects = await data.getDetailsForProjects(0, 10);
      const projectPath = `/${detailSite.org}/${detailSite.site}/.da/translation/active/400`;
      expect(projects.map((project) => project.failedToLoad ?? project.title).sort())
        .to.deep.equal([`Error while loading project ${projectPath} - No answer`, 'Proj']);
    });

    it('sorts a project it could not load by its date', async function sortsFailed() {
      this.timeout(5000);
      installFetch(({ url }) => {
        if (url.endsWith('/')) {
          return json(['800', '700', '600'].map((id) => (
            { name: `${id}.json`, 'content-type': 'application/json', 'last-modified': '2026-10-06T00:00:00.000Z' }
          )));
        }
        if (url.endsWith('/700.json')) throw new Error('No answer');
        return json({ ...detailSite, title: `Proj ${url.split('/').pop()}`, langs: [] });
      });
      const data = await createProjectData({
        ...detailSite, currentUser: 'me', initialType: 'active', handleError: () => {},
      });
      await data.applyFilters({ searchQuery: 'proj', viewAllProjects: true, showArchivedProjects: false });
      const projects = await data.getDetailsForProjects(0, 10);
      expect(projects.map((project) => (project.failedToLoad ? 'failed' : project.title)))
        .to.deep.equal(['Proj 800.json', 'failed', 'Proj 600.json']);
    });

    it('treats a missing project folder as an empty list', async () => {
      installFetch(() => new Response('', { status: 404 }));
      const errors = [];
      const data = await createProjectData({
        org, site, currentUser: 'me', initialType: 'active', handleError: (e) => errors.push(e),
      });
      expect(calls[0].url).to.equal(`${base}/.da/translation/active/`);
      expect(errors).to.deep.equal([]);
      expect(data.getTotalCount()).to.equal(0);
    });

    it('lists projects newest first from the source bus', async () => {
      installFetch(({ url }) => (url.endsWith('/') ? json([
        { name: '100.json', 'content-type': 'application/json', 'last-modified': '2026-10-01T00:00:00.000Z' },
        { name: '200.json', 'content-type': 'application/json', 'last-modified': '2026-10-02T00:00:00.000Z' },
      ]) : json({ ...detailSite, title: 'Proj', langs: [] })));
      const data = await createProjectData({
        ...detailSite, currentUser: 'me', initialType: 'active', handleError: () => {},
      });
      expect(data.getTotalCount()).to.equal(2);
      calls.length = 0;
      await data.getDetailsForProjects(0, 1);
      const detailBase = `${AEM_API}/${detailSite.org}/sites/${detailSite.site}/source`;
      expect(calls.map((call) => call.url)).to.deep.equal([`${detailBase}/.da/translation/active/200.json`]);
    });

    it('still reports authorization errors', async () => {
      installFetch(() => new Response('', { status: 403 }));
      const errors = [];
      await createProjectData({
        org, site, currentUser: 'me', initialType: 'active', handleError: (e) => errors.push(e),
      });
      expect(errors[0].criticalError.status).to.equal(403);
    });
  });

  describe('dashboard when the site check fails', () => {
    it('reports a missing project folder as an error, as main does', async () => {
      const unreachable = makeSite({ pingFails: true });
      installFetch(() => new Response('', { status: 404 }));
      const errors = [];
      const data = await createProjectData({
        org: unreachable.org,
        site: unreachable.site,
        currentUser: 'me',
        initialType: 'active',
        handleError: (e) => errors.push(e),
      });
      expect(calls[0].url).to.equal(`${DA_ADMIN}/list/${unreachable.org}/${unreachable.site}/.da/translation/active`);
      expect(errors.map((e) => e.criticalError.status)).to.deep.equal([404]);
      expect(data.getTotalCount()).to.equal(0);
    });
  });

  describe('rollout', () => {
    it('reads the language source and writes each locale through the source bus', async () => {
      installFetch(({ method, url }) => {
        if (url.endsWith('.json')) return new Response('', { status: 404 });
        return method === 'GET' ? new Response(DOC, { status: 200 }) : new Response('', { status: 201 });
      });
      const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: {} };
      const result = await rolloutLang({
        org,
        site,
        title: 'Proj',
        options: { 'source.language': { location: '/en' }, 'rollout.conflict.behavior': 'overwrite' },
        lang,
        urls: [{ suppliedPath: '/en/page' }],
        actions: { requestUpdate: () => {} },
      });
      expect(result).to.deep.equal({});
      expect(lang.rollout.status).to.equal('complete');
      expect(calls.find((call) => call.method === 'GET' && call.url.endsWith('.html')).url)
        .to.equal(`${base}/en/page.html`);
      const write = calls.find((call) => call.method === 'POST');
      expect(write.url).to.equal(`${base}/en/us/page.html`);
      expect(await write.body.text()).to.include('<p>Hello</p>');
      await waitFor(() => calls.some((call) => call.url.includes('/.versions')));
      expect(calls.every((call) => call.url.startsWith(AEM_API))).to.equal(true);
    });

    it('names each source that got no answer after its retries', async () => {
      const realSetTimeout = window.setTimeout;
      const realNow = Date.now;
      let offset = 0;
      Date.now = () => realNow() + offset;
      window.setTimeout = (fn, ms = 0) => {
        offset += ms;
        return realSetTimeout(fn, 0);
      };
      installFetch(({ url }) => {
        if (url.endsWith('.json')) return new Response('', { status: 404 });
        throw new TypeError('Failed to fetch');
      });
      const lang = { name: 'English', location: '/en', locales: [{ code: '/en/us' }], rollout: {} };
      try {
        const result = await rolloutLang({
          org,
          site,
          title: 'Proj',
          options: { 'source.language': { location: '/en' }, 'rollout.conflict.behavior': 'overwrite' },
          lang,
          urls: [{ suppliedPath: '/en/page' }],
          actions: { requestUpdate: () => {} },
        });
        expect(result.errors.map(({ error }) => error)).to.deep.equal([
          `Error fetching content from /${org}/${site}/en/page.html - No answer from the AEM API. The site may be rate limited, try again in a few minutes.`,
        ]);
        expect(calls.filter(({ url }) => url.endsWith('/en/page.html'))).to.have.length(4);
      } finally {
        window.setTimeout = realSetTimeout;
        Date.now = realNow;
      }
    });
  });

  describe('translate', () => {
    it('fetches content to translate from the source bus without cache-control', async () => {
      installFetch(({ url }) => (url.endsWith('/.da/translate.json')
        ? json({ config: { data: [] } })
        : new Response(DOC, { status: 200 })));
      const { urls } = await getUrls(org, site, {}, '/en', '/en', [{ suppliedPath: '/en/page' }], true);
      expect(urls[0].content).to.equal(DOC);
      const contentCall = calls.find((call) => call.url === `${base}/en/page.html`);
      expect(contentCall).to.exist;
      expect(contentCall.headers['Cache-Control']).to.be.undefined;
    });

    it('marks each page it could not read and why', async () => {
      installFetch(({ url }) => {
        if (url.endsWith('/.da/translate.json')) return json({ config: { data: [] } });
        throw new Error('No answer');
      });
      const { urls } = await getUrls(org, site, {}, '/en', '/en', [{ suppliedPath: '/en/page' }], true);
      expect(urls[0].error).to.equal('Error fetching content from /en/page.html - No answer');
    });

    it('reads the schema of structured content from the source bus once', async () => {
      const doc = { metadata: { schemaName: 'app' }, data: { title: 'Hello' } };
      const schema = {
        type: 'object',
        properties: { data: { type: 'object', properties: { title: { type: 'string' } } } },
      };
      const schemaUrl = `${base}/.da/forms/schemas/app.json`;
      installFetch(({ url }) => {
        if (url.endsWith('/.da/translate.json')) return json({ config: { data: [] } });
        if (url === schemaUrl) return json(schema);
        return json(doc);
      });
      const paths = [{ suppliedPath: '/en/app.json' }, { suppliedPath: '/en/other.json' }];
      const { urls } = await getUrls(org, site, { connector: { dnt: { addDnt } } }, '/en', '/en', paths, true);
      expect(urls.map((url) => url.error)).to.deep.equal([undefined, undefined]);
      expect(calls.filter((call) => call.url === schemaUrl).length).to.equal(1);
      const html = urls[0].content.replace('>Hello<', '>Hallo<');
      const translated = await removeDnt({
        org, site, html, ext: 'json',
      });
      expect(JSON.parse(translated).data.title).to.equal('Hallo');
    });

    it('does not send structured content whose schema it cannot read', async () => {
      installFetch(({ url }) => {
        if (url.endsWith('/.da/translate.json')) return json({ config: { data: [] } });
        if (url.includes('/.da/forms/schemas/')) return new Response('', { status: 404 });
        return json({ metadata: { schemaName: 'app' }, data: { title: 'Hello' } });
      });
      const { urls } = await getUrls(org, site, { connector: { dnt: { addDnt } } }, '/en', '/en', [{ suppliedPath: '/en/app.json' }], true);
      expect(urls[0].error).to.equal('Error adding DNT to /app.json - Can\'t read the schema app (404).');
    });

    it('does not send structured content without a schema name', async () => {
      installFetch(({ url }) => {
        if (url.endsWith('/.da/translate.json')) return json({ config: { data: [] } });
        return json({ metadata: {}, data: { title: 'Hello' } });
      });
      const { urls } = await getUrls(org, site, { connector: { dnt: { addDnt } } }, '/en', '/en', [{ suppliedPath: '/en/app.json' }], true);
      expect(urls[0].error).to.equal('Error adding DNT to /app.json - It has no schemaName in its metadata.');
      expect(calls.some((call) => call.url.includes('/.da/forms/schemas/'))).to.equal(false);
    });

    it('counts copies saved with 201 as saved', async () => {
      installFetch(() => new Response('', { status: 201 }));
      const langs = [{ code: 'de', location: '/de' }];
      const urls = [{ suppliedPath: '/en/page', content: DOC }];
      await copySourceLangs(
        org,
        site,
        'Proj',
        { 'copy.conflict.behavior': 'overwrite', 'source.language': { location: '/en' } },
        langs,
        urls,
        [{ urls }],
      );
      expect(calls[0].url).to.equal(`${base}/de/page.html`);
      expect(langs[0].copy).to.deep.equal({ saved: 1, status: 'complete' });
      await waitFor(() => calls.some((call) => call.url.includes('/.versions')));
    });
  });

  describe('validate', () => {
    it('checks urls against the source bus', async () => {
      installFetch(() => new Response(DOC, { status: 200 }));
      const Validate = customElements.get('nx-loc-validate');
      const ctx = {
        _org: org,
        _site: site,
        findFragments: async () => {},
        requestUpdate: () => {},
      };
      const url = new URL(`https://main--${site}--${org}.aem.page/en/page`);
      await Validate.prototype.checkUrl.call(ctx, url);
      expect(calls[0].url).to.equal(`${base}/en/page.html`);
      expect(url.status).to.equal('ready');
    });

    it('marks a url it could not check and says why', async () => {
      installFetch(() => { throw new Error('No answer'); });
      const Validate = customElements.get('nx-loc-validate');
      const ctx = {
        _org: org,
        _site: site,
        findFragments: async () => {},
        requestUpdate: () => {},
      };
      const url = new URL(`https://main--${site}--${org}.aem.page/en/page`);
      await Validate.prototype.checkUrl.call(ctx, url);
      expect(url.status).to.equal('error - no answer');
      expect(url.daEdit.endsWith('/en/page')).to.equal(true);
      expect(ctx._message).to.deep.equal({ type: 'error', text: 'No answer' });
    });
  });

  describe('GLaaS translation metadata', () => {
    it('reads block schema and page metadata files from the source bus', async () => {
      installFetch(() => json({ data: [] }));
      await fetchBlockSchema(org, site, { reset: true });
      await fetchKeywordsFile(org, site, '/en/page.html');
      await waitFor(() => calls.length === 2);
      expect(calls[0].url).to.equal(`${base}/.da/block-schema.json`);
      expect(calls[1].url).to.equal(`${base}/en/page-keywords.json`);
    });
  });
});
