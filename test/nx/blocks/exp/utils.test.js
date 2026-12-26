import { expect } from '@esm-bundle/chai';
import { HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import { deleteExperiment, getIsAllowed, saveDetails } from '../../../../nx/blocks/exp/utils.js';
import {
  AEM_API, DA_ADMIN, calls, installFetch, makeSite, restoreFetch,
} from '../../../loc/hlx6/mock-fetch.js';

const PAGE = `<body>
  <header></header>
  <main>
    <div>
      <p>Before <strong>bold</strong> <a href="/a?b=1&amp;c=2">link</a></p>
      <picture><img src="./media_123.png" alt="A"></picture>
      <div class="metadata">
        <div><div>title</div><div>My page</div></div>
        <div><div>experiment</div><div>old</div></div>
      </div>
    </div>
  </main>
  <footer></footer>
</body>`;

const respond = ({ method, url }) => {
  if (method === 'GET') return new Response(PAGE, { status: 200 });
  const status = /versions/.test(url) ? 201 : 200;
  return new Response('{}', { status });
};

const respondWith = (matches, response) => (call) => (matches(call) ? response() : respond(call));

const isVersion = ({ url }) => /\/\.versions|\/versionsource\//.test(url);

const setPage = (opts, path = '/en/page') => {
  const { org, site } = makeSite(opts);
  return {
    page: { url: `https://main--${site}--${org}.aem.page${path}` },
    hlx6: `${AEM_API}/${org}/sites/${site}`,
    da: (api) => `${DA_ADMIN}/${api}/${org}/${site}`,
    admin: (api) => `${HLX_ADMIN}/${api}/${org}/${site}/main`,
  };
};

const getDetails = (page, status = 'active') => ({
  name: 'my-test',
  type: 'ab',
  goal: 'conversion',
  status,
  startDate: '',
  endDate: '',
  variants: [{ url: page.url }, { url: `${page.url}-b` }],
});

const requests = () => calls.map(({ method, url }) => `${method} ${url}`);

describe('Experimentation calls', () => {
  let statuses;
  const setStatus = (text, type) => { statuses.push(type ? `${type}: ${text}` : text); };

  beforeEach(() => { statuses = []; });

  afterEach(() => restoreFetch());

  describe('on a Helix 6 site', () => {
    it('checks the page on the source bus', async () => {
      installFetch();
      const { page, hlx6 } = setPage({ hlx6: true });
      expect(await getIsAllowed(page)).to.deep.equal({ ok: true });
      expect(requests()).to.deep.equal([`HEAD ${hlx6}/source/en/page.html`]);
    });

    it('reads, saves, previews, publishes and versions through the AEM API', async () => {
      installFetch(respond);
      const { page, hlx6 } = setPage({ hlx6: true });
      const result = await saveDetails(page, getDetails(page), setStatus);
      expect(result).to.deep.equal({ status: 'ok' });
      expect(requests()).to.deep.equal([
        `GET ${hlx6}/source/en/page.html`,
        `POST ${hlx6}/source/en/page.html`,
        `POST ${hlx6}/preview/en/page`,
        `POST ${hlx6}/live/en/page`,
        `POST ${hlx6}/source/en/page.html/.versions?comment=EXP%3A+my-test`,
      ]);
      expect(calls.map(({ headers }) => headers.Authorization)).to.deep.equal(Array(5).fill('Bearer test-token'));
      expect(statuses.at(-1)).to.equal(undefined);
    });

    it('saves and versions the index page of a folder', async () => {
      installFetch(respond);
      const { page, hlx6 } = setPage({ hlx6: true }, '/en/');
      await saveDetails(page, getDetails(page), setStatus);
      expect(calls[1].url).to.equal(`${hlx6}/source/en/index.html`);
      expect(calls[4].url).to.equal(`${hlx6}/source/en/index.html/.versions?comment=EXP%3A+my-test`);
    });

    it('only previews a draft', async () => {
      installFetch(respond);
      const { page, hlx6 } = setPage({ hlx6: true });
      const result = await saveDetails(page, getDetails(page, 'draft'), setStatus);
      expect(result).to.deep.equal({ status: 'ok' });
      expect(requests().slice(2)).to.deep.equal([`POST ${hlx6}/preview/en/page`]);
    });

    it('deletes an active experiment through the AEM API', async () => {
      installFetch(respond);
      const { page, hlx6 } = setPage({ hlx6: true });
      const result = await deleteExperiment(page, getDetails(page), setStatus, true);
      expect(result).to.deep.equal({ status: 'ok' });
      expect(calls.length).to.equal(5);
      expect(requests().every((request) => request.includes(` ${hlx6}/`))).to.equal(true);
      expect(calls[1].body).to.contain('<div>title</div>');
      expect(calls[1].body).not.to.contain('<div>experiment</div>');
    });
  });

  describe('on a legacy DA site', () => {
    [
      { title: 'uses the legacy admin hosts', opts: {} },
      { title: 'uses the legacy admin hosts when the site check fails', opts: { pingFails: true } },
    ].forEach(({ title, opts }) => {
      it(title, async () => {
        installFetch(respond);
        const { page, da, admin } = setPage(opts);
        expect(await getIsAllowed(page)).to.deep.equal({ ok: true });
        const result = await saveDetails(page, getDetails(page), setStatus);
        expect(result).to.deep.equal({ status: 'ok' });
        expect(requests()).to.deep.equal([
          `HEAD ${da('source')}/en/page.html`,
          `GET ${da('source')}/en/page.html`,
          `POST ${da('source')}/en/page.html`,
          `POST ${admin('preview')}/en/page`,
          `POST ${admin('live')}/en/page`,
          `POST ${da('versionsource')}/en/page.html`,
        ]);
        expect(calls.map(({ headers }) => headers)).to.deep.equal(Array(6).fill({ Authorization: 'Bearer test-token' }));
        expect(calls[5].body).to.equal('{"label":"EXP: my-test"}');
      });
    });
  });

  it('sends the same HTML to both stores', async () => {
    installFetch(respond);
    const helix6 = setPage({ hlx6: true });
    const legacy = setPage();
    const details = getDetails({ url: 'https://main--site--org.aem.page/en/page' });
    await saveDetails(helix6.page, details, setStatus);
    await saveDetails(legacy.page, details, setStatus);
    const [saved, legacySaved] = calls.filter(({ method, url }) => method === 'POST' && url.endsWith('/page.html'));
    const legacyFile = legacySaved.body.get('data');
    expect(saved.headers['Content-Type']).to.equal('text/html');
    expect(legacyFile.type).to.equal('text/html');
    expect(saved.body).to.equal(await legacyFile.text());
    expect(saved.body).to.contain('<div>experiment</div><div>my-test</div>');
    expect(saved.body).to.contain('<div>title</div><div>My page</div>');
    expect(saved.body).not.to.contain('<div>old</div>');
  });

  [{ hlx6: true }, { hlx6: false }].forEach((opts) => {
    describe(`errors on a ${opts.hlx6 ? 'Helix 6' : 'legacy DA'} site`, () => {
      const save = async (respondTo) => {
        installFetch(respondTo);
        const { page } = setPage(opts);
        return saveDetails(page, getDetails(page), setStatus);
      };

      const remove = async (respondTo) => {
        installFetch(respondTo);
        const { page } = setPage(opts);
        return deleteExperiment(page, getDetails(page), setStatus, true);
      };

      it('are shown when the version is not saved', async () => {
        const result = await save(respondWith(isVersion, () => new Response('', { status: 410 })));
        expect(result).to.deep.equal({ status: 'published' });
        expect(statuses.at(-1)).to.equal('error: Published, but there was an error creating the version. Reload the page.');
      });

      it('are shown when the version request fails', async () => {
        const result = await save(respondWith(isVersion, () => { throw new TypeError('Failed to fetch'); }));
        expect(result).to.deep.equal({ status: 'published' });
        expect(statuses.at(-1)).to.equal('error: Published, but there was an error creating the version. Reload the page.');
      });

      const isRead = ({ method }) => method === 'GET';
      const readFailures = [
        { title: 'answers 500', response: () => new Response('', { status: 500 }) },
        { title: 'answers 403', response: () => new Response('', { status: 403 }) },
        { title: 'throws', response: () => { throw new TypeError('Failed to fetch'); } },
      ];

      readFailures.forEach(({ title, response }) => {
        it(`are shown when reading the page ${title}, and nothing is saved`, async () => {
          const result = await save(respondWith(isRead, response));
          expect(result).to.equal(null);
          expect(statuses.at(-1)).to.equal('error: Error reading from Experience Workspace.');
          expect(calls.length).to.equal(1);
        });

        it(`are shown when deleting and reading the page ${title}, and nothing is saved`, async () => {
          const result = await remove(respondWith(isRead, response));
          expect(result).to.equal(null);
          expect(statuses.at(-1)).to.equal('error: Error reading from Experience Workspace.');
          expect(calls.length).to.equal(1);
        });
      });

      it('are not shown for a page that does not exist yet', async () => {
        const result = await save(respondWith(isRead, () => new Response('', { status: 404 })));
        expect(result).to.deep.equal({ status: 'ok' });
        expect(calls.length).to.equal(5);
      });

      it('are shown when the page is not saved after a delete, and nothing is previewed', async () => {
        const isSave = ({ method, url }) => method === 'POST' && url.endsWith('/page.html');
        const result = await remove(respondWith(isSave, () => new Response('', { status: 403 })));
        expect(result).to.equal(null);
        expect(statuses.at(-1)).to.equal('error: Error saving to Experience Workspace.');
        expect(calls.length).to.equal(2);
      });

      it('are shown when the page is not saved, and nothing is previewed', async () => {
        const isSave = ({ method, url }) => method === 'POST' && url.endsWith('/page.html');
        const result = await save(respondWith(isSave, () => new Response('', { status: 403 })));
        expect(result).to.equal(null);
        expect(statuses.at(-1)).to.equal('error: Error saving to Experience Workspace.');
        expect(calls.length).to.equal(2);
      });

      it('are shown when the preview fails, and nothing is published', async () => {
        const isPreview = ({ url }) => url.includes('/preview/');
        const result = await save(respondWith(isPreview, () => new Response('', { status: 403 })));
        expect(result).to.equal(null);
        expect(statuses.at(-1)).to.equal('error: Error previewing doc.');
        expect(calls.length).to.equal(3);
      });
    });
  });
});
