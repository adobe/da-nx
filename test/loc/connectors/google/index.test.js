import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  getPageErrors, getStatusAll, saveItems, sendAllLanguages,
} from '../../../../nx/blocks/loc/connectors/google/index.js';
import { DA_TRANSLATE } from '../../../../nx2/utils/utils.js';

// Dynamic-expression import (not a literal string) so @web/dev-server-import-maps
// does not rewrite this to ...?wds-import-map=0. See test/nx2/utils/api.test.js.
const imsPath = '../../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

let calls;
let origFetch;

function installFetch({ translated = '<p>merged</p>' } = {}) {
  calls = [];
  origFetch = window.fetch;
  window.fetch = async (url, opts = {}) => {
    calls.push({
      url: url.toString(),
      method: opts.method,
      headers: opts.headers || {},
      body: opts.body,
    });
    return new Response(JSON.stringify({ translated }), { status: 200 });
  };
}

function restoreFetch() {
  if (origFetch) window.fetch = origFetch;
  origFetch = null;
}

describe('google connector - sendAllLanguages', () => {
  beforeEach(() => {
    resetMockIms();
    installFetch();
  });

  afterEach(() => {
    restoreFetch();
  });

  it('sends translation requests to the org/site-scoped /translate/google endpoint with an IMS bearer token', async () => {
    const org = 'acme';
    const site = 'site1';
    const langs = [{ name: 'French', code: 'fr-FR', location: '/fr' }];
    const langsWithUrls = [{
      code: 'fr-FR',
      urls: [{ suppliedPath: '/page', content: '<p>hi</p>' }],
    }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, langs, langsWithUrls, options: {}, actions,
    });

    expect(calls).to.have.lengthOf(1);
    expect(calls[0].url).to.equal(`${DA_TRANSLATE}/translate/google/${org}/${site}`);
    expect(calls[0].method).to.equal('POST');
    expect(calls[0].headers.Authorization).to.equal('Bearer test-token');
    expect(calls[0].body.get('fromlang')).to.equal('en');
    expect(calls[0].body.get('tolang')).to.equal('fr-FR');

    expect(langs[0].translation.status).to.equal('translated');
  });

  it('does not call the translate endpoint when there is no IMS session', async () => {
    setMockIms({ anonymous: true });

    const org = 'acme';
    const site = 'site1';
    const langs = [{ name: 'French', code: 'fr-FR', location: '/fr' }];
    const langsWithUrls = [{
      code: 'fr-FR',
      urls: [{ suppliedPath: '/page', content: '<p>hi</p>' }],
    }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, langs, langsWithUrls, options: {}, actions,
    });

    expect(calls).to.have.lengthOf(0);
  });
});

describe('google connector - partial failures', () => {
  let translateCalls;

  const translatedHtml = (text) => `<body><main><p>${text}</p></main></body>`;

  // A page whose content includes FAIL gets a 500, REJECT a network error.
  function installTranslateFetch() {
    translateCalls = [];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const data = opts.body?.get?.('data') || '';
      translateCalls.push(data);
      if (data.includes('REJECT')) throw new TypeError('Failed to fetch');
      if (data.includes('FAIL')) return new Response('', { status: 500 });
      return new Response(JSON.stringify({ translated: translatedHtml(data) }), { status: 200 });
    };
  }

  const project = { org: 'org', site: 'site', path: '/org/site/.da/translation/active/project' };
  const makeLangsWithUrls = (contents) => [{
    code: 'fr',
    urls: contents.map((content, idx) => ({ suppliedPath: `/page-${idx}`, content })),
  }];

  const actions = { sendMessage: () => {}, saveState: async () => {} };
  const savedTo = (saveFn) => saveFn.args.map(([url]) => url.destination);
  const saveFn = () => sinon.stub().callsFake(async (url) => { url.status = 'success'; });

  beforeEach(() => {
    resetMockIms();
    installTranslateFetch();
  });

  afterEach(() => {
    restoreFetch();
  });

  ['FAIL', 'REJECT'].forEach((marker) => {
    it(`does not count a page whose translation fails (${marker})`, async () => {
      const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
      const langsWithUrls = makeLangsWithUrls(['<p>one</p>', `<p>${marker}</p>`, '<p>three</p>']);

      await sendAllLanguages({
        ...project, langs, langsWithUrls, options: {}, actions,
      });

      expect(langs[0].translation).to.deep.include({ sent: 3, translated: 2 });
      const errors = getPageErrors({ ...project, langs });
      expect(errors).to.have.length(1);
      expect(errors[0].error).to.include('/page-1');

      const save = saveFn();
      const saved = await saveItems({ ...project, lang: langs[0], saveFn: save });
      expect(savedTo(save)).to.deep.equal(['/org/site/fr/page-0.html', '/org/site/fr/page-2.html']);
      expect(saved.find((url) => url.suppliedPath === '/page-1').status).to.equal('error');
    });
  });

  it('includes the HTTP status in the error', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const langsWithUrls = makeLangsWithUrls(['<p>FAIL</p>']);

    await sendAllLanguages({
      ...project, langs, langsWithUrls, options: {}, actions,
    });

    expect(getPageErrors({ ...project, langs })[0].error).to.include('500');
  });

  it('reports every page as translated when all succeed', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const langsWithUrls = makeLangsWithUrls(['<p>one</p>', '<p>two</p>', '<p>three</p>']);

    await sendAllLanguages({
      ...project, langs, langsWithUrls, options: {}, actions,
    });

    expect(getPageErrors({ ...project, langs })).to.deep.equal([]);
    expect(langs[0].translation).to.deep.equal({ sent: 3, translated: 3, status: 'translated' });
  });

  it('retries only the failed pages on get status and then saves only those', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const langsWithUrls = makeLangsWithUrls(['<p>one</p>', '<p>FAIL two</p>', '<p>three</p>']);
    await sendAllLanguages({
      ...project, langs, langsWithUrls, options: {}, actions,
    });
    await saveItems({ ...project, lang: langs[0], saveFn: saveFn() });
    langs[0].translation.status = 'error';

    window.fetch = async (url, opts = {}) => {
      const data = opts.body.get('data');
      translateCalls.push(data);
      return new Response(JSON.stringify({ translated: translatedHtml(data) }), { status: 200 });
    };
    translateCalls = [];

    await getStatusAll({ ...project, langs });

    expect(translateCalls).to.have.length(1);
    expect(translateCalls[0]).to.include('FAIL two');
    expect(langs[0].translation).to.deep.include({ translated: 3, status: 'translated' });

    const retrySave = saveFn();
    await saveItems({ ...project, lang: langs[0], saveFn: retrySave });
    expect(savedTo(retrySave)).to.deep.equal(['/org/site/fr/page-1.html']);
    expect(getPageErrors({ ...project, langs })).to.deep.equal([]);
  });

  it('re-saves a translated page whose save failed without translating it again', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const langsWithUrls = makeLangsWithUrls(['<p>one</p>', '<p>two</p>']);
    await sendAllLanguages({
      ...project, langs, langsWithUrls, options: {}, actions,
    });
    const failingSave = sinon.stub().callsFake(async (url) => {
      const ok = !url.destination.endsWith('page-1.html');
      url.status = ok ? 'success' : 'error';
      if (!ok) url.error = `${url.destination}: Save failed (500)`;
    });
    await saveItems({ ...project, lang: langs[0], saveFn: failingSave });
    langs[0].translation.status = 'error';
    translateCalls = [];

    await getStatusAll({ ...project, langs });

    expect(translateCalls).to.have.length(0);

    const retrySave = saveFn();
    await saveItems({ ...project, lang: langs[0], saveFn: retrySave });
    expect(savedTo(retrySave)).to.deep.equal(['/org/site/fr/page-1.html']);
    expect(getPageErrors({ ...project, langs })).to.deep.equal([]);
  });

  it('leaves a failed save out of the page errors', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const langsWithUrls = makeLangsWithUrls(['<p>one</p>', '<p>two</p>']);
    await sendAllLanguages({
      ...project, langs, langsWithUrls, options: {}, actions,
    });
    const failingSave = sinon.stub().callsFake(async (url) => {
      const ok = !url.destination.endsWith('page-1.html');
      url.status = ok ? 'success' : 'error';
      if (!ok) url.error = `${url.destination}: Save failed (500)`;
    });
    await saveItems({ ...project, lang: langs[0], saveFn: failingSave });

    expect(getPageErrors({ ...project, langs })).to.deep.equal([]);
  });

  it('retries after rollout saves a copy of the project languages', async () => {
    const langs = [{ name: 'French', code: 'fr', location: '/fr' }];
    const conf = {
      org: 'org', site: 'site', path: '/org/site/.da/translation/active/project', langs,
    };
    const langsWithUrls = makeLangsWithUrls(['<p>FAIL</p>']);
    await sendAllLanguages({ ...conf, langsWithUrls, options: {}, actions });
    langs[0].translation.status = 'error';
    const updated = { ...langs[0] };
    window.fetch = async () => new Response(JSON.stringify({ translated: '<p>Bonjour</p>' }));

    await getStatusAll({ ...conf, langs: [updated] });

    expect(updated.translation).to.include({ translated: 1, status: 'translated' });
    const save = saveFn();
    await saveItems({ ...conf, lang: updated, saveFn: save });
    expect(savedTo(save)).to.deep.equal(['/org/site/fr/page-0.html']);
  });

  it('saves each language from its own translations', async () => {
    const langs = [
      { name: 'French', code: 'fr', location: '/fr' },
      { name: 'German', code: 'de', location: '/de' },
    ];
    const [{ urls }] = makeLangsWithUrls(['<p>one</p>']);
    await sendAllLanguages({
      ...project, langs, langsWithUrls: [{ code: 'fr', urls }, { code: 'de', urls }], options: {}, actions,
    });

    const save = saveFn();
    await saveItems({ ...project, lang: langs[1], saveFn: save });

    expect(savedTo(save)).to.deep.equal(['/org/site/de/page-0.html']);
  });

  const sendTwoLanguages = async (saveState) => {
    const langs = [
      { name: 'French', code: 'fr', location: '/fr' },
      { name: 'German', code: 'de', location: '/de' },
    ];
    const [{ urls }] = makeLangsWithUrls(['<p>one</p>']);
    let error;
    try {
      await sendAllLanguages({
        ...project,
        langs,
        langsWithUrls: langs.map(({ code }) => ({ code, urls })),
        options: {},
        actions: { ...actions, saveState },
      });
    } catch (e) {
      error = e;
    }
    return { error, statuses: langs.map(({ translation }) => translation?.status) };
  };

  it('sends the remaining languages after a failed project save', async () => {
    const saveState = sinon.stub().resolves();
    saveState.onFirstCall().rejects(new Error('Save failed (500)'));

    const { error, statuses } = await sendTwoLanguages(saveState);

    expect(statuses).to.deep.equal(['translated', 'translated']);
    expect(error).to.equal(undefined);
  });

  it('reports a failed project save that no later save makes up for', async () => {
    const { error, statuses } = await sendTwoLanguages(sinon.stub().rejects(new Error('Save failed (500)')));

    expect(statuses).to.deep.equal(['translated', 'translated']);
    expect(error.message).to.equal('Save failed (500)');
  });

  it('does not reuse results from another project with the same language', async () => {
    const lang = { name: 'French', code: 'fr', location: '/fr' };
    const otherLang = { ...lang };
    const conf = {
      org: 'org', langsWithUrls: makeLangsWithUrls(['<p>one</p>']), options: {}, actions,
    };
    const other = '/org/site/.da/translation/active/other';
    await sendAllLanguages({
      ...conf, site: 'site', path: other, langs: [otherLang], langsWithUrls: makeLangsWithUrls(['<p>other</p>']),
    });
    await sendAllLanguages({
      ...conf, site: 'site', path: '/org/site/.da/translation/active/project', langs: [lang],
    });

    const save = saveFn();
    await saveItems({ ...project, path: other, lang: otherLang, saveFn: save });

    expect(savedTo(save)).to.deep.equal(['/org/site/fr/page-0.html']);
    expect(save.firstCall.args[0].sourceContent).to.include('other');
  });

  const noResultsMessage = 'This tab no longer has the Google results for these pages. Duplicate the project on the Dashboard to translate them again.';
  const reloaded = { ...project, path: '/org/site/.da/translation/active/reloaded' };

  ['translated', 'error'].forEach((status) => {
    it(`says how to go on when this tab has no results (${status})`, async () => {
      const langs = [{
        name: 'French', code: 'fr', location: '/fr', translation: { sent: 1, translated: 1, status },
      }];

      const result = await getStatusAll({ ...reloaded, langs });

      expect(result).to.deep.equal({ message: { text: noResultsMessage, type: 'error' } });
      expect(langs[0].translation.status).to.equal('error');
      expect(translateCalls).to.have.length(0);
    });
  });

  it('returns every page as an error when this tab has no results to save', async () => {
    const lang = { name: 'French', code: 'fr', location: '/fr' };
    const save = saveFn();

    const saved = await saveItems({
      ...reloaded, lang, urls: [{ suppliedPath: '/page-0' }], saveFn: save,
    });

    expect(save.called).to.equal(false);
    expect(saved).to.deep.equal([{ suppliedPath: '/page-0', status: 'error', error: noResultsMessage }]);
  });

  it('saves translated pages to the snapshot, not to the site', async () => {
    const lang = { name: 'French', code: 'fr', location: '/fr' };
    await sendAllLanguages({
      ...project,
      snapshot: 'summer',
      langs: [lang],
      langsWithUrls: makeLangsWithUrls(['<p>one</p>']),
      options: {},
      actions,
    });

    const save = saveFn();
    await saveItems({ ...project, lang, saveFn: save });

    expect(savedTo(save)).to.deep.equal(['/org/site/.snapshots/summer/fr/page-0.html']);
  });
});
