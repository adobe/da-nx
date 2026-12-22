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
    expect(lang.translation.attempts).to.equal(1);
  });

  it('stops resending a failing dependent language after three attempts', async () => {
    const { conf, connector, lang, sendMessage } = makeConf({
      sendAllLanguages: async ({ actions }) => {
        actions.sendMessage({ text: 'Unsupported code.', type: 'error' });
      },
    });

    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await checkWaitingLanguages(conf, connector, URLS, '/en');
    }

    expect(connector.sendAllLanguages.callCount).to.equal(3);
    expect(lang.translation).to.include({ status: 'error', submissionFailed: true, attempts: 3 });
    expect(lang.waitingFor).to.equal(undefined);
    expect(sendMessage.lastCall.args[0]).to.deep.equal({
      text: 'Unsupported code. Stopped after 3 attempts. Resubmit French Canada in a new project.',
      type: 'error',
    });
  });

  it('sends a dependent language that succeeds after an earlier failure', async () => {
    let calls = 0;
    const { conf, connector, lang } = makeConf({
      sendAllLanguages: async ({ langs, actions }) => {
        calls += 1;
        if (calls === 1) actions.sendMessage({ text: 'Busy', type: 'error' });
        else langs[0].translation.status = 'created';
      },
    });

    await checkWaitingLanguages(conf, connector, URLS, '/en');
    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(connector.sendAllLanguages.callCount).to.equal(2);
    expect(lang.translation.status).to.equal('created');
    expect(lang.translation.submissionFailed).to.equal(undefined);
  });

  it('does not resend a dependent language Lilt rejects as unsupported', async () => {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    let fileId = 0;
    let translateRequests = 0;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/integrations/lilt/status')) return json({ connected: true });
      if (u.includes('/v2/memories')) return json([{ id: 11, srclang: 'fr', trglang: 'fr' }]);
      if (u.includes('/v2/files') && opts.method === 'POST') {
        fileId += 1;
        return json({ id: fileId });
      }
      if (u.includes('/v2/translate/file') && opts.method === 'POST') {
        translateRequests += 1;
        return json({ message: 'Unsupported source/target language pair fr-FR -> fr-CA' }, 400);
      }
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang, sendMessage } = makeConf();
    conf.options.service = { org: 'org', site: 'lilt-unsupported' };
    conf.service = conf.options.service;
    const lilt = await import('../../nx/blocks/loc/connectors/lilt/index.js');

    await checkWaitingLanguages(conf, lilt, URLS, '/en');
    await checkWaitingLanguages(conf, lilt, URLS, '/en');

    expect(translateRequests).to.equal(1);
    expect(lang.translation).to.include({ status: 'error', submissionFailed: true });
    expect(lang.waitingFor).to.equal(undefined);
    expect(sendMessage.calledWithMatch({ type: 'error', text: sinon.match('Unsupported source/target language pair') })).to.equal(true);
    expect(sendMessage.calledWithMatch({ type: 'error', text: sinon.match('Resubmit French Canada in a new project.') })).to.equal(true);
  });

  it('restores waiting when a Lilt translate request conflicts', async () => {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/integrations/lilt/status')) return json({ connected: true });
      if (u.includes('/v2/memories')) return json([{ id: 11, srclang: 'fr', trglang: 'fr' }]);
      if (u.includes('/v2/files') && opts.method === 'POST') return json({ id: 1 });
      if (u.includes('/v2/translate/file') && opts.method === 'POST') {
        return json({ message: 'Conflict' }, 409);
      }
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang } = makeConf();
    conf.options.service = { org: 'org', site: 'lilt-conflict' };
    conf.service = conf.options.service;
    const lilt = await import('../../nx/blocks/loc/connectors/lilt/index.js');

    await checkWaitingLanguages(conf, lilt, URLS, '/en');

    expect(lang.translation.status).to.equal('waiting');
    expect(lang.translation.submissionFailed).to.equal(undefined);
    expect(lang.waitingFor).to.equal(FRENCH);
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

  it('does not resubmit a Lilt AI language after only some files started', async () => {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    let fileId = 0;
    let translateRequests = 0;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/integrations/lilt/status')) return json({ connected: true });
      if (u.includes('/v2/memories')) return json([{ id: 11, srclang: 'fr', trglang: 'fr' }]);
      if (u.includes('/v2/files') && opts.method === 'POST') {
        fileId += 1;
        return json({ id: fileId });
      }
      if (u.includes('/v2/translate/file') && opts.method === 'POST') {
        translateRequests += 1;
        return json([{ fileId: 1, id: 101 }]);
      }
      if (u.includes('/.da/translate')) return json({ config: { data: [] } });
      return new Response('<p>hello</p>', { status: 200 });
    });
    const { conf, lang, sendMessage } = makeConf();
    conf.options.service = { org: 'org', site: 'lilt-partial' };
    conf.service = conf.options.service;
    const urls = [{ suppliedPath: '/en/page' }, { suppliedPath: '/en/other' }];
    conf.urls = urls;
    conf.langs[0].translation.saved = urls.length;
    const lilt = await import('../../nx/blocks/loc/connectors/lilt/index.js');

    await checkWaitingLanguages(conf, lilt, urls, '/en');
    await checkWaitingLanguages(conf, lilt, urls, '/en');

    expect(translateRequests).to.equal(1);
    expect(lang.translation.status).to.equal('error');
    expect(lang.translation.submissionFailed).to.equal(true);
    expect(lang.waitingFor).to.equal(undefined);
    expect(sendMessage.calledWithMatch({ type: 'error', text: sinon.match('only 1 of 2') })).to.equal(true);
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

    await checkWaitingLanguages(conf, connector, URLS, '/en');

    expect(connector.sendAllLanguages.called).to.equal(false);
    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(sendMessage.calledWithMatch({
      type: 'error',
      text: 'Unable to submit French Canada: Error fetching content from /fr/page.html - No answer',
    })).to.equal(true);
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

    await checkWaitingLanguages(conf, connector, URLS, '/en');
    clearConfigCache();

    expect(connector.sendAllLanguages.called).to.equal(false);
    expect(lang.translation.status).to.equal('waiting');
    expect(lang.waitingFor).to.equal(FRENCH);
    expect(sendMessage.calledWithMatch({
      type: 'error',
      text: 'Unable to submit French Canada: Failed to fetch',
    })).to.equal(true);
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
});
