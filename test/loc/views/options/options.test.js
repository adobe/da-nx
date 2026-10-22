import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import '../../../../nx/blocks/loc/views/options/options.js';
import {
  filterLangsBySource,
  formatConfig,
  formatLangs,
  finalizeOptions,
  getProjectSource,
} from '../../../../nx/blocks/loc/views/options/utils/utils.js';

// Dynamic-expression import (not a literal string) so @web/dev-server-import-maps
// does not rewrite this to ...?wds-import-map=0. See test/nx2/utils/api.test.js.
const imsPath = '../../../../nx2/utils/ims.js';
const { resetMockIms } = await import(imsPath);

const org = 'acme';
const site = 'site1';

let origFetch;

function installFetch(handler) {
  origFetch = window.fetch;
  window.fetch = async (url, opts = {}) => handler(url.toString(), opts);
}

function restoreFetch() {
  if (origFetch) window.fetch = origFetch;
  origFetch = null;
}

function globalLinkHandler(projects) {
  return (u) => {
    if (u.includes('/integrations/globallink/login')) {
      return new Response(JSON.stringify({ access_token: 'gl-token' }), { status: 200 });
    }
    if (u.includes('/rest/v0/projects')) {
      return new Response(JSON.stringify(projects), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
}

function smartlingHandler({ projects = [], workflows = [] } = {}) {
  return (u) => {
    if (u.includes('/integrations/smartling/login')) {
      return new Response(JSON.stringify({
        response: { data: { accessToken: 'sl-token', refreshToken: 'sl-refresh' } },
      }), { status: 200 });
    }
    if (u.includes('/projects-api/v2/projects/proj-1')) {
      return new Response(JSON.stringify({
        response: { data: { accountUid: 'acct-1' } },
      }), { status: 200 });
    }
    if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) {
      return new Response(JSON.stringify({
        response: { data: { items: projects } },
      }), { status: 200 });
    }
    if (u.includes('/workflows-api/v3/accounts/acct-1/workflows')) {
      return new Response(JSON.stringify({
        response: { data: { items: workflows } },
      }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
}

function createSmartlingOptionsEl() {
  const el = document.createElement('nx-loc-options');
  el.project = { org, site, urls: [] };
  el._siteOptions = { 'translation.service.all.env': 'prod' };
  el._siteLangs = [{ code: 'fr', activeAction: { value: 'translate' } }];
  el._siteConfig = {
    service: {
      name: 'Smartling',
      envs: { prod: { origin: 'https://api.smartling.com', projectId: 'proj-1' } },
    },
  };
  return el;
}

function createOptionsEl() {
  const el = document.createElement('nx-loc-options');
  el.project = { org, site, urls: [] };
  el._siteOptions = { 'translation.service.all.env': 'prod' };
  el._siteLangs = [{ code: 'fr', activeAction: { value: 'translate' } }];
  el._siteConfig = {
    service: {
      name: 'GlobalLink',
      envs: { prod: { endpoint: 'https://real-globallink.example.com' } },
    },
  };
  return el;
}

describe('GLaaS MPC environment configuration', () => {
  ['stage', 'prod'].forEach((env) => {
    it(`selects the ${env} MPC host independently of preview`, () => {
      const { config } = formatConfig({
        config: {
          data: [
            { key: 'translation.service.name', value: 'GLaaS' },
            { key: 'translation.service.stage.mpc', value: 'mpc-stage.example' },
            { key: 'translation.service.prod.mpc', value: 'mpc-prod.example' },
            { key: 'translation.service.stage.preview', value: 'preview-stage.example' },
            { key: 'translation.service.prod.preview', value: 'preview-prod.example' },
          ],
        },
      });
      const { options } = finalizeOptions(
        config,
        { 'translation.service.all.env': env },
        [{ code: 'fr', activeAction: { value: 'translate' } }],
        [],
      );
      expect(options.service).to.include({
        name: 'GLaaS',
        env,
        mpc: `mpc-${env}.example`,
        preview: `preview-${env}.example`,
      });
    });
  });
});

describe('NxLocOptions - loadConnectorServiceOptions', () => {
  beforeEach(() => {
    resetMockIms();
    sessionStorage.clear();
  });

  afterEach(() => {
    restoreFetch();
    sessionStorage.clear();
  });

  it('seeds projectId to the first fetched project when the config sheet left it unset', async () => {
    installFetch(globalLinkHandler([
      { projectId: 42, name: 'Marketing Site', enabled: true },
      { projectId: 43, name: 'Other Site', enabled: true },
    ]));
    const el = createOptionsEl();

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('42');
    expect(el._options.service.projectId).to.equal('42');
    expect(el._serviceOptions[0].items).to.deep.equal([
      { value: '42', label: 'Marketing Site' },
      { value: '43', label: 'Other Site' },
    ]);
  });

  it('preserves a projectId that still matches a fetched project', async () => {
    installFetch(globalLinkHandler([
      { projectId: 42, name: 'Marketing Site', enabled: true },
      { projectId: 43, name: 'Other Site', enabled: true },
    ]));
    const el = createOptionsEl();
    el._siteConfig.service.envs.prod.projectId = '43';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('43');
    expect(el._options.service.projectId).to.equal('43');
  });

  it('keeps a configured projectId when the project lookup returns nothing', async () => {
    installFetch(smartlingHandler({ projects: [] }));
    const el = createSmartlingOptionsEl();

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('proj-1');
    expect(el._options.service.projectId).to.equal('proj-1');
  });

  it('keeps a saved projectId missing from an incomplete project listing', async () => {
    const base = smartlingHandler({
      projects: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }],
    });
    installFetch((u, opts) => {
      if (u.includes('/projects-api/v2/projects/proj-501')) {
        return new Response(JSON.stringify({
          response: { data: { accountUid: 'acct-1' } },
        }), { status: 200 });
      }
      if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) {
        const offset = new URL(u).searchParams.get('offset');
        if (offset !== '0') return new Response('', { status: 400 });
        return new Response(JSON.stringify({
          response: {
            data: {
              totalCount: 501,
              items: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }],
            },
          },
        }), { status: 200 });
      }
      return base(u, opts);
    });
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.projectId = 'proj-501';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('proj-501');
    expect(el._serviceOptions[0].items.map((i) => i.value)).to.include('proj-501');
  });

  it('overrides a projectId that no longer matches any fetched project', async () => {
    installFetch(globalLinkHandler([{ projectId: 42, name: 'Marketing Site', enabled: true }]));
    const el = createOptionsEl();
    el._siteConfig.service.envs.prod.projectId = '99';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('42');
    expect(el._options.service.projectId).to.equal('42');
  });

  it('leaves projectId unset when no projects are returned', async () => {
    installFetch(globalLinkHandler([]));
    const el = createOptionsEl();

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal(undefined);
    expect(el._serviceOptions[0].items).to.deep.equal([]);
  });

  it('falls back to disabled/empty options when connect throws', async () => {
    installFetch(() => { throw new Error('network down'); });
    const el = createOptionsEl();
    el._siteConfig.service.envs.prod.projectId = '99';

    await el.loadConnectorServiceOptions();

    expect(el._serviceOptions[0].items).to.deep.equal([]);
    expect(el._siteConfig.service.envs.prod.projectId).to.equal('99');
  });

  it('falls back to disabled/empty options when fetch throws after connect succeeds', async () => {
    installFetch((u) => {
      if (u.includes('/integrations/globallink/login')) {
        return new Response(JSON.stringify({ access_token: 'gl-token' }), { status: 200 });
      }
      if (u.includes('/rest/v0/projects')) throw new Error('network down');
      return new Response('{}', { status: 200 });
    });
    const el = createOptionsEl();

    await el.loadConnectorServiceOptions();

    expect(el._serviceOptions[0].items).to.deep.equal([]);
  });

  it('is a no-op for connectors that do not export serviceOptions', async () => {
    const el = createOptionsEl();
    el._siteConfig.service.name = 'Google';

    await el.loadConnectorServiceOptions();

    expect(el._serviceOptions).to.equal(undefined);
  });

  it('fetches only select options and leaves free-text values untouched', async () => {
    installFetch((u) => {
      if (u.includes('/integrations/translated/status')) {
        return new Response(JSON.stringify({ connected: true }), { status: 200 });
      }
      if (u.endsWith('/v2/symbol/service-type-names')) {
        return new Response(JSON.stringify([{ name: 'professional', human_enabled: true }]), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    const el = createOptionsEl();
    el._siteConfig.service = { name: 'Translated', envs: { prod: { instructions: 'Be formal.' } } };

    await el.loadConnectorServiceOptions();

    const envConfig = el._siteConfig.service.envs.prod;
    expect(envConfig.serviceType).to.equal('professional');
    expect(envConfig.instructions).to.equal('Be formal.');
    expect(envConfig).to.not.have.property('references');
    expect(el._options.service.instructions).to.equal('Be formal.');
  });

  it('matches a configured default service type regardless of case', async () => {
    installFetch((u) => {
      if (u.includes('/integrations/translated/status')) {
        return new Response(JSON.stringify({ connected: true }), { status: 200 });
      }
      if (u.endsWith('/v2/symbol/service-type-names')) {
        return new Response(JSON.stringify([
          { name: 'economy', human_enabled: true },
          { name: 'professional', human_enabled: true },
        ]), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    const el = createOptionsEl();
    el._siteConfig.service = { name: 'Translated', envs: { prod: { serviceType: 'Professional' } } };

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.serviceType).to.equal('professional');
    expect(el._options.service.serviceType).to.equal('professional');
  });

  it('stores a free-text service option edit in the project options', async () => {
    const el = createOptionsEl();
    el.updateOptions();
    el.handleChangeServiceOption({ target: { dataset: { key: 'instructions' }, value: 'Be formal.' } });

    expect(el._options.service.instructions).to.equal('Be formal.');
  });
});

describe('filterLangsBySource', () => {
  const lang = (name, location, actions, extra = {}) => {
    const orderedActions = actions.map((value) => ({ value, name: value }));
    return { name, location, orderedActions, activeAction: orderedActions[0], ...extra };
  };

  const langs = () => [
    lang('Global English', '/global', ['rollout', 'skip']),
    lang('EU English', '/eu', ['rollout', 'skip']),
    lang('Dutch', '/nl-nl', ['translate', 'skip'], { source: '/en-nl' }),
    lang('German', '/de', ['translate', 'rollout', 'skip']),
  ];
  const names = (result) => result.map((row) => row.name);

  it('keeps rollout only for the row whose location is the root', () => {
    const result = filterLangsBySource({ langs: langs(), sourceLocation: '/eu', defaultLocation: '/global' });
    expect(names(result)).to.deep.equal(['EU English']);
  });

  it('keeps translate for rows whose source is the root', () => {
    const result = filterLangsBySource({ langs: langs(), sourceLocation: '/en-nl', defaultLocation: '/global' });
    expect(names(result)).to.deep.equal(['Dutch']);
    expect(result[0].orderedActions.map((a) => a.value)).to.deep.equal(['translate', 'skip']);
  });

  it('uses the default location for rows without a source', () => {
    const result = filterLangsBySource({ langs: langs(), sourceLocation: '/global', defaultLocation: '/global' });
    expect(names(result)).to.deep.equal(['Global English', 'German']);
  });

  it('keeps rollout on a row when translate is kept for it', () => {
    const result = filterLangsBySource({ langs: langs(), sourceLocation: '/global', defaultLocation: '/global' });
    const german = result.find((row) => row.name === 'German');
    expect(german.orderedActions.map((a) => a.value)).to.deep.equal(['translate', 'rollout', 'skip']);
  });

  it('resets the active action to the first remaining action', () => {
    const result = filterLangsBySource({
      langs: [lang('German', '/de', ['translate', 'rollout', 'skip'])],
      sourceLocation: '/de',
      defaultLocation: '/global',
    });
    expect(result[0].orderedActions.map((a) => a.value)).to.deep.equal(['rollout', 'skip']);
    expect(result[0].activeAction.value).to.equal('rollout');
  });

  it('does not mutate the supplied rows', () => {
    const input = langs();
    filterLangsBySource({ langs: input, sourceLocation: '/eu', defaultLocation: '/global' });
    expect(input).to.have.length(4);
    expect(input[0].orderedActions).to.have.length(2);
  });
});

describe('blank locales cells', () => {
  const rows = () => ([
    {
      name: 'Dutch', code: 'nl', source: '/en-nl', location: '/nl-nl', locales: '', actions: 'Translate, Skip',
    },
    { name: 'EU Rollout', code: 'en', location: '/eu', locales: '/en-nl, /en-de', actions: 'Rollout, Skip' },
  ]);

  it('formatLangs turns a blank locales cell into undefined and still splits real ones', () => {
    const [dutch, eu] = formatLangs(rows(), {});
    expect(dutch.locales).to.equal(undefined);
    expect(eu.locales.map((l) => l.code)).to.deep.equal(['/en-nl', '/en-de']);
  });

  it('finalizeOptions does not throw for a translate row with a blank locales cell', () => {
    const langs = formatLangs(rows(), {}).filter((lang) => lang.name === 'Dutch');
    const config = { service: { name: 'Google', envs: { prod: {} } } };
    const options = { 'translation.service.all.env': 'prod' };

    const { langs: result } = finalizeOptions(config, options, langs, [{ suppliedPath: '/en-nl/a' }]);

    expect(result).to.have.length(1);
    expect(result[0].action).to.equal('translate');
    expect(result[0].locales).to.equal(undefined);
  });
});

describe('finalizeOptions - project source locations', () => {
  const config = { service: { name: 'Google', envs: { prod: {} } } };
  const translateLang = () => ({
    name: 'Dutch',
    code: 'nl',
    location: '/nl',
    source: '/en-nl',
    activeAction: { value: 'translate' },
    locales: [],
  });
  const options = (location) => ({
    'translation.service.all.env': 'prod',
    'source.language': { name: 'EU English', code: 'en', location },
  });

  it('skips sync when the URL is under the detected root', () => {
    const { view } = finalizeOptions(
      config,
      options('/eu'),
      [translateLang()],
      [{ suppliedPath: '/eu/a' }],
      ['/eu'],
    );
    expect(view).to.equal('translate');
  });

  it('uses persisted locations over options and langs', () => {
    const urls = [{ suppliedPath: '/en-nl/a' }];
    const withRow = finalizeOptions(
      config,
      options('/eu'),
      [translateLang()],
      urls,
      ['/eu', '/en-nl'],
    );
    const withoutRow = finalizeOptions(
      config,
      options('/eu'),
      [translateLang()],
      urls,
      ['/eu'],
    );
    expect(withRow.view).to.equal('translate');
    expect(withoutRow.view).to.equal('sync');
  });

  it('derives locations from options and langs when none are persisted', () => {
    const { view } = finalizeOptions(
      config,
      options('/eu'),
      [translateLang()],
      [{ suppliedPath: '/en-nl/a' }],
    );
    expect(view).to.equal('translate');
  });

  it('does not treat a sibling prefix as inside the source location', () => {
    const { view } = finalizeOptions(
      config,
      options('/en'),
      [{ ...translateLang(), source: undefined }],
      [{ suppliedPath: '/en-gb/a' }],
      ['/en'],
    );
    expect(view).to.equal('sync');
  });
});

describe('getProjectSource', () => {
  const langs = [
    { name: 'Global English', code: 'en', location: '/global' },
    { name: 'EU English', code: 'en', location: '/eu' },
  ];
  const defaultSourceLang = { name: 'Global English', code: 'en', location: '/global' };
  const persisted = { name: 'EU English', code: 'en', location: '/eu' };

  it('uses the persisted source even if the URLs or config now say otherwise', () => {
    const project = { detectedSource: persisted, urls: [{ suppliedPath: '/global/a' }] };
    const result = getProjectSource({ project, enabled: false, langs, defaultSourceLang });
    expect(result).to.deep.equal({ sourceLang: persisted, detected: true });
  });

  it('keeps the configured source when validate persisted null', () => {
    const project = { detectedSource: null, urls: [{ suppliedPath: '/eu/a' }] };
    const result = getProjectSource({ project, enabled: true, langs, defaultSourceLang });
    expect(result).to.deep.equal({ sourceLang: defaultSourceLang, detected: false });
  });

  it('resolves from URLs for projects without a persisted source', () => {
    const project = { urls: [{ suppliedPath: '/eu/a' }] };
    const result = getProjectSource({ project, enabled: true, langs, defaultSourceLang });
    expect(result.detected).to.equal(true);
    expect(result.sourceLang.location).to.equal('/eu');
  });

  it('does not detect for projects without a persisted source when the flag is off', () => {
    const project = { urls: [{ suppliedPath: '/eu/a' }] };
    const result = getProjectSource({ project, enabled: false, langs, defaultSourceLang });
    expect(result.detected).to.equal(false);
  });
});

describe('NxLocOptions - Smartling autoAuthorize default', () => {
  beforeEach(() => {
    resetMockIms();
    sessionStorage.clear();
  });

  afterEach(() => {
    restoreFetch();
    sessionStorage.clear();
  });

  it('preserves autoAuthorize=yes from the config sheet as the enabled selection', async () => {
    installFetch(smartlingHandler({
      projects: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }],
    }));
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.autoAuthorize).to.equal('yes');
    expect(el._options.service.autoAuthorize).to.equal('yes');
  });

  it('preserves autoAuthorize=no from the config sheet as the disabled selection', async () => {
    installFetch(smartlingHandler({
      projects: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }],
    }));
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.autoAuthorize = 'no';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.autoAuthorize).to.equal('no');
    expect(el._options.service.autoAuthorize).to.equal('no');
  });

  it('defaults to disabled when the config sheet leaves autoAuthorize unset', async () => {
    installFetch(smartlingHandler({
      projects: [{ projectId: 'proj-1', projectName: 'Marketing Site', archived: false }],
    }));
    const el = createSmartlingOptionsEl();

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.autoAuthorize).to.equal('no');
    expect(el._options.service.autoAuthorize).to.equal('no');
  });
});

describe('NxLocOptions - handleChangeServiceOption reload', () => {
  beforeEach(() => {
    resetMockIms();
    sessionStorage.clear();
  });

  afterEach(() => {
    restoreFetch();
    sessionStorage.clear();
  });

  function smartlingHandlerWithTwoProjects() {
    return (u) => {
      if (u.includes('/integrations/smartling/login')) {
        return new Response(JSON.stringify({
          response: { data: { accessToken: 'sl-token', refreshToken: 'sl-refresh' } },
        }), { status: 200 });
      }
      if (u.includes('/projects-api/v2/projects/proj-1')) {
        return new Response(JSON.stringify({ response: { data: { accountUid: 'acct-1' } } }), { status: 200 });
      }
      if (u.includes('/accounts-api/v2/accounts/acct-1/projects')) {
        return new Response(JSON.stringify({
          response: {
            data: {
              items: [
                { projectId: 'proj-1', projectName: 'Project One', archived: false },
                { projectId: 'proj-2', projectName: 'Project Two', archived: false },
              ],
            },
          },
        }), { status: 200 });
      }
      if (u.includes('/workflows-api/v3/accounts/acct-1/workflows')) {
        return new Response(JSON.stringify({
          response: {
            data: {
              items: [
                { workflowUid: 'wf-1', workflowName: 'Project One Workflow', projectId: 'proj-1' },
                { workflowUid: 'wf-2', workflowName: 'Project Two Workflow', projectId: 'proj-2' },
                { workflowUid: 'wf-account', workflowName: 'Account Default', projectId: null },
              ],
            },
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };
  }

  it('refetches and refilters workflowUid to the newly selected project when projectId changes', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-1';
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';
    el._siteConfig.service.envs.prod.workflowUid = 'wf-1';

    await el.loadConnectorServiceOptions();

    const workflowOption = () => el._serviceOptions.find((o) => o.key === 'workflowUid');
    expect(workflowOption().items).to.deep.equal([
      { value: 'wf-1', label: 'Project One Workflow' },
      { value: 'wf-account', label: 'Account Default' },
    ]);

    const reloaded = new Promise((resolve) => {
      const original = el.loadConnectorServiceOptions.bind(el);
      el.loadConnectorServiceOptions = async (...args) => {
        const result = await original(...args);
        resolve();
        return result;
      };
    });
    el.handleChangeServiceOption({ target: { dataset: { key: 'projectId' }, value: 'proj-2' } });
    await reloaded;

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('proj-2');
    expect(workflowOption().items).to.deep.equal([
      { value: 'wf-2', label: 'Project Two Workflow' },
      { value: 'wf-account', label: 'Account Default' },
    ]);
    // wf-1 is no longer valid for proj-2, so workflowUid is reseeded to the first
    // choice among proj-2's own filtered options.
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-2');
  });

  it('does not seed workflowUid while autoAuthorize is off', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-1';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.autoAuthorize).to.equal('no');
    expect(el._siteConfig.service.envs.prod.workflowUid).to.be.undefined;
    expect(el._options.service.workflowUid).to.be.undefined;
  });

  function onNextReload(el) {
    return new Promise((resolve) => {
      const original = el.loadConnectorServiceOptions.bind(el);
      el.loadConnectorServiceOptions = async (...args) => {
        const result = await original(...args);
        resolve();
        return result;
      };
    });
  }

  it('replaces a stale workflowUid when autoAuthorize is enabled after a project change', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-2';
    el._siteConfig.service.envs.prod.workflowUid = 'wf-1';

    await el.loadConnectorServiceOptions();
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');

    const reloaded = onNextReload(el);
    el.handleChangeServiceOption({ target: { dataset: { key: 'autoAuthorize' }, value: 'yes' } });
    await reloaded;

    expect(el._siteConfig.service.envs.prod.autoAuthorize).to.equal('yes');
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-2');
    expect(el._options.service.workflowUid).to.equal('wf-2');
  });

  it('seeds an unset workflowUid when autoAuthorize is enabled', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-1';

    await el.loadConnectorServiceOptions();
    expect(el._siteConfig.service.envs.prod.workflowUid).to.be.undefined;

    const reloaded = onNextReload(el);
    el.handleChangeServiceOption({ target: { dataset: { key: 'autoAuthorize' }, value: 'yes' } });
    await reloaded;

    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');
    expect(el._options.service.workflowUid).to.equal('wf-1');
  });

  it('refetches workflows with the seeded project when projectId is unset', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('proj-1');
    const workflowOption = el._serviceOptions.find((o) => o.key === 'workflowUid');
    expect(workflowOption.items).to.deep.equal([
      { value: 'wf-1', label: 'Project One Workflow' },
      { value: 'wf-account', label: 'Account Default' },
    ]);
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');
  });

  it('refetches workflows when a saved project is gone and reseeded', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-gone';
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';

    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.projectId).to.equal('proj-1');
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');
  });

  it('does not refetch when the saved project is already known', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-2';
    el._siteConfig.service.envs.prod.autoAuthorize = 'no';

    let calls = 0;
    const original = el.loadConnectorServiceOptions.bind(el);
    el.loadConnectorServiceOptions = async (...args) => {
      calls += 1;
      return original(...args);
    };
    await el.loadConnectorServiceOptions();

    expect(calls).to.equal(1);
  });

  it('does not reload when only a non-flagged option is seeded', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.accountId = 'acct-1';
    el._siteConfig.service.envs.prod.projectId = 'proj-1';
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';

    let calls = 0;
    const original = el.loadConnectorServiceOptions.bind(el);
    el.loadConnectorServiceOptions = async (...args) => {
      calls += 1;
      return original(...args);
    };
    await el.loadConnectorServiceOptions();

    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');
    expect(calls).to.equal(1);
  });

  it('does not reload service options when a key without reloadServiceOptionsOnChange changes', async () => {
    installFetch(smartlingHandlerWithTwoProjects());
    const el = createSmartlingOptionsEl();
    el._siteConfig.service.envs.prod.projectId = 'proj-1';

    await el.loadConnectorServiceOptions();

    let reloadCount = 0;
    const original = el.loadConnectorServiceOptions.bind(el);
    el.loadConnectorServiceOptions = async (...args) => {
      reloadCount += 1;
      return original(...args);
    };

    el.handleChangeServiceOption({ target: { dataset: { key: 'workflowUid' }, value: 'wf-1' } });

    expect(reloadCount).to.equal(0);
    expect(el._siteConfig.service.envs.prod.workflowUid).to.equal('wf-1');
  });
});

describe('NxLocOptions - renderServiceOption enabledWhen', () => {
  function renderOption(el, option) {
    const container = document.createElement('div');
    render(el.renderServiceOption(option), container);
    return container;
  }

  it('renders a disabled "Not applicable" select when enabledWhen returns false', () => {
    const el = createOptionsEl();
    el._siteConfig.service.envs.prod.autoAuthorize = 'no';
    const option = {
      key: 'workflowUid',
      label: 'Workflow',
      items: [{ value: 'wf-1', label: 'Default' }],
      enabledWhen: (envConfig) => envConfig?.autoAuthorize === 'yes',
    };

    const container = renderOption(el, option);

    const select = container.querySelector('sl-select');
    expect(select.hasAttribute('disabled')).to.equal(true);
    expect(select.textContent.trim()).to.equal('Not applicable');
  });

  it('renders the normal populated select when enabledWhen returns true', () => {
    const el = createOptionsEl();
    el._siteConfig.service.envs.prod.autoAuthorize = 'yes';
    const option = {
      key: 'workflowUid',
      label: 'Workflow',
      items: [{ value: 'wf-1', label: 'Default' }],
      enabledWhen: (envConfig) => envConfig?.autoAuthorize === 'yes',
    };

    const container = renderOption(el, option);

    const select = container.querySelector('sl-select');
    expect(select.hasAttribute('disabled')).to.equal(false);
    expect(select.querySelectorAll('option')).to.have.lengthOf(1);
  });

  it('ignores enabledWhen for options that do not define it', () => {
    const el = createOptionsEl();
    const option = {
      key: 'projectId',
      label: 'Project',
      items: [{ value: '42', label: 'Marketing Site' }],
    };

    const container = renderOption(el, option);

    const select = container.querySelector('sl-select');
    expect(select.hasAttribute('disabled')).to.equal(false);
  });
});
