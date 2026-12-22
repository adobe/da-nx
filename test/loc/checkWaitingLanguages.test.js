import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setImsDetails } from '../../nx/utils/daFetch.js';
import { checkWaitingLanguages } from '../../nx/blocks/loc/views/translate/index.js';
import { clearConfigCache } from '../../nx/blocks/loc/utils/utils.js';

const SOURCE = { name: 'English', code: 'en-US', location: '/en' };
const FRENCH = { name: 'French', code: 'fr-FR', location: '/fr' };
const URLS = [{ suppliedPath: '/en/page' }];

function makeConf({ sourceLanguage = SOURCE, sendAllLanguages } = {}) {
  const sendMessage = sinon.spy();
  const saveState = sinon.stub().resolves();
  const lang = {
    name: 'French Canada',
    code: 'fr-CA',
    waitingFor: FRENCH,
    translation: { status: 'waiting' },
  };
  const french = { ...FRENCH, translation: { saved: 1 } };
  const options = { service: { orderIds: {} } };
  if (sourceLanguage) options['source.language'] = sourceLanguage;

  const connector = {
    dnt: { addDnt: async (content) => content },
    sendAllLanguages: sinon.stub().callsFake(sendAllLanguages),
  };
  const conf = {
    org: 'org',
    site: 'site',
    options,
    langs: [french, lang],
    urls: URLS,
    actions: { sendMessage, saveState },
  };
  return { conf, connector, lang, sendMessage, saveState };
}

describe('checkWaitingLanguages', () => {
  let originalFetch;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    window.location.hash = '#/org/site';
    globalThis.fetch = sinon.stub().callsFake(async (url) => {
      const body = String(url).includes('/.da/translate')
        ? { config: { data: [] } }
        : '<p>hello</p>';
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => body,
        text: async () => body,
      };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('submits a ready dependent language with its own source language', async () => {
    const { conf, connector, lang } = makeConf({
      sendAllLanguages: async ({ langs }) => { langs[0].translation.status = 'created'; },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    const sent = connector.sendAllLanguages.firstCall.args[0];
    expect(sent.options['source.language']).to.equal(FRENCH);
    expect(lang.translation.status).to.equal('created');
    expect(lang.waitingFor).to.equal(undefined);
  });

  it('restores waiting and keeps the error when the connector reports one', async () => {
    const { conf, connector, lang, sendMessage } = makeConf({
      sendAllLanguages: async ({ actions }) => {
        actions.sendMessage({ text: 'Unsupported code', type: 'error' });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(sendMessage.calledWithMatch({ type: 'error', text: 'Unsupported code' })).to.equal(true);
  });

  it('restores waiting when a Lionbridge upload fails', async () => {
    sessionStorage.clear();
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/integrations/lionbridge/login')) return json({ access_token: 't', expires_in: 3600 });
      if (u.includes('/sourcefiles')) return new Response('', { status: 500 });
      if (u.endsWith('/jobs') && opts.method === 'POST') return json({ jobId: 'job-1' }, 201);
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang, sendMessage } = makeConf();
    conf.service = {
      org: 'org', site: 'lb-retry', env: 'prod', apiEndpoint: 'https://lb.example.com/v2', providerId: 'p',
    };
    const lionbridge = await import('../../nx/blocks/loc/connectors/lionbridge/index.js');

    await checkWaitingLanguages(conf, lionbridge, URLS, '/en');

    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(sendMessage.calledWithMatch({ type: 'error', text: sinon.match('Error uploading') })).to.equal(true);
  });

  it('does not retry a Trados project that started after a partial upload', async () => {
    sessionStorage.clear();
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    let projectPosts = 0;
    let uploads = 0;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = decodeURIComponent(String(url));
      if (u.includes('/integrations/trados/login')) return json({ access_token: 't', expires_in: 3600 });
      if (u.includes('/custom-field-definitions')) return json({ items: [] });
      if (u.endsWith('/projects') && opts.method === 'POST') {
        projectPosts += 1;
        return json({ id: `proj-${projectPosts}` });
      }
      if (u.includes('/source-files')) {
        uploads += 1;
        return uploads === 1 ? json({ id: 'sf-1' }) : new Response('', { status: 404 });
      }
      if (u.includes('/start')) return new Response('', { status: 202 });
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang, sendMessage } = makeConf();
    lang['trados location'] = 'loc-1';
    lang['trados project template'] = 'tmpl-1';
    conf.service = {
      org: 'org', site: 'trados-partial', env: 'prod', tenantId: 't-1', apiEndpoint: 'https://trados.example.com',
    };
    const urls = [{ suppliedPath: '/en/page' }, { suppliedPath: '/en/other' }];
    conf.urls = urls;
    conf.langs[0].translation.saved = urls.length;
    const trados = await import('../../nx/blocks/loc/connectors/trados/index.js');

    await checkWaitingLanguages(conf, trados, urls, '/en');
    await checkWaitingLanguages(conf, trados, urls, '/en');

    expect(projectPosts).to.equal(1);
    expect(lang.translation.status).to.equal('error');
    expect(lang.translation.submissionFailed).to.equal(true);
    expect(lang.waitingFor).to.equal(undefined);
    expect(sendMessage.calledWithMatch({ type: 'error', text: sinon.match('Error uploading') })).to.equal(true);
  });

  it('does not retry a Trados project whose start may have succeeded', async () => {
    sessionStorage.clear();
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    let projectPosts = 0;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = decodeURIComponent(String(url));
      if (u.includes('/integrations/trados/login')) return json({ access_token: 't', expires_in: 3600 });
      if (u.includes('/custom-field-definitions')) return json({ items: [] });
      if (u.endsWith('/projects') && opts.method === 'POST') {
        projectPosts += 1;
        return json({ id: `proj-${projectPosts}` });
      }
      if (u.includes('/source-files')) return json({ id: 'sf-1' });
      if (u.includes('/start')) throw new TypeError('Failed to fetch');
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang } = makeConf();
    lang['trados location'] = 'loc-1';
    lang['trados project template'] = 'tmpl-1';
    conf.service = {
      org: 'org', site: 'trados-start-uncertain', env: 'prod', tenantId: 't-1', apiEndpoint: 'https://trados.example.com',
    };
    const urls = [{ suppliedPath: '/en/page' }];
    conf.urls = urls;
    conf.langs[0].translation.saved = urls.length;
    const trados = await import('../../nx/blocks/loc/connectors/trados/index.js');

    await checkWaitingLanguages(conf, trados, urls, '/en');
    await checkWaitingLanguages(conf, trados, urls, '/en');

    expect(projectPosts).to.equal(1);
    expect(lang.translation.projectId).to.equal('proj-1');
    expect(lang.translation.submissionFailed).to.equal(true);
    expect(lang.waitingFor).to.equal(undefined);
  });

  it('does not resubmit a language the connector already created', async () => {
    const { conf, connector, lang } = makeConf({
      sendAllLanguages: async ({ langs, actions }) => {
        langs[0].translation.status = 'created';
        actions.sendMessage({ text: 'Partial warning', type: 'error' });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(lang.translation.status).to.equal('created');
    expect(lang.waitingFor).to.equal(undefined);
  });

  it('keeps a terminal connector failure instead of resubmitting it', async () => {
    const { conf, connector, lang } = makeConf({
      sendAllLanguages: async ({ langs, actions }) => {
        langs[0].translation.status = 'error';
        langs[0].translation.submissionFailed = true;
        actions.sendMessage({ text: 'Submission failed', type: 'error' });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');
    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(lang.translation.status).to.equal('error');
    expect(lang.waitingFor).to.equal(undefined);
    expect(connector.sendAllLanguages.callCount).to.equal(1);
  });

  it('restores waiting and reports an error when the connector throws', async () => {
    const { conf, connector, lang, sendMessage } = makeConf({
      sendAllLanguages: async () => { throw new Error('boom'); },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(sendMessage.calledWithMatch({ type: 'error', text: 'Unable to submit French Canada: boom' })).to.equal(true);
  });

  it('keeps waiting and names each page it could not read', async () => {
    const { conf, connector, lang, sendMessage } = makeConf();
    globalThis.fetch = sinon.stub().callsFake(async (url) => {
      if (!String(url).includes('/.da/translate')) throw new Error('No answer');
      const body = { config: { data: [] } };
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => body,
        text: async () => body,
      };
    });

    const result = await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(connector.sendAllLanguages.called).to.equal(false);
    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(result.errors).to.deep.equal([
      { error: 'French Canada is waiting on French: Error fetching content from /fr/page.html - No answer' },
    ]);
    expect(sendMessage.called).to.equal(false);
  });

  it('keeps waiting when the translate config cannot be read', async () => {
    const { conf, connector, lang, sendMessage } = makeConf();
    clearConfigCache();
    globalThis.fetch = sinon.stub().callsFake(async (url) => {
      if (String(url).includes('/.da/translate')) throw new TypeError('Failed to fetch');
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => '<p>hello</p>',
      };
    });

    const result = await checkWaitingLanguages(conf, connector, URLS, '/en');
    clearConfigCache();

    expect(connector.sendAllLanguages.called).to.equal(false);
    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(result.errors).to.deep.equal([
      { error: 'French Canada is waiting on French: Failed to fetch' },
    ]);
    expect(sendMessage.called).to.equal(false);
  });

  it('does not persist the source language override', async () => {
    const { conf, connector, saveState } = makeConf({
      sendAllLanguages: async ({ options, actions }) => {
        await actions.saveState({ options });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(saveState.firstCall.args[0].options['source.language']).to.equal(SOURCE);
  });

  it('drops the override when the project has no source language', async () => {
    const { conf, connector, saveState } = makeConf({
      sourceLanguage: null,
      sendAllLanguages: async ({ options, actions }) => {
        await actions.saveState({ options });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS);

    expect(saveState.firstCall.args[0].options).to.not.have.property('source.language');
  });

  it('passes save options through to the host save', async () => {
    const { conf, connector, saveState } = makeConf({
      sendAllLanguages: async ({ options, actions }) => {
        await actions.saveState({ options }, { waitForSave: true });
        await actions.saveState(undefined, { waitForSave: true });
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(saveState.firstCall.args[1]).to.deep.equal({ waitForSave: true });
    expect(saveState.secondCall.args[1]).to.deep.equal({ waitForSave: true });
  });

  it('sends a dependent language from the snapshot with its own urls', async () => {
    const { conf, connector } = makeConf({ sendAllLanguages: async () => {} });
    conf.snapshot = 'summer';

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    const reads = globalThis.fetch.args.map(([url]) => String(url)).filter((url) => url.includes('/page'));
    expect(reads).to.have.lengthOf(1);
    expect(reads[0]).to.include('/org/site/.snapshots/summer/fr/page.html');
    const sent = connector.sendAllLanguages.firstCall.args[0];
    expect(sent.langsWithUrls).to.have.lengthOf(1);
    expect(sent.langsWithUrls[0].code).to.equal('fr-CA');
    expect(sent.langsWithUrls[0].urls.map((url) => url.content)).to.deep.equal(['<p>hello</p>']);
  });
});

/**
 * Stubs da-admin: empty translate config, and every source page returns `content`.
 * @param {string} content - Source page HTML.
 * @returns {sinon.SinonStub} The fetch stub.
 */
function stubSourceFetch(content) {
  return sinon.stub().callsFake(async (url) => {
    if (url.includes('/.da/translate')) {
      const json = async () => ({ config: { data: [] } });
      return { ok: true, status: 200, headers: new Headers(), json };
    }
    return { ok: true, status: 200, headers: new Headers(), text: async () => content };
  });
}

/**
 * Builds a conf with a saved Spanish source and a Catalan language waiting on it.
 * @returns {{ conf: Object, catalan: Object }} The conf and the waiting language.
 */
function makeDependentConf() {
  const spanish = { name: 'Spanish', code: 'es', location: '/es', translation: { status: 'complete', saved: 1 } };
  const catalan = {
    name: 'Catalan',
    code: 'ca',
    location: '/ca',
    waitingFor: { name: 'Spanish', code: 'es', location: '/es' },
    translation: { status: 'waiting' },
  };
  const urls = [{ suppliedPath: '/en/page' }];
  const conf = {
    org: 'org',
    site: 'site',
    urls,
    langs: [spanish, catalan],
    options: {},
    sourceLocations: ['/en'],
    actions: { sendMessage: sinon.spy(), saveState: sinon.stub().resolves() },
  };
  return { conf, catalan };
}

/**
 * Builds a connector stub that passes content through DNT.
 * @returns {Object} The connector.
 */
function makeDntConnector() {
  return {
    dnt: { addDnt: async (content) => content },
    sendAllLanguages: sinon.stub().resolves(),
  };
}

describe('checkWaitingLanguages - source page checks', () => {
  let originalFetch;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    window.location.hash = '#/org/site';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  it('sends a waiting language once its source language is saved', async () => {
    globalThis.fetch = stubSourceFetch('<p>hola</p>');
    const { conf, catalan } = makeDependentConf();
    const connector = makeDntConnector();

    const { errors } = await checkWaitingLanguages(conf, connector, conf.urls, '/en');

    expect(errors).to.deep.equal([]);
    expect(connector.sendAllLanguages.calledOnce).to.be.true;
    const [sent] = connector.sendAllLanguages.firstCall.args;
    expect(sent.langs).to.deep.equal([catalan]);
    expect(sent.options['source.language']).to.include({ code: 'es' });
    expect(sent.urls[0].content).to.equal('<p>hola</p>');
    expect(catalan.translation.status).to.equal('not started');
    expect(catalan.waitingFor).to.be.undefined;
  });

  [undefined, 's1'].forEach((snapshot) => {
    it(`keeps the language waiting when source pages have unmerged changes${snapshot ? ' in a snapshot' : ''}`, async () => {
      globalThis.fetch = stubSourceFetch('<p class="da-diff-added">hola</p>');
      const { conf, catalan } = makeDependentConf();
      conf.snapshot = snapshot;
      const connector = makeDntConnector();
      const sourcePath = `${snapshot ? `/.snapshots/${snapshot}` : ''}/es/page.html`;

      const { errors } = await checkWaitingLanguages(conf, connector, conf.urls, '/en');

      expect(connector.sendAllLanguages.called).to.be.false;
      expect(catalan.translation.status).to.equal('waiting');
      expect(catalan.waitingFor).to.include({ code: 'es' });
      expect(errors).to.have.length(1);
      expect(errors[0].error).to.equal(`Catalan is waiting on Spanish: ${sourcePath} has unmerged changes. Please resolve before translating.`);
    });
  });

  it('keeps the language waiting when a source page read rejects', async () => {
    const fetchStub = stubSourceFetch('<p>hola</p>');
    globalThis.fetch = sinon.stub().callsFake((url) => {
      if (url.includes('/source/')) return Promise.reject(new Error('connection reset'));
      return fetchStub(url);
    });
    const { conf, catalan } = makeDependentConf();
    const connector = makeDntConnector();

    const { errors } = await checkWaitingLanguages(conf, connector, conf.urls, '/en');

    expect(connector.sendAllLanguages.called).to.be.false;
    expect(catalan.translation.status).to.equal('waiting');
    expect(catalan.waitingFor).to.include({ code: 'es' });
    expect(errors).to.have.length(1);
    expect(errors[0].error).to.include('connection reset');
  });

  it('reads the source language from the project snapshot', async () => {
    globalThis.fetch = stubSourceFetch('<p>hola</p>');
    const { conf, catalan } = makeDependentConf();
    conf.snapshot = 's1';
    const connector = makeDntConnector();

    const { errors } = await checkWaitingLanguages(conf, connector, conf.urls, '/en');

    expect(errors).to.deep.equal([]);
    const sourceReads = globalThis.fetch.args.map(([url]) => url).filter((url) => url.includes('/source/'));
    expect(sourceReads).to.have.length(1);
    expect(sourceReads[0]).to.include('/source/org/site/.snapshots/s1/es/page.html');
    expect(connector.sendAllLanguages.calledOnce).to.be.true;
    expect(catalan.waitingFor).to.be.undefined;
  });

  it('skips a waiting language whose source language is not fully saved', async () => {
    globalThis.fetch = stubSourceFetch('<p>hola</p>');
    const { conf, catalan } = makeDependentConf();
    conf.langs[0].translation.saved = 0;
    const connector = makeDntConnector();

    const { errors } = await checkWaitingLanguages(conf, connector, conf.urls, '/en');

    expect(errors).to.deep.equal([]);
    expect(connector.sendAllLanguages.called).to.be.false;
    expect(globalThis.fetch.called).to.be.false;
    expect(catalan.translation.status).to.equal('waiting');
  });
});
