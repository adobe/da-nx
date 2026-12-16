import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  isConnected, connect, saveItems, sendAllLanguages, getStatusAll, translationProgress,
  listProjects, listWorkflows, serviceOptions, cancelTranslation, checkWorkflowCoverage,
} from '../../../../nx/blocks/loc/connectors/smartling/index.js';
import { DA_TRANSLATE } from '../../../../nx2/utils/utils.js';

// Mirrors the connector's internal PROCESS_POLL_INTERVAL_MS/MAX_PROCESS_POLL_ATTEMPTS,
// used to drive sinon's fake clock through the cancelTranslation poll loop.
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 30;

/**
 * Advances a sinon fake clock in POLL_INTERVAL_MS steps until `promise`
 * settles. A single large tickAsync() races the promise chain: the code
 * under test hasn't registered its next setTimeout yet when tickAsync
 * evaluates which timers are due, so it can fast-forward past a timer
 * that doesn't exist yet and leave the real one (now scheduled even
 * further in the "future") never firing.
 * @param {Object} clock - The sinon fake clock.
 * @param {Promise} promise - The promise to wait for.
 * @param {number} [maxSteps] - Safety cap on tick iterations.
 * @returns {Promise<void>}
 */
async function tickUntilSettled(clock, promise, maxSteps = MAX_POLL_ATTEMPTS + 1) {
  let settled = false;
  promise.then(() => {
    settled = true;
  }, () => {
    settled = true;
  });

  for (let i = 0; i < maxSteps && !settled; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await clock.tickAsync(POLL_INTERVAL_MS);
  }
}

let calls;
let origFetch;

function fileStatusResponse(totalStringCount, items) {
  return new Response(JSON.stringify({
    response: { data: { totalStringCount, items } },
  }), { status: 200 });
}

function localeCounts(localeId, completedStringCount, excludedStringCount = 0) {
  return {
    localeId, authorizedStringCount: 0, completedStringCount, excludedStringCount,
  };
}

function installFetch() {
  calls = [];
  origFetch = window.fetch;
  window.fetch = async (url, opts = {}) => {
    const u = url.toString();
    calls.push({ url: u, method: opts.method, body: opts.body });

    if (u.includes('/auth-api/v2/authenticate')) {
      return new Response(JSON.stringify({
        response: { data: { accessToken: 'smartling-token', refreshToken: 'refresh-token' } },
      }), { status: 200 });
    }
    if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
      return new Response(JSON.stringify({
        response: { data: { translationJobUid: 'job-1' } },
      }), { status: 200 });
    }
    if (u.includes('/job-batches-api/v2/projects') && u.includes('/batches') && !u.includes('/file')) {
      return new Response(JSON.stringify({
        response: { data: { batchUid: 'batch-1' } },
      }), { status: 200 });
    }
    if (u.includes('/file') && opts.method === 'POST') {
      return new Response(JSON.stringify({ response: { code: 'ACCEPTED' } }), { status: 200 });
    }
    if (u.includes('/file/status')) {
      return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
    }
    if (u.includes('/files-api/v2/projects')) {
      return new Response('translated content', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
}

function restoreFetch() {
  if (origFetch) window.fetch = origFetch;
  origFetch = null;
}

// Layers a workflows-api mock over the currently installed fetch mock.
function mockWorkflowSearch(respond) {
  const inner = window.fetch;
  window.fetch = async (url, opts = {}) => {
    const u = url.toString();
    if (u.includes('/workflows-api/v3/accounts/')) {
      calls.push({ url: u, method: opts.method, body: opts.body });
      return respond(JSON.parse(opts.body || '{}'), u);
    }
    return inner(url, opts);
  };
}

// Layers a projects-api project-details mock over the currently installed fetch mock.
function mockProjectDetails(respond) {
  const inner = window.fetch;
  window.fetch = async (url, opts = {}) => {
    const u = url.toString();
    if (u.includes('/projects-api/v2/projects/')) {
      calls.push({ url: u, method: opts.method, body: opts.body });
      return respond(u);
    }
    return inner(url, opts);
  };
}

function projectDataResponse(data) {
  return new Response(JSON.stringify({ response: { data } }), { status: 200 });
}

function workflowItemsResponse(items, totalCount) {
  const body = { response: { data: { totalCount, items } } };
  return new Response(JSON.stringify(body), { status: 200 });
}

describe('smartling connector - legacy origin rewriting', () => {
  const legacyOrigin = `${DA_TRANSLATE}/smartling`;
  const org = 'acme';
  const site = 'site1';

  beforeEach(() => installFetch());
  afterEach(() => restoreFetch());

  // auth.js's refreshOrReauthenticate() reads a module-level authContext
  // that's only populated by isConnected()/connect(). Seed it via a cached,
  // non-expired token before every test (not just relying on the first
  // test's isConnected() call), so 401-recovery tests pass regardless of
  // execution order or whether a single test runs in isolation.
  beforeEach(async () => {
    sessionStorage.setItem(`smartling.${org}.${site}.prod.token`, JSON.stringify({
      accessToken: 'seed-token',
      refreshToken: 'seed-refresh-token',
      expires: Date.now() + 60000,
    }));
    await isConnected({
      name: 'Smartling', env: 'prod', origin: legacyOrigin, org, site,
    });
  });

  it('resolves the endpoint from origin/org/site in isConnected, not a nonexistent config key', async () => {
    sessionStorage.setItem(`smartling.${org}.${site}.prod.token`, JSON.stringify({
      accessToken: 'cached-token',
      refreshToken: 'cached-refresh-token',
      expires: Date.now() + 60000,
    }));

    const connected = await isConnected({
      name: 'Smartling', env: 'prod', origin: legacyOrigin, org, site,
    });
    expect(connected).to.equal(true);

    let refreshCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/auth-api/v2/authenticate/refresh')) {
        refreshCalls += 1;
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'new-token', refreshToken: 'r', expiresIn: 300 } },
        }), { status: 200 });
      }
      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        if (opts.headers.Authorization !== 'Bearer new-token') return new Response('', { status: 401 });
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && u.includes('/batches') && !u.includes('/file')) {
        return new Response(JSON.stringify({ response: { data: { batchUid: 'batch-1' } } }), { status: 200 });
      }
      if (u.includes('/file') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { code: 'ACCEPTED' } }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(refreshCalls).to.equal(1);
    const refreshCall = calls.find((c) => c.url.includes('/auth-api/v2/authenticate/refresh'));
    expect(refreshCall.url).to.equal(`${DA_TRANSLATE}/translate/smartling/${org}/${site}/auth-api/v2/authenticate/refresh`);
    expect(langs[0].translation.status).to.equal('created');
  });

  it('auto-connects via isConnected when there is no cached token, with no separate connect() step', async () => {
    // Distinct org/site so this test's cache key can't collide with the
    // 'acme'/'site1' state other tests in this file leave behind.
    const autoOrg = 'auto-org';
    const autoSite = 'auto-site';

    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/integrations/smartling/login')) {
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'auto-token', refreshToken: 'auto-refresh', expiresIn: 300 } },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const connected = await isConnected({
      name: 'Smartling', env: 'prod', origin: 'https://api.smartling.com', org: autoOrg, site: autoSite,
    });

    expect(connected).to.equal(true);
    expect(calls.some((c) => c.url.includes('/integrations/smartling/login'))).to.equal(true);
  });

  it('surfaces an error and returns false when connect fails', async () => {
    // Distinct org/site so this test's cache key can't collide with other
    // tests' state in this file.
    const failOrg = 'fail-org';
    const failSite = 'fail-site';

    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/integrations/smartling/login')) {
        return new Response('', { status: 401 });
      }
      return new Response('{}', { status: 200 });
    };

    const messages = [];
    const sendMessage = (m) => messages.push(m);

    const result = await connect({
      name: 'Smartling', env: 'prod', origin: legacyOrigin, org: failOrg, site: failSite,
    }, sendMessage);

    expect(result).to.equal(false);
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Connection to Smartling failed');
  });

  it('rewrites the origin for sendAllLanguages job/batch/upload calls', async () => {
    const options = { service: { origin: legacyOrigin, projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const base = `${DA_TRANSLATE}/translate/smartling/${org}/${site}`;
    expect(calls.some((c) => c.url === `${base}/jobs-api/v3/projects/proj-1/jobs`)).to.equal(true);
    expect(calls.some((c) => c.url === `${base}/job-batches-api/v2/projects/proj-1/batches`)).to.equal(true);
    expect(calls.some((c) => c.url === `${base}/job-batches-api/v2/projects/proj-1/batches/batch-1/file`)).to.equal(true);
  });

  it('includes localeWorkflows in the batch body when autoAuthorize and workflowUid are set', async () => {
    mockProjectDetails(() => projectDataResponse({ sourceLocaleId: 'en-US' }));
    mockWorkflowSearch(() => workflowItemsResponse([{
      workflowUid: 'wf-1',
      workflowName: 'WF',
      localePairs: [{ sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR', 'de-DE'] }],
    }]));
    const options = {
      service: {
        origin: 'https://api.smartling.com',
        accountUid: 'acct-1',
        projectId: 'proj-1',
        autoAuthorize: 'yes',
        workflowUid: 'wf-1',
      },
    };
    const langs = [
      { name: 'French', code: 'fr-FR' },
      { name: 'German', code: 'de-DE' },
    ];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    const body = JSON.parse(batchCall.body);
    expect(body.authorize).to.equal(true);
    expect(body.localeWorkflows).to.deep.equal([
      { targetLocaleId: 'fr-FR', workflowUid: 'wf-1' },
      { targetLocaleId: 'de-DE', workflowUid: 'wf-1' },
    ]);
  });

  it('omits localeWorkflows from the batch body when autoAuthorize is disabled', async () => {
    const options = {
      service: {
        origin: 'https://api.smartling.com', projectId: 'proj-1', autoAuthorize: 'no', workflowUid: 'wf-1',
      },
    };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    const body = JSON.parse(batchCall.body);
    expect(body.authorize).to.equal(false);
    expect(body.localeWorkflows).to.equal(undefined);
  });

  it('omits localeWorkflows from the batch body when no workflowUid is selected', async () => {
    const options = {
      service: { origin: 'https://api.smartling.com', projectId: 'proj-1', autoAuthorize: 'yes' },
    };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    const body = JSON.parse(batchCall.body);
    expect(body.authorize).to.equal(true);
    expect(body.localeWorkflows).to.equal(undefined);
  });

  it('stops before creating a job when the workflow does not cover every locale', async () => {
    mockProjectDetails(() => projectDataResponse({ sourceLocaleId: 'en-US' }));
    mockWorkflowSearch(() => workflowItemsResponse([{
      workflowUid: 'wf-1',
      workflowName: 'WF',
      localePairs: [{ sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR'] }],
    }]));
    const options = {
      service: {
        origin: 'https://api.smartling.com',
        accountUid: 'acct-1',
        projectId: 'proj-1',
        autoAuthorize: 'yes',
        workflowUid: 'wf-1',
      },
    };
    const langs = [
      { name: 'French', code: 'fr-FR' },
      { name: 'German', code: 'de-DE' },
    ];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls: [], actions,
    });

    expect(calls.some((c) => c.url.includes('/jobs-api/v3/projects') && c.method === 'POST')).to.equal(false);
    expect(messages).to.deep.include({ text: 'Smartling workflow "WF" doesn\'t cover: de-DE.', type: 'error' });
    expect(options.service.jobUid).to.equal(undefined);
  });

  it('skips the workflow check when workflowUid is the project default', async () => {
    const options = {
      service: {
        origin: 'https://api.smartling.com', projectId: 'proj-1', autoAuthorize: 'yes', workflowUid: '',
      },
    };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(calls.some((c) => c.url.includes('/workflows-api/'))).to.equal(false);
    expect(calls.some((c) => c.url.includes('/jobs-api/v3/projects') && c.method === 'POST')).to.equal(true);
  });

  it('surfaces an error and stops when job creation fails', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        return new Response('{}', { status: 400 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(calls.some((c) => c.url.includes('/job-batches-api/v2/projects'))).to.equal(false);
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Job creation failed');
  });

  it('surfaces an error and stops when batch creation fails', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && !u.includes('/file')) {
        return new Response('{}', { status: 400 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(calls.some((c) => c.url.includes('/file') && c.method === 'POST')).to.equal(false);
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Batch creation failed');
  });

  it('surfaces an error per file that fails to upload', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && !u.includes('/file')) {
        return new Response(JSON.stringify({ response: { data: { batchUid: 'batch-1' } } }), { status: 200 });
      }
      if (u.includes('/file') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { code: 'VALIDATION_ERROR' } }), { status: 400 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Upload failed for /page');
    expect(langs[0].translation.status).to.equal('error');
    expect(langs[0].translation.submissionFailed).to.equal(undefined);
  });

  it('marks a partially accepted job as a terminal failure', async () => {
    let filePosts = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && !u.includes('/file')) {
        return new Response(JSON.stringify({ response: { data: { batchUid: 'batch-1' } } }), { status: 200 });
      }
      if (u.includes('/file') && opts.method === 'POST') {
        filePosts += 1;
        if (filePosts === 1) return new Response(JSON.stringify({ response: { code: 'ACCEPTED' } }), { status: 202 });
        return new Response(JSON.stringify({ response: { code: 'VALIDATION_ERROR' } }), { status: 400 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [
      { daBasePath: '/page', content: '<p>hi</p>' },
      { daBasePath: '/other', content: '<p>bye</p>' },
    ];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('error');
    expect(langs[0].translation.submissionFailed).to.equal(true);
  });

  it('rewrites the origin for getStatusAll file-status polling', async () => {
    const service = { origin: legacyOrigin, projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    const expectedUrl = `${DA_TRANSLATE}/translate/smartling/${org}/${site}/files-api/v2/projects/proj-1/file/status?fileUri=%2Fpage`;
    expect(calls[0].url).to.equal(expectedUrl);
    expect(langs[0].translation.status).to.equal('translated');
    expect(langs[0].translation.translated).to.equal(1);
  });

  describe('per-site file uris', () => {
    const prefixedUri = encodeURIComponent(`/${org}/${site}/page`);

    it('scopes batch and upload file uris by org/site and persists the prefix', async () => {
      const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
      const langs = [{ name: 'French', code: 'fr-FR' }];
      const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
      const saved = [];
      const actions = { sendMessage: () => {}, saveState: async (s) => saved.push(s) };

      await sendAllLanguages({
        org, site, title: 'title', options, langs, urls, actions,
      });

      const batchCall = calls.find((c) => c.url.endsWith('/batches') && c.method === 'POST');
      expect(JSON.parse(batchCall.body).fileUris).to.deep.equal([`/${org}/${site}/page`]);
      const uploadCall = calls.find((c) => c.url.endsWith('/batch-1/file'));
      expect(uploadCall.body.get('fileUri')).to.equal(`/${org}/${site}/page`);
      expect(options.service.fileUriPrefix).to.deep.equal({ value: `/${org}/${site}` });
      expect(saved.at(-1).options.service.fileUriPrefix.value).to.equal(`/${org}/${site}`);
    });

    it('keeps bare file uris when a project sent before the prefix sends a dependent language', async () => {
      const options = {
        service: { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'old-job' } },
      };
      const langs = [{ name: 'French', code: 'fr-FR' }];
      const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
      const actions = { sendMessage: () => {}, saveState: async () => {} };

      await sendAllLanguages({
        org, site, title: 'title', options, langs, urls, actions,
      });

      const batchCall = calls.find((c) => c.url.endsWith('/batches') && c.method === 'POST');
      expect(JSON.parse(batchCall.body).fileUris).to.deep.equal(['/page']);
      const uploadCall = calls.find((c) => c.url.endsWith('/batch-1/file'));
      expect(uploadCall.body.get('fileUri')).to.equal('/page');
      expect(options.service.fileUriPrefix).to.deep.equal({ value: '' });
    });

    it('keeps an existing prefix on a dependent language send', async () => {
      const options = {
        service: {
          origin: 'https://api.smartling.com',
          projectId: 'proj-1',
          jobUid: { value: 'old-job' },
          fileUriPrefix: { value: '/other-org/other-site' },
        },
      };
      const langs = [{ name: 'French', code: 'fr-FR' }];
      const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
      const actions = { sendMessage: () => {}, saveState: async () => {} };

      await sendAllLanguages({
        org, site, title: 'title', options, langs, urls, actions,
      });

      const batchCall = calls.find((c) => c.url.endsWith('/batches') && c.method === 'POST');
      expect(JSON.parse(batchCall.body).fileUris).to.deep.equal(['/other-org/other-site/page']);
      expect(options.service.fileUriPrefix).to.deep.equal({ value: '/other-org/other-site' });
    });

    it('uses the persisted prefix for getStatusAll file status', async () => {
      const service = {
        origin: 'https://api.smartling.com',
        projectId: 'proj-1',
        jobUid: { value: 'job-1' },
        fileUriPrefix: { value: `/${org}/${site}` },
      };
      const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
      const urls = [{ daBasePath: '/page' }];

      await getStatusAll({
        org, site, service, langs, urls, actions: { saveState: async () => {} },
      });

      expect(calls[0].url).to.include(`fileUri=${prefixedUri}`);
    });

    it('reports the DA path, not the prefixed uri, when a status check fails', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('', { status: 404 });
      const service = {
        origin: 'https://api.smartling.com',
        projectId: 'proj-1',
        jobUid: { value: 'job-1' },
        fileUriPrefix: { value: `/${org}/${site}` },
      };
      const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
      const messages = [];

      await getStatusAll({
        org,
        site,
        service,
        langs,
        urls: [{ daBasePath: '/page' }],
        actions: { saveState: async () => {}, sendMessage: (m) => messages.push(m) },
      });

      const errorText = messages.find((m) => m.type === 'error').text;
      expect(errorText).to.include('/page');
      expect(errorText).to.not.include(`/${org}/${site}/page`);
    });

    it('uses the persisted prefix for saveItems downloads', async () => {
      const service = {
        origin: 'https://api.smartling.com',
        projectId: 'proj-1',
        fileUriPrefix: { value: `/${org}/${site}` },
      };
      const urls = [{ daBasePath: '/page', ext: 'html' }];

      await saveItems({
        org,
        site,
        service,
        lang: { code: 'fr-FR' },
        urls,
        saveFn: async (url) => { url.status = 'success'; },
      });

      const call = calls.find((c) => c.url.includes('/locales/fr-FR/file'));
      expect(call.url).to.include(`fileUri=${prefixedUri}`);
    });

    it('falls back to the bare daBasePath for saveItems on projects sent without a prefix', async () => {
      const service = { origin: 'https://api.smartling.com', projectId: 'proj-1' };

      await saveItems({
        org,
        site,
        service,
        lang: { code: 'fr-FR' },
        urls: [{ daBasePath: '/page', ext: 'html' }],
        saveFn: async (url) => { url.status = 'success'; },
      });

      const call = calls.find((c) => c.url.includes('/locales/fr-FR/file'));
      expect(call.url).to.include('fileUri=%2Fpage');
    });
  });

  describe('pending cancellations', () => {
    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    let jobCalls;
    const mockFetch = (states, jobLocales = ['es-ES', 'fr-FR']) => {
      jobCalls = 0;
      origFetch = window.fetch;
      window.fetch = async (url) => {
        const u = url.toString();
        if (u.includes('/processes/')) {
          const uid = Object.keys(states).find((k) => u.includes(`/processes/${k}`));
          if (!uid) return new Response('', { status: 404 });
          if (states[uid] === 'ERROR') return new Response('', { status: 400 });
          if (states[uid] === 'MALFORMED') return new Response('not json', { status: 200 });
          const body = { response: { data: { processState: states[uid] } } };
          return new Response(JSON.stringify(body), { status: 200 });
        }
        if (u.endsWith('/jobs/job-1')) {
          jobCalls += 1;
          if (!jobLocales) return new Response('', { status: 404 });
          const body = { response: { data: { targetLocaleIds: jobLocales } } };
          return new Response(JSON.stringify(body), { status: 200 });
        }
        return fileStatusResponse(10, [localeCounts('es-ES', 5), localeCounts('fr-FR', 10)]);
      };
    };
    const pendingLang = (code, uid) => ({
      code, name: code, translation: { status: 'translated', cancelPending: true, cancelProcessUid: uid },
    });
    const run = async (langs, messages = []) => {
      let saves = 0;
      await getStatusAll({
        org, site, service, langs, urls: [{ daBasePath: '/page' }], actions: { saveState: async () => { saves += 1; }, sendMessage: (m) => messages.push(m) },
      });
      return saves;
    };

    it('marks a pending-cancel lang cancelled when its process COMPLETED', async () => {
      mockFetch({ 'process-1': 'COMPLETED' });
      const langs = [pendingLang('fr-FR', 'process-1'), { code: 'es-ES', translation: { status: 'translated' } }];
      const saves = await run(langs);

      expect(langs[0].translation.status).to.equal('cancelled');
      expect(langs[0].translation.translated).to.equal(0);
      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.cancelProcessUid).to.equal(undefined);
      expect(langs[1].translation.status).to.equal('50% translated');
      expect(saves).to.be.greaterThan(0);
    });

    it('persists a COMPLETED cancel even when no other lang is active', async () => {
      mockFetch({ 'process-1': 'COMPLETED' });
      const langs = [pendingLang('fr-FR', 'process-1')];
      const saves = await run(langs);

      expect(langs[0].translation.status).to.equal('cancelled');
      expect(saves).to.equal(1);
    });

    it('clears the pending flags and reports an error when the process FAILED', async () => {
      mockFetch({ 'process-1': 'FAILED' });
      const langs = [pendingLang('fr-FR', 'process-1')];
      const messages = [];
      await run(langs, messages);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.cancelProcessUid).to.equal(undefined);
      expect(langs[0].translation.status).to.equal('translated');
      expect(messages.some((m) => m.type === 'error' && m.text.includes('cancel process failed'))).to.equal(true);
    });

    it('keeps the lang pending while the process is still running', async () => {
      mockFetch({ 'process-1': 'IN_PROGRESS' });
      const langs = [pendingLang('fr-FR', 'process-1')];
      await run(langs);

      expect(langs[0].translation.cancelPending).to.equal(true);
      expect(langs[0].translation.cancelProcessUid).to.equal('process-1');
      expect(langs[0].translation.status).to.equal('translated');
    });

    it('never marks a pending-cancel lang translated from file status', async () => {
      mockFetch({ 'process-1': 'IN_PROGRESS' });
      const langs = [pendingLang('fr-FR', 'process-1'), { code: 'es-ES', translation: { status: 'translated' } }];
      await run(langs);

      expect(langs[0].translation.status).to.equal('translated');
      expect(langs[0].translation.cancelPending).to.equal(true);
    });

    it('marks a pending lang without a process uid cancelled when its locale left the job', async () => {
      mockFetch({}, ['es-ES']);
      const langs = [{ code: 'fr-FR', translation: { status: '40% translated', translated: 1, cancelPending: true } }];
      const saves = await run(langs);

      expect(langs[0].translation.status).to.equal('cancelled');
      expect(langs[0].translation.translated).to.equal(0);
      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(saves).to.equal(1);
    });

    it('resumes tracking a pending lang without a process uid when its locale is still in the job', async () => {
      mockFetch({});
      const langs = [{ code: 'fr-FR', name: 'French', translation: { status: '40% translated', cancelPending: true } }];
      const messages = [];
      await run(langs, messages);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.status).to.equal('translated');
      expect(messages.some((m) => m.type === 'warning' && m.text.includes('French'))).to.equal(true);
    });

    it('checks the job when Smartling has no record of the cancel process', async () => {
      mockFetch({}, ['es-ES']);
      const langs = [pendingLang('fr-FR', 'process-gone')];
      await run(langs);

      expect(langs[0].translation.status).to.equal('cancelled');
      expect(langs[0].translation.cancelProcessUid).to.equal(undefined);
    });

    it('fetches the job once for several pending langs without a process', async () => {
      mockFetch({}, []);
      const langs = [
        { code: 'fr-FR', translation: { status: 'translated', cancelPending: true } },
        pendingLang('es-ES', 'process-gone'),
      ];
      await run(langs);

      expect(langs.map((l) => l.translation.status)).to.deep.equal(['cancelled', 'cancelled']);
      expect(jobCalls).to.equal(1);
    });

    it('resumes tracking a lang stuck in cancelling when its cancel process FAILED', async () => {
      mockFetch({ 'process-1': 'FAILED' });
      const langs = [{
        code: 'fr-FR', name: 'French', translation: { status: 'cancelling', cancelPending: true, cancelProcessUid: 'process-1' },
      }];
      await run(langs);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.status).to.equal('translated');
    });

    it('resumes tracking a lang stuck in cancelling when its locale is still in the job', async () => {
      mockFetch({});
      const langs = [{ code: 'fr-FR', name: 'French', translation: { status: 'cancelling', cancelPending: true } }];
      await run(langs);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.status).to.equal('translated');
    });

    it('keeps the lang pending when the job lookup fails', async () => {
      mockFetch({}, null);
      const langs = [{ code: 'fr-FR', translation: { status: 'translated', cancelPending: true } }];
      await run(langs);

      expect(langs[0].translation.cancelPending).to.equal(true);
      expect(langs[0].translation.status).to.equal('translated');
    });

    it('stops waiting after repeated cancel process lookup errors', async () => {
      mockFetch({ 'process-1': 'ERROR' });
      const langs = [{
        code: 'fr-FR', name: 'French', translation: { status: 'cancelling', cancelPending: true, cancelProcessUid: 'process-1' },
      }];
      const messages = [];
      await run(langs, messages);
      await run(langs, messages);

      expect(langs[0].translation.cancelPending).to.equal(true);
      expect(langs[0].translation.cancelErrorCount).to.equal(2);
      expect(messages.some((m) => m.type === 'error')).to.equal(false);

      await run(langs, messages);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(langs[0].translation.cancelProcessUid).to.equal(undefined);
      expect(langs[0].translation.cancelErrorCount).to.equal(undefined);
      expect(langs[0].translation.status).to.equal('translated');
      expect(messages.some((m) => m.type === 'error' && m.text.includes('French'))).to.equal(true);
    });

    it('stops waiting after repeated job lookup errors', async () => {
      mockFetch({}, null);
      const langs = [{ code: 'fr-FR', name: 'French', translation: { status: 'translated', cancelPending: true } }];
      const messages = [];
      await run(langs, messages);
      await run(langs, messages);
      await run(langs, messages);

      expect(langs[0].translation.cancelPending).to.equal(undefined);
      expect(messages.some((m) => m.type === 'error' && m.text.includes('French'))).to.equal(true);
    });

    it('counts a malformed cancel process response as a lookup error', async () => {
      mockFetch({ 'process-1': 'MALFORMED' });
      const lang = pendingLang('fr-FR', 'process-1');
      const saves = await run([lang]);

      expect(lang.translation.cancelPending).to.equal(true);
      expect(lang.translation.cancelErrorCount).to.equal(1);
      expect(saves).to.equal(1);
    });

    it('resets the error count once the cancel process lookup succeeds', async () => {
      mockFetch({ 'process-1': 'IN_PROGRESS' });
      const lang = pendingLang('fr-FR', 'process-1');
      lang.translation.cancelErrorCount = 2;
      const saves = await run([lang]);

      expect(lang.translation.cancelPending).to.equal(true);
      expect(lang.translation.cancelErrorCount).to.equal(undefined);
      expect(saves).to.equal(1);
    });
  });

  it('surfaces an error and does nothing when the job has not been created yet (no jobUid)', async () => {
    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1' };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [{ daBasePath: '/page' }];
    const messages = [];
    const actions = { saveState: async () => {}, sendMessage: (m) => messages.push(m) };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(calls.length).to.equal(0);
    expect(langs[0].translation.status).to.equal('created');
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('no Smartling job has been created yet');
  });

  it('surfaces an error and does not touch lang status when the file status request fails', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return new Response('', { status: 404 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [{ daBasePath: '/page' }];
    const messages = [];
    let saveStateCalled = false;
    const actions = {
      saveState: async () => { saveStateCalled = true; },
      sendMessage: (m) => messages.push(m),
    };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('created');
    expect(saveStateCalled).to.equal(false);
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Checking status failed');
  });

  it('reports the computed progress percentage, not a stale status, when translation is incomplete', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return fileStatusResponse(10, [localeCounts('fr-FR', 5)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    // Leftover status from sendAllLanguages — should not still read 'created' after getStatusAll.
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('50% translated');
    expect(langs[0].translation.translated).to.equal(0);
  });

  it('does not mark a partially submitted lang translated at 100% progress', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('/status')) return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const translation = { status: 'error', submissionFailed: true, translated: 0 };
    const langs = [{ code: 'fr-FR', translation }];
    const urls = [{ daBasePath: '/a' }, { daBasePath: '/b' }];
    const actions = { saveState: async () => {}, sendMessage: () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('error');
    expect(langs[0].translation.translated).to.equal(0);
    expect(calls.some((c) => c.url.includes('/status'))).to.equal(false);
  });

  it('floors progress so 99.9999% is not reported as complete', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return fileStatusResponse(1000000, [localeCounts('fr-FR', 999999)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('99% translated');
  });

  it('marks a lang translated (full file count) once every file is 100% complete', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }, { daBasePath: '/page-2' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('translated');
    expect(langs[0].translation.translated).to.equal(2);
  });

  it('never marks a lang translated when Smartling lists no entry for that locale', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'it-IT', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }, { daBasePath: '/page-2' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('0% translated');
    expect(langs[0].translation.translated).to.equal(0);
  });

  it('does not mark a lang translated while any string is unauthorized (job percentComplete would say 100%)', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method, body: opts.body });
      if (url.toString().includes('/file/status')) {
        return fileStatusResponse(85, [localeCounts('fr-FR', 81)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('95% translated');
    expect(langs[0].translation.translated).to.equal(0);
  });

  it('reports the lowest per-file progress and counts only files at 100%', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('/file/status')) {
        return u.includes('fileUri=%2Fpage-2')
          ? fileStatusResponse(10, [localeCounts('fr-FR', 4)])
          : fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }, { daBasePath: '/page-2' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('40% translated');
    expect(langs[0].translation.translated).to.equal(1);
  });

  it('counts a file with zero strings as 100% complete', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('/file/status')) {
        return u.includes('fileUri=%2Fempty')
          ? fileStatusResponse(0, [])
          : fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [{ daBasePath: '/page' }, { daBasePath: '/empty' }];
    const messages = [];
    const actions = { saveState: async () => {}, sendMessage: (m) => messages.push(m) };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('translated');
    expect(langs[0].translation.translated).to.equal(2);
    expect(messages.some((m) => m.type === 'error')).to.equal(false);
  });

  it('reports progress from healthy files and lists every failing file', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('/file/status')) {
        if (u.includes('fileUri=%2Fbad')) return new Response('', { status: 404 });
        return u.includes('fileUri=%2Fhalf')
          ? fileStatusResponse(10, [localeCounts('fr-FR', 6)])
          : fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [
      { daBasePath: '/page' }, { daBasePath: '/half' }, { daBasePath: '/bad' }, { daBasePath: '/bad-2' },
    ];
    const messages = [];
    let saveStateCalled = false;
    const actions = {
      saveState: async () => { saveStateCalled = true; },
      sendMessage: (m) => messages.push(m),
    };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('60% translated');
    expect(langs[0].translation.translated).to.equal(1);
    expect(saveStateCalled).to.equal(true);
    const errorText = messages.find((m) => m.type === 'error').text;
    expect(errorText).to.include('/bad');
    expect(errorText).to.include('/bad-2');
  });

  it('caps progress at 99% and never marks translated when a file fails', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('/file/status')) {
        return u.includes('fileUri=%2Fbad')
          ? new Response('', { status: 404 })
          : fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    const urls = [{ daBasePath: '/page' }, { daBasePath: '/bad' }];
    const actions = { saveState: async () => {}, sendMessage: () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('99% translated');
    expect(langs[0].translation.translated).to.equal(1);
  });

  it('does not overwrite a lang that became complete while status requests were in flight', async () => {
    const langs = [{ code: 'fr-FR', translation: { translated: 1, status: 'translated' } }];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method, body: opts.body });
      langs[0].translation.status = 'complete';
      return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('complete');
  });

  it('does not overwrite a lang that started cancelling while status requests were in flight', async () => {
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'created' } }];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method, body: opts.body });
      langs[0].translation.status = 'cancelling';
      return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('cancelling');
    expect(langs[0].translation.translated).to.equal(0);
  });

  it('skips a lang that is already cancelling', async () => {
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'cancelling' } }];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method, body: opts.body });
      return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('cancelling');
    expect(calls).to.have.length(0);
  });

  it('does not revert a lang already saved to DA back to "translated"', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        // Smartling keeps reporting 100% complete indefinitely once done.
        return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 1, status: 'complete', saved: 1 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('complete');
    expect(calls.length).to.equal(0);
  });

  it('does not revert a cancelled lang back to "translated"', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        return fileStatusResponse(10, [localeCounts('fr-FR', 10)]);
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0, status: 'cancelled' } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(langs[0].translation.status).to.equal('cancelled');
    expect(calls.length).to.equal(0);
  });

  it('recovers from a 401 on getStatusAll by refreshing the token and retrying', async () => {
    // authContext is seeded by the top-level beforeEach; this test's
    // `service` has no `env`, so the initial token read is a cache miss
    // regardless, and it always 401s and forces the refresh path being tested.
    let progressCalls = 0;
    let refreshCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/auth-api/v2/authenticate/refresh')) {
        refreshCalls += 1;
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'new-token', refreshToken: 'new-refresh-token', expiresIn: 300 } },
        }), { status: 200 });
      }
      if (u.includes('/file/status')) {
        progressCalls += 1;
        if (opts.headers.Authorization !== 'Bearer new-token') return new Response('', { status: 401 });
        return new Response(JSON.stringify({
          response: {
            data: { totalStringCount: 10, items: [{ localeId: 'fr-FR', completedStringCount: 10, excludedStringCount: 0 }] },
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(progressCalls).to.equal(2);
    expect(refreshCalls).to.equal(1);
    expect(langs[0].translation.status).to.equal('translated');
  });

  it('rewrites the origin for saveItems file downloads', async () => {
    const service = { origin: legacyOrigin, projectId: 'proj-1' };
    const lang = { code: 'fr-FR' };
    const urls = [{ daBasePath: '/page', ext: 'html' }];
    const saveFn = async (url) => { url.status = 'success'; };

    await saveItems({
      org, site, service, lang, urls, saveFn,
    });

    const call = calls.find((c) => c.url.includes('/files-api/v2/projects') && c.url.includes('/locales/'));
    expect(call.url).to.include(`${DA_TRANSLATE}/translate/smartling/${org}/${site}/files-api/v2/projects/proj-1/locales/fr-FR/file`);
  });

  it('retries a 429 from getStatusAll progress polling before succeeding', async () => {
    let progressCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/file/status')) {
        progressCalls += 1;
        if (progressCalls === 1) {
          return new Response('', { status: 429, headers: { 'Retry-After': '0.01' } });
        }
        return new Response(JSON.stringify({
          response: {
            data: { totalStringCount: 10, items: [{ localeId: 'fr-FR', completedStringCount: 10, excludedStringCount: 0 }] },
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' } };
    const langs = [{ code: 'fr-FR', translation: { translated: 0 } }];
    const urls = [{ daBasePath: '/page' }];
    const actions = { saveState: async () => {} };

    await getStatusAll({
      org, site, service, langs, urls, actions,
    });

    expect(progressCalls).to.equal(2);
    expect(langs[0].translation.status).to.equal('translated');
  });

  it('retries a 429 from saveItems file download before succeeding', async () => {
    let downloadCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/files-api/v2/projects')) {
        downloadCalls += 1;
        if (downloadCalls === 1) {
          return new Response('', { status: 429, headers: { 'Retry-After': '0.01' } });
        }
        return new Response('translated content', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1' };
    const lang = { code: 'fr-FR' };
    const urls = [{ daBasePath: '/page', ext: 'html' }];
    const saveFn = async (url) => { url.status = 'success'; };

    await saveItems({
      org, site, service, lang, urls, saveFn,
    });

    expect(downloadCalls).to.equal(2);
    expect(urls[0].status).to.equal('success');
  });

  it('surfaces an error and skips saving when a file download fails', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/files-api/v2/projects')) {
        return new Response('', { status: 404 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1' };
    const lang = { code: 'fr-FR' };
    const urls = [{ daBasePath: '/page', ext: 'html' }];
    const messages = [];
    const saveFn = async (url) => { url.status = 'success'; };
    const sendMessage = (m) => messages.push(m);

    await saveItems({
      org, site, service, lang, urls, saveFn, sendMessage,
    });

    expect(urls[0].status).to.equal('error');
    expect(urls[0].sourceContent).to.equal(undefined);
    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Download failed for /page');
  });

  it('marks a url as errored (without hanging) when saveFn throws, and still finishes every other url', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/files-api/v2/projects')) return new Response('translated content', { status: 200 });
      return new Response('{}', { status: 200 });
    };

    const service = { origin: 'https://api.smartling.com', projectId: 'proj-1' };
    const lang = { code: 'fr-FR' };
    const urls = [
      { daBasePath: '/page-fails', ext: 'html' },
      { daBasePath: '/page-succeeds', ext: 'html' },
    ];
    const saveFn = async (url) => {
      if (url.daBasePath === '/page-fails') throw new Error('save failed');
      url.status = 'success';
    };

    const result = await saveItems({
      org, site, service, lang, urls, saveFn,
    });

    expect(result).to.equal(urls);
    expect(urls[0].status).to.equal('error');
    expect(urls[1].status).to.equal('success');
  });

  it('does not auto-authorize the batch by default', async () => {
    const options = { service: { origin: legacyOrigin, projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    expect(JSON.parse(batchCall.body).authorize).to.equal(false);
  });

  it('auto-authorizes the batch when translation.service.autoAuthorize is "yes"', async () => {
    const options = { service: { origin: legacyOrigin, projectId: 'proj-1', autoAuthorize: 'yes' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    expect(JSON.parse(batchCall.body).authorize).to.equal(true);
  });

  it('does not auto-authorize when autoAuthorize is set to anything other than "yes"', async () => {
    const options = { service: { origin: legacyOrigin, projectId: 'proj-1', autoAuthorize: 'no' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const actions = { sendMessage: () => {}, saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const batchCall = calls.find((c) => c.url.includes('/job-batches-api/v2/projects') && !c.url.includes('/file'));
    expect(JSON.parse(batchCall.body).authorize).to.equal(false);
  });

  // Smartling's documented error envelope (Error Handling support article):
  // every 4xx/5xx response, on every endpoint, has this shape.
  function validationErrorResponse(message) {
    return new Response(JSON.stringify({
      response: {
        code: 'VALIDATION_ERROR',
        errors: [{ key: 'error.validation.job.locales.invalid', message, details: { field: 'targetLocaleIds' } }],
      },
    }), { status: 400 });
  }

  it('surfaces a job-creation failure as an error message instead of failing silently', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects')) return validationErrorResponse('Invalid locales [fr-FR]');
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Invalid locales [fr-FR]');
  });

  it('surfaces a batch-creation failure as an error message instead of failing silently', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects')) {
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && !u.includes('/file')) {
        return validationErrorResponse('Invalid fileUri');
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Invalid fileUri');
  });

  it('surfaces a per-file upload failure as an error message instead of only counting it as not-accepted', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects')) {
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && u.includes('/batches') && !u.includes('/file')) {
        return new Response(JSON.stringify({ response: { data: { batchUid: 'batch-1' } } }), { status: 200 });
      }
      if (u.includes('/file') && opts.method === 'POST') return validationErrorResponse('Invalid locales [fr-FR]');
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    const errorMessage = messages.find((m) => m.type === 'error');
    expect(errorMessage.text).to.include('Invalid locales [fr-FR]');
    expect(langs[0].translation.status).to.equal('error');
  });

  it('recovers from a 401 by refreshing the token and retrying the request', async () => {
    // See the getStatusAll 401-recovery test above - authContext is seeded
    // by the top-level beforeEach.
    let jobCalls = 0;
    let refreshCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/auth-api/v2/authenticate/refresh')) {
        refreshCalls += 1;
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'new-token', refreshToken: 'new-refresh-token', expiresIn: 300 } },
        }), { status: 200 });
      }
      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') {
        jobCalls += 1;
        if (opts.headers.Authorization !== 'Bearer new-token') return new Response('', { status: 401 });
        return new Response(JSON.stringify({ response: { data: { translationJobUid: 'job-1' } } }), { status: 200 });
      }
      if (u.includes('/job-batches-api/v2/projects') && u.includes('/batches') && !u.includes('/file')) {
        return new Response(JSON.stringify({ response: { data: { batchUid: 'batch-1' } } }), { status: 200 });
      }
      if (u.includes('/file') && opts.method === 'POST') {
        return new Response(JSON.stringify({ response: { code: 'ACCEPTED' } }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(jobCalls).to.equal(2);
    expect(refreshCalls).to.equal(1);
    expect(langs[0].translation.status).to.equal('created');
  });

  it('gives up without looping when the retried request also 401s', async () => {
    // See the getStatusAll 401-recovery test above - authContext is seeded
    // by the top-level beforeEach.
    let refreshCalls = 0;
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/auth-api/v2/authenticate/refresh')) {
        refreshCalls += 1;
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'still-bad-token', refreshToken: 'r', expiresIn: 300 } },
        }), { status: 200 });
      }
      if (u.includes('/jobs-api/v3/projects') && opts.method === 'POST') return new Response('{}', { status: 401 });
      return new Response('{}', { status: 200 });
    };

    const options = { service: { origin: 'https://api.smartling.com', projectId: 'proj-1' } };
    const langs = [{ name: 'French', code: 'fr-FR' }];
    const urls = [{ daBasePath: '/page', content: '<p>hi</p>' }];
    const messages = [];
    const actions = { sendMessage: (m) => messages.push(m), saveState: async () => {} };

    await sendAllLanguages({
      org, site, title: 'title', options, langs, urls, actions,
    });

    expect(refreshCalls).to.equal(1);
    expect(langs[0].translation).to.equal(undefined);
  });

  it('cancels a single locale via removeLocaleFromJob (not the job-level cancelJob endpoint), marking it cancelled', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method, body: opts.body });

      if (u.includes('/jobs-api/v3/projects') && u.includes('/locales/fr-FR') && opts.method === 'DELETE') {
        return new Response('{}', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
    };
    const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated', translated: 2 } };
    const sendMessage = () => {};

    const result = await cancelTranslation({ service, lang, sendMessage });

    expect(result.ok).to.equal(true);
    expect(lang.translation.status).to.equal('cancelled');
    expect(lang.translation.translated).to.equal(0);
    const deleteCall = calls.find((c) => c.method === 'DELETE');
    expect(deleteCall.url).to.include(`/jobs-api/v3/projects/proj-1/jobs/job-1/locales/${lang.code}`);
  });

  it('skips cancellation as a no-op when the lang has no translation info yet', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method });
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
    };
    const lang = { name: 'French', code: 'fr-FR' };
    const sendMessage = () => {};

    const result = await cancelTranslation({ service, lang, sendMessage });

    expect(result).to.deep.equal({ ok: true, skipped: true });
    expect(calls.length).to.equal(0);
  });

  it('skips cancellation as a no-op when no Smartling job has been created yet', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), method: opts.method });
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1',
    };
    const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated' } };
    const sendMessage = () => {};

    const result = await cancelTranslation({ service, lang, sendMessage });

    expect(result).to.deep.equal({ ok: true, skipped: true });
    expect(calls.length).to.equal(0);
  });

  it('surfaces a cancellation failure as an error message instead of failing silently', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      calls.push({ url: u, method: opts.method });

      if (u.includes('/locales/fr-FR') && opts.method === 'DELETE') {
        return new Response(JSON.stringify({
          response: { code: 'VALIDATION_ERROR', errors: [{ message: 'Locale not found on job.' }] },
        }), { status: 400 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
    };
    const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated' } };
    const messages = [];

    const result = await cancelTranslation({ service, lang, sendMessage: (m) => messages.push(m) });

    expect(result.ok).to.equal(false);
    expect(lang.translation.status).to.equal('translated');
    expect(messages.some((m) => m.type === 'error' && m.text.includes('Locale not found on job.'))).to.equal(true);
  });

  it('polls the async process to completion on a 202 response before marking the lang cancelled', async () => {
    const clock = sinon.useFakeTimers();
    try {
      let progressPolls = 0;
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method });

        if (u.includes('/locales/fr-FR') && opts.method === 'DELETE') {
          return new Response(JSON.stringify({
            response: { data: { processUid: 'process-1' } },
          }), { status: 202 });
        }
        if (u.includes('/processes/process-1')) {
          progressPolls += 1;
          const processState = progressPolls < 2 ? 'IN_PROGRESS' : 'COMPLETED';
          return new Response(JSON.stringify({
            response: { data: { processState } },
          }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      };

      const service = {
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
      };
      const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated', translated: 2 } };
      const sendMessage = () => {};

      const promise = cancelTranslation({ service, lang, sendMessage });
      await tickUntilSettled(clock, promise);
      const result = await promise;

      expect(result.ok).to.equal(true);
      expect(lang.translation.status).to.equal('cancelled');
      expect(lang.translation.translated).to.equal(0);
      expect(progressPolls).to.be.greaterThan(1);
    } finally {
      clock.restore();
    }
  });

  it('surfaces an error when the async process never reaches a terminal state', async () => {
    const clock = sinon.useFakeTimers();
    try {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method });

        if (u.includes('/locales/fr-FR') && opts.method === 'DELETE') {
          return new Response(JSON.stringify({
            response: { data: { processUid: 'process-1' } },
          }), { status: 202 });
        }
        if (u.includes('/processes/process-1')) {
          return new Response(JSON.stringify({ response: { data: { processState: 'IN_PROGRESS' } } }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      };

      const service = {
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
      };
      const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated' } };
      const messages = [];

      const promise = cancelTranslation({ service, lang, sendMessage: (m) => messages.push(m) });
      await tickUntilSettled(clock, promise);
      const result = await promise;

      expect(result.ok).to.equal(false);
      expect(lang.translation.status).to.equal('translated');
      expect(lang.translation.cancelPending).to.equal(true);
      expect(lang.translation.cancelProcessUid).to.equal('process-1');
      expect(messages.some((m) => m.type === 'warning' && m.text.includes('did not finish in time'))).to.equal(true);
    } finally {
      clock.restore();
    }
  });

  it('treats a 202 without a processUid as an error, not a pending cancel', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      if (url.toString().includes('/locales/fr-FR') && opts.method === 'DELETE') {
        return new Response(JSON.stringify({ response: { data: {} } }), { status: 202 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
    };
    const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated' } };
    const messages = [];

    const result = await cancelTranslation({ service, lang, sendMessage: (m) => messages.push(m) });

    expect(result.ok).to.equal(false);
    expect(lang.translation.cancelPending).to.equal(undefined);
    expect(lang.translation.cancelProcessUid).to.equal(undefined);
    expect(messages.some((m) => m.type === 'error' && m.text.includes('no process id'))).to.equal(true);
    expect(messages.some((m) => m.text.includes('did not finish in time'))).to.equal(false);
  });

  it('surfaces an error and does not mark cancelPending when Smartling reports the process FAILED', async () => {
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      if (u.includes('/locales/fr-FR') && opts.method === 'DELETE') {
        return new Response(JSON.stringify({ response: { data: { processUid: 'process-1' } } }), { status: 202 });
      }
      if (u.includes('/processes/process-1')) {
        return new Response(JSON.stringify({ response: { data: { processState: 'FAILED' } } }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1', jobUid: { value: 'job-1' },
    };
    const lang = { name: 'French', code: 'fr-FR', translation: { status: 'translated' } };
    const messages = [];

    const result = await cancelTranslation({ service, lang, sendMessage: (m) => messages.push(m) });

    expect(result.ok).to.equal(false);
    expect(lang.translation.cancelPending).to.equal(undefined);
    expect(messages.some((m) => m.type === 'error' && m.text.includes('removal process failed'))).to.equal(true);
  });

  describe('listProjects', () => {
    function projectDetailsResponse(accountUid) {
      return new Response(JSON.stringify({ response: { data: { accountUid } } }), { status: 200 });
    }

    function projectListResponse(items) {
      return new Response(JSON.stringify({ response: { data: { items } } }), { status: 200 });
    }

    it('resolves no items when neither accountUid nor projectId is configured', async () => {
      expect(await listProjects({
        org, site, env: 'prod', origin: 'https://api.smartling.com',
      })).to.deep.equal({ items: [], incomplete: false });
    });

    it('uses the configured accountUid directly, without a projectId lookup', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/accounts-api/v2/accounts/acct-direct/projects')) {
          return projectListResponse([{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }]);
        }
        return new Response('{}', { status: 200 });
      };

      const projects = await listProjects({
        org, site, env: 'prod', origin: 'https://api.smartling.com', accountUid: 'acct-direct', projectId: 'proj-1',
      });

      expect(projects).to.deep.equal({
        items: [{ projectId: 'proj-1', projectName: 'Marketing Site' }],
        incomplete: false,
      });
      expect(calls.some((c) => c.url.includes('/projects-api/v2/projects/'))).to.equal(false);
      expect(calls.some((c) => c.url.includes('/accounts-api/v2/accounts/acct-direct/projects'))).to.equal(true);
    });

    it('falls back to discovering the accountUid via the deprecated projectId when accountUid is absent', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-1')) return projectDetailsResponse('acct-1');
        if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) {
          return projectListResponse([
            { projectId: 'proj-1', projectName: 'Marketing Site', archived: false },
            { projectId: 'proj-2', projectName: 'Retired Project', archived: true },
          ]);
        }
        return new Response('{}', { status: 200 });
      };

      const projects = await listProjects({
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1',
      });

      expect(projects.items).to.deep.equal([{ projectId: 'proj-1', projectName: 'Marketing Site' }]);
      expect(calls.some((c) => c.url.includes('/projects-api/v2/projects/proj-1'))).to.equal(true);
      expect(calls.some((c) => c.url.includes('/accounts-api/v2/accounts/acct-1/projects'))).to.equal(true);
    });

    it('flags the listing incomplete when the configured project cannot be looked up', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-missing')) return new Response('', { status: 404 });
        return new Response('{}', { status: 200 });
      };

      const projects = await listProjects({
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-missing',
      });

      expect(projects).to.deep.equal({ items: [], incomplete: true });
    });

    it('flags the listing incomplete when the account project list request fails', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-1')) return projectDetailsResponse('acct-1');
        if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) return new Response('', { status: 400 });
        return new Response('{}', { status: 200 });
      };

      const projects = await listProjects({
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1',
      });

      expect(projects).to.deep.equal({ items: [], incomplete: true });
    });

    describe('pagination', () => {
      const makeItems = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({
        projectId: `proj-${from + i}`, projectName: `Project ${from + i}`, archived: false,
      }));
      const pageResponse = (items, totalCount) => new Response(
        JSON.stringify({ response: { data: { totalCount, items } } }),
        { status: 200 },
      );
      const config = {
        org, site, env: 'prod', origin: 'https://api.smartling.com', accountUid: 'acct-direct',
      };

      it('fetches every page using offset and limit', async () => {
        origFetch = window.fetch;
        window.fetch = async (url) => {
          const u = new URL(url.toString());
          calls.push({ url: u.toString() });
          const offset = Number(u.searchParams.get('offset'));
          return offset === 0
            ? pageResponse(makeItems(1, 500), 501)
            : pageResponse(makeItems(501, 501), 501);
        };

        const projects = await listProjects(config);

        expect(projects.items).to.have.length(501);
        expect(projects.items[500].projectId).to.equal('proj-501');
        expect(projects.incomplete).to.equal(false);
        const params = calls.map((c) => new URL(c.url).searchParams);
        expect(params.map((p) => p.get('offset'))).to.deep.equal(['0', '500']);
        expect(params.every((p) => p.get('limit') === '500')).to.equal(true);
      });

      it('flags the listing incomplete when a later page fails', async () => {
        origFetch = window.fetch;
        window.fetch = async (url) => {
          const offset = Number(new URL(url.toString()).searchParams.get('offset'));
          return offset === 0 ? pageResponse(makeItems(1, 500), 501) : new Response('', { status: 400 });
        };

        const projects = await listProjects(config);

        expect(projects.items).to.have.length(500);
        expect(projects.incomplete).to.equal(true);
      });

      it('flags the listing incomplete when the page cap is reached', async () => {
        origFetch = window.fetch;
        window.fetch = async (url) => {
          const offset = Number(new URL(url.toString()).searchParams.get('offset'));
          return pageResponse(makeItems(offset + 1, offset + 500), 1000000);
        };

        const projects = await listProjects(config);

        expect(projects.incomplete).to.equal(true);
        expect(projects.items.length).to.equal(500 * 20);
      });

      it('flags a failed first page as incomplete', async () => {
        origFetch = window.fetch;
        window.fetch = async () => new Response('', { status: 400 });

        const projects = await listProjects(config);

        expect(projects).to.deep.equal({ items: [], incomplete: true });
      });
    });
  });

  describe('serviceOptions', () => {
    it('propagates the incomplete flag from listProjects and listWorkflows', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('', { status: 400 });
      const service = {
        org, site, env: 'prod', origin: 'https://api.smartling.com', accountUid: 'acct-direct', projectId: 'p',
      };

      const projectResult = await serviceOptions.find((o) => o.key === 'projectId').fetch(service);
      const workflowResult = await serviceOptions.find((o) => o.key === 'workflowUid').fetch(service);

      expect(projectResult.incomplete).to.equal(true);
      expect(workflowResult.incomplete).to.equal(true);
    });

    it('exposes a projectId option whose fetch maps listProjects to {value, label}', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-1')) {
          return new Response(JSON.stringify({ response: { data: { accountUid: 'acct-1' } } }), { status: 200 });
        }
        if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) {
          return new Response(JSON.stringify({
            response: { data: { items: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }] } },
          }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      };

      const option = serviceOptions.find((o) => o.key === 'projectId');
      expect(option.label).to.equal('Project');
      expect(option.dependsOn).to.equal(undefined);

      const result = await option.fetch({
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1',
      });
      expect(result).to.deep.equal({
        items: [{ value: 'proj-1', label: 'Marketing Site' }],
        incomplete: false,
      });
    });

    it('exposes an autoAuthorize option with static Disabled/Enabled choices and no enabledWhen', async () => {
      const option = serviceOptions.find((o) => o.key === 'autoAuthorize');
      expect(option.label).to.equal('Auto-authorize');
      expect(option.enabledWhen).to.equal(undefined);
      expect(option.dependsOn).to.equal(undefined);

      const items = await option.fetch();
      expect(items).to.deep.equal([
        { value: 'no', label: 'Disabled' },
        { value: 'yes', label: 'Enabled' },
      ]);
    });

    it('exposes a workflowUid option that lists a project default ahead of the workflows', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-1')) {
          return new Response(JSON.stringify({ response: { data: { accountUid: 'acct-1' } } }), { status: 200 });
        }
        if (u.includes('/workflows-api/v3/accounts/acct-1/workflows')) {
          return workflowItemsResponse([{
            workflowUid: 'wf-1', workflowName: 'Default', projectId: null, localePairs: [{ targetLocaleIds: ['fr-FR'] }],
          }]);
        }
        return new Response('{}', { status: 200 });
      };

      const option = serviceOptions.find((o) => o.key === 'workflowUid');
      expect(option.label).to.equal('Workflow');
      expect(option.dependsOn).to.deep.equal(['projectId']);

      const result = await option.fetch({
        org, site, env: 'prod', origin: 'https://api.smartling.com', projectId: 'proj-1',
      });
      expect(result).to.deep.equal({
        items: [
          { value: '', label: 'Project default' },
          { value: 'wf-1', label: 'Default' },
        ],
        incomplete: false,
      });
    });

    it('only enables the workflowUid option when autoAuthorize is yes', () => {
      const option = serviceOptions.find((o) => o.key === 'workflowUid');

      expect(option.enabledWhen({ autoAuthorize: 'yes' })).to.equal(true);
      expect(option.enabledWhen({ autoAuthorize: 'no' })).to.equal(false);
      expect(option.enabledWhen({})).to.equal(false);
      expect(option.enabledWhen(undefined)).to.equal(false);
    });
  });

  describe('listWorkflows', () => {
    const pairs = [{ targetLocaleIds: ['fr-FR'] }];
    const config = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', accountUid: 'acct-direct', projectId: 'proj-1',
    };

    it('resolves no items when neither accountUid nor projectId is configured', async () => {
      expect(await listWorkflows({
        org, site, env: 'prod', origin: 'https://api.smartling.com',
      })).to.deep.equal({ items: [], incomplete: false });
    });

    it('runs a project search plus CUSTOM and LOCKED account searches', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch(() => workflowItemsResponse([]));

      await listWorkflows(config);

      const bodies = calls.filter((c) => c.url.includes('/workflows-api/v3/accounts/acct-direct/workflows'))
        .map((c) => c.body);
      expect(bodies).to.have.members([
        '{"projectId":"proj-1","limit":500}',
        '{"localePairManagementType":"CUSTOM","limit":500}',
        '{"localePairManagementType":"LOCKED","limit":500}',
      ]);
      expect(calls.some((c) => c.url.includes('/projects-api/v2/projects/'))).to.equal(false);
    });

    it('skips the project search when no projectId is set', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch(() => workflowItemsResponse([]));

      await listWorkflows({ ...config, projectId: undefined });

      const bodies = calls.filter((c) => c.url.includes('/workflows-api/')).map((c) => c.body);
      expect(bodies).to.have.members([
        '{"localePairManagementType":"CUSTOM","limit":500}',
        '{"localePairManagementType":"LOCKED","limit":500}',
      ]);
    });

    it('merges the searches, drops other-project workflows, and dedupes by workflowUid', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch((body) => {
        if (body.projectId) {
          return workflowItemsResponse([
            { workflowUid: 'wf-mine', workflowName: 'My Project', projectId: 'proj-1', localePairs: pairs },
          ]);
        }
        if (body.localePairManagementType === 'CUSTOM') {
          return workflowItemsResponse([
            { workflowUid: 'wf-account', workflowName: 'Account Default', projectId: null, localePairs: pairs },
            { workflowUid: 'wf-mine', workflowName: 'My Project', projectId: 'proj-1', localePairs: pairs },
            { workflowUid: 'wf-other', workflowName: 'Other Project', projectId: 'proj-2', localePairs: pairs },
          ]);
        }
        return workflowItemsResponse([
          { workflowUid: 'wf-account', workflowName: 'Account Default', projectId: null, localePairs: pairs },
        ]);
      });

      const workflows = await listWorkflows(config);

      expect(workflows).to.deep.equal({
        items: [
          { workflowUid: 'wf-mine', workflowName: 'My Project' },
          { workflowUid: 'wf-account', workflowName: 'Account Default' },
        ],
        incomplete: false,
      });
    });

    it('excludes workflows with no locale pairs', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch((body) => (body.localePairManagementType === 'CUSTOM'
        ? workflowItemsResponse([
          { workflowUid: 'wf-null', workflowName: 'Null pairs', localePairs: null },
          { workflowUid: 'wf-empty', workflowName: 'Empty pairs', localePairs: [] },
          { workflowUid: 'wf-ok', workflowName: 'Usable', localePairs: pairs },
        ])
        : workflowItemsResponse([])));

      const workflows = await listWorkflows(config);

      expect(workflows.items).to.deep.equal([{ workflowUid: 'wf-ok', workflowName: 'Usable' }]);
    });

    it('flags the listing incomplete when totalCount exceeds the returned items', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch((body) => (body.localePairManagementType === 'LOCKED'
        ? workflowItemsResponse([{ workflowUid: 'wf-1', workflowName: 'Default', localePairs: pairs }], 501)
        : workflowItemsResponse([])));

      const workflows = await listWorkflows(config);

      expect(workflows.items).to.have.length(1);
      expect(workflows.incomplete).to.equal(true);
    });

    it('keeps results from the other searches but flags incomplete when one search fails', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockWorkflowSearch((body) => (body.localePairManagementType === 'CUSTOM'
        ? new Response('', { status: 403 })
        : workflowItemsResponse([{ workflowUid: 'wf-1', workflowName: 'Default', localePairs: pairs }])));

      const workflows = await listWorkflows(config);

      expect(workflows).to.deep.equal({
        items: [{ workflowUid: 'wf-1', workflowName: 'Default' }],
        incomplete: true,
      });
    });

    it('falls back to discovering the accountUid via the deprecated projectId when accountUid is absent', async () => {
      origFetch = window.fetch;
      window.fetch = async (url, opts = {}) => {
        const u = url.toString();
        calls.push({ url: u, method: opts.method, body: opts.body });

        if (u.includes('/projects-api/v2/projects/proj-1')) {
          return new Response(JSON.stringify({ response: { data: { accountUid: 'acct-1' } } }), { status: 200 });
        }
        if (u.includes('/workflows-api/v3/accounts/acct-1/workflows')) {
          return workflowItemsResponse([{
            workflowUid: 'wf-1', workflowName: 'Default', projectId: null, localePairs: pairs,
          }]);
        }
        return new Response('{}', { status: 200 });
      };

      const workflows = await listWorkflows({ ...config, accountUid: undefined });

      expect(workflows.items).to.deep.equal([{ workflowUid: 'wf-1', workflowName: 'Default' }]);
      expect(calls.some((c) => c.url.includes('/projects-api/v2/projects/proj-1'))).to.equal(true);
    });

    it('flags the listing incomplete when the deprecated projectId lookup fails', async () => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockProjectDetails(() => new Response('', { status: 403 }));

      const workflows = await listWorkflows({ ...config, accountUid: undefined });

      expect(workflows).to.deep.equal({ items: [], incomplete: true });
      expect(calls.some((c) => c.url.includes('/workflows-api/'))).to.equal(false);
    });
  });

  describe('checkWorkflowCoverage', () => {
    const service = {
      org, site, env: 'prod', origin: 'https://api.smartling.com', accountUid: 'acct-1', projectId: 'proj-1',
    };
    const langs = [{ code: 'fr-FR' }, { code: 'de-DE' }];
    const workflow = (localePairs) => ({ workflowUid: 'wf-1', workflowName: 'WF', localePairs });

    beforeEach(() => {
      origFetch = window.fetch;
      window.fetch = async () => new Response('{}', { status: 200 });
      mockProjectDetails(() => projectDataResponse({ sourceLocaleId: 'en-US' }));
    });

    it('passes when the workflow covers every target locale', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([workflow([
        { sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR'] },
        { sourceLocaleId: 'en-US', targetLocaleIds: ['de-DE', 'es-ES'] },
      ])]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({});
      const search = calls.find((c) => c.url.includes('/workflows-api/v3/accounts/acct-1/workflows'));
      expect(search.method).to.equal('POST');
      expect(search.body).to.equal('{"workflowUids":["wf-1"],"limit":1}');
    });

    it('lists the locales the workflow does not cover', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([workflow([
        { sourceLocaleId: 'en-US', targetLocaleIds: ['es-ES'] },
      ])]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({ error: 'Smartling workflow "WF" doesn\'t cover: fr-FR, de-DE.' });
    });

    it('ignores locale pairs from a source locale other than the project\'s', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([workflow([
        { sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR'] },
        { sourceLocaleId: 'fr-FR', targetLocaleIds: ['de-DE'] },
      ])]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({ error: 'Smartling workflow "WF" doesn\'t cover: de-DE.' });
      expect(calls.some((c) => c.url.includes('/projects-api/v2/projects/proj-1'))).to.equal(true);
    });

    it('reuses the project details fetched to resolve a deprecated projectId-only account', async () => {
      mockProjectDetails(() => projectDataResponse({ accountUid: 'acct-1', sourceLocaleId: 'en-US' }));
      mockWorkflowSearch(() => workflowItemsResponse([workflow([
        { sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR', 'de-DE'] },
      ])]));

      const result = await checkWorkflowCoverage({
        service: { ...service, accountUid: undefined }, workflowUid: 'wf-1', langs,
      });

      expect(result).to.deep.equal({});
      expect(calls.filter((c) => c.url.includes('/projects-api/v2/projects/proj-1')).length).to.equal(1);
    });

    it('reports a project source locale that cannot be resolved', async () => {
      mockProjectDetails(() => new Response('', { status: 403 }));
      mockWorkflowSearch(() => workflowItemsResponse([workflow([
        { sourceLocaleId: 'en-US', targetLocaleIds: ['fr-FR', 'de-DE'] },
      ])]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({
        error: 'Could not verify the Smartling workflow. The Smartling project\'s source locale could not be resolved.',
      });
    });

    it('rejects a workflow with no locale pairs', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([workflow(null)]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({
        error: 'Smartling workflow "WF" has no locale pairs and can\'t authorize jobs.',
      });
    });

    it('falls back to the workflowUid when the workflow has no name', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([{ workflowUid: 'wf-1', localePairs: [] }]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result.error).to.equal('Smartling workflow "wf-1" has no locale pairs and can\'t authorize jobs.');
    });

    it('reports a workflow that was not found', async () => {
      mockWorkflowSearch(() => workflowItemsResponse([]));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({ error: 'Smartling workflow wf-1 was not found.' });
    });

    it('reports a failed workflow lookup', async () => {
      mockWorkflowSearch(() => new Response('', { status: 403 }));

      const result = await checkWorkflowCoverage({ service, workflowUid: 'wf-1', langs });

      expect(result).to.deep.equal({
        error: 'Could not verify the Smartling workflow. The workflow lookup failed (403).',
      });
    });

    it('reports an account that cannot be resolved', async () => {
      const result = await checkWorkflowCoverage({
        service: { ...service, accountUid: undefined, projectId: undefined },
        workflowUid: 'wf-1',
        langs,
      });

      expect(result).to.deep.equal({
        error: 'Could not verify the Smartling workflow. The Smartling account could not be resolved.',
      });
    });
  });
});

describe('translationProgress', () => {
  [
    [10, 0, 1, 0],
    [10, 5, 1, 55],
    [10, 9, 0, 90],
    [10, 0, 0, 0],
    [10, 0, 10, 100],
    [1000000, 999999, 0, 99],
  ].forEach(([total, completed, excluded, expected]) => {
    it(`total ${total}, completed ${completed}, excluded ${excluded} -> ${expected}%`, () => {
      expect(translationProgress({
        totalStringCount: total, completedStringCount: completed, excludedStringCount: excluded,
      })).to.equal(expected);
    });
  });
});
