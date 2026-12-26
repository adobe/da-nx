import { expect } from '@esm-bundle/chai';
import { HLX_ADMIN, DA_ADMIN } from '../../../nx2/utils/utils.js';
import { fetchDaConfigs } from '../../../nx2/utils/daConfig.js';
import {
  calls, installFetch, restoreFetch,
} from '../mocks/fetch.js';
import { resetMockIms, setMockIms } from '../mocks/ims.js';
import {
  getEWFlags, isEWEnabled, isEwChatDisabled, isEwChatEnabled,
  getCoworkerConfig, isCoworkerEnabled, getManifestId, resolveHarness,
} from '../../../nx2/utils/ewFlags.js';

// getEWFlags -> daConfig.fetchDaConfigs -> api.js's config.get(), which
// probes isHlx6 (HLX_ADMIN/ping/...) before hitting the (legacy) config
// endpoint. `installFetch` (shared with api.test.js) handles that ping
// automatically for the single-response cases below. Where org and site
// need different bodies, window.fetch is assigned directly after
// restoreFetch() — same pattern api.test.js uses for its multi-response
// scenarios.
const installFlagsByPath = (byPath) => {
  restoreFetch();
  calls.length = 0;
  window.fetch = async (url) => {
    const u = url.toString();
    calls.push({ url: u, method: 'GET' });
    if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
    const match = Object.keys(byPath).find((path) => u.includes(path));
    const body = match ? byPath[match] : JSON.stringify({ flags: { data: [] } });
    return new Response(body, { status: 200 });
  };
};

describe('getEWFlags', () => {
  afterEach(() => restoreFetch());

  it('returns all ew.* flags merged from org and site configs', async () => {
    installFlagsByPath({
      '/flag-site1/': JSON.stringify({ flags: { data: [{ key: 'ew.canvasDefaultView', value: 'split' }] } }),
      '/flag-org1/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'true' }] } }),
    });
    const flags = await getEWFlags({ org: 'flag-org1', site: 'flag-site1' });
    expect(flags).to.deep.equal({ 'ew.enabled': 'true', 'ew.canvasDefaultView': 'split' });
  });

  it('site level flag overrides org level flag', async () => {
    installFlagsByPath({
      '/flag-site2/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'false' }] } }),
      '/flag-org2/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'true' }] } }),
    });
    const flags = await getEWFlags({ org: 'flag-org2', site: 'flag-site2' });
    expect(flags['ew.enabled']).to.equal('false');
  });

  it('returns empty object when no ew.* flags are present', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await getEWFlags({ org: 'flag-org3', site: 'flag-site3' })).to.deep.equal({});
  });

  it('ignores non-ew.* flags', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [{ key: 'other.flag', value: 'true' }] } }) });
    expect(await getEWFlags({ org: 'flag-org4', site: 'flag-site4' })).to.deep.equal({});
  });

  it('merges DA org flags with hlx6 site flags, site winning', async () => {
    const org = 'flag-org-hlx6';
    const site = 'site';
    installFetch({
      body: JSON.stringify({
        flags: { data: [{ key: 'ew.enabled', value: 'false' }, { key: 'ew.disableChat', value: 'true' }] },
      }),
    });
    await Promise.all(fetchDaConfigs({ org }));

    restoreFetch();
    installFetch({
      pingHlx6: true,
      body: JSON.stringify({ config: [], flags: [{ key: 'ew.enabled', value: 'true' }] }),
    });
    expect(await getEWFlags({ org, site })).to.deep.equal({ 'ew.enabled': 'true', 'ew.disableChat': 'true' });
    expect(calls.filter((call) => call.url.startsWith(DA_ADMIN))).to.have.lengthOf(0);
  });

  it('keeps hlx6 site flags when the DA org config request fails with a network error', async () => {
    const org = 'flag-org-hlx6-network';
    const site = 'site';
    installFetch();
    window.fetch = async (url) => {
      const u = url.toString();
      if (u.includes('/ping/')) {
        return new Response('', { status: 200, headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (u.includes('/sites/')) {
        return new Response(JSON.stringify({ config: [], flags: [{ key: 'ew.enabled', value: 'true' }] }), { status: 200 });
      }
      throw new TypeError('Failed to fetch');
    };
    expect(await getEWFlags({ org, site })).to.deep.equal({ 'ew.enabled': 'true' });
  });

  it('reads the flags of an hlx6 site config that has only a flags sheet', async () => {
    installFetch({ pingHlx6: true, body: JSON.stringify({ flags: [{ key: 'ew.enabled', value: 'true' }] }) });
    expect(await getEWFlags({ org: 'flag-org5', site: 'flag-site5' })).to.deep.equal({ 'ew.enabled': 'true' });
  });

  it('ignores the rows of an hlx6 site config whose only sheet is not flags', async () => {
    installFetch({ pingHlx6: true, body: JSON.stringify({ data: [{ key: 'ew.enabled', value: 'true' }] }) });
    expect(await getEWFlags({ org: 'flag-org6', site: 'flag-site6' })).to.deep.equal({});
  });

  it('reads single-sheet flags of legacy org and site configs, site winning', async () => {
    const flagsSheet = (data) => JSON.stringify({ ':type': 'sheet', ':sheetname': 'flags', data });
    installFlagsByPath({
      '/flag-site7/': flagsSheet([{ key: 'ew.enabled', value: 'false' }]),
      '/flag-org7/': flagsSheet([{ key: 'ew.enabled', value: 'true' }, { key: 'ew.disableChat', value: 'true' }]),
    });
    const flags = await getEWFlags({ org: 'flag-org7', site: 'flag-site7' });
    expect(flags).to.deep.equal({ 'ew.enabled': 'false', 'ew.disableChat': 'true' });
  });

  it('skips rows without a key', async () => {
    installFlagsByPath({
      '/flag-site8/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'true' }] } }),
      '/flag-org8/': JSON.stringify({ ':type': 'sheet', ':sheetname': 'flags', data: [{}] }),
    });
    expect(await getEWFlags({ org: 'flag-org8', site: 'flag-site8' })).to.deep.equal({ 'ew.enabled': 'true' });
  });
});

describe('isEWEnabled', () => {
  afterEach(() => restoreFetch());

  it('returns true when ew.enabled flag value is "true"', async () => {
    installFlagsByPath({
      '/ew-site1/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'true' }] } }),
    });
    expect(await isEWEnabled({ org: 'ew-org1', site: 'ew-site1' })).to.be.true;
  });

  it('returns false when ew.enabled flag value is "false"', async () => {
    installFlagsByPath({
      '/ew-site2/': JSON.stringify({ flags: { data: [{ key: 'ew.enabled', value: 'false' }] } }),
    });
    expect(await isEWEnabled({ org: 'ew-org2', site: 'ew-site2' })).to.be.false;
  });
});

describe('isEwChatDisabled', () => {
  afterEach(() => restoreFetch());

  it('returns true when ew.disableChat is set at org level but not site level', async () => {
    installFlagsByPath({
      '/dc-site1/': JSON.stringify({ flags: { data: [] } }),
      '/dc-org1/': JSON.stringify({ flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } }),
    });
    expect(await isEwChatDisabled({ org: 'dc-org1', site: 'dc-site1' })).to.be.true;
  });

  it('returns true when ew.disableChat is set at site level but not org level', async () => {
    installFlagsByPath({
      '/dc-site2/': JSON.stringify({ flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } }),
      '/dc-org2/': JSON.stringify({ flags: { data: [] } }),
    });
    expect(await isEwChatDisabled({ org: 'dc-org2', site: 'dc-site2' })).to.be.true;
  });

  it('returns false when ew.disableChat flag is not set at any level', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await isEwChatDisabled({ org: 'dc-org3', site: 'dc-site3' })).to.be.false;
  });
});

describe('isEwChatEnabled', () => {
  let userEnabled;

  beforeEach(() => {
    userEnabled = localStorage.getItem('nx2:ew-user-enabled');
    localStorage.removeItem('nx2:ew-user-enabled');
  });

  afterEach(() => {
    restoreFetch();
    if (userEnabled === null) localStorage.removeItem('nx2:ew-user-enabled');
    else localStorage.setItem('nx2:ew-user-enabled', userEnabled);
  });

  [
    { name: 'enabled org', flags: { 'ew.enabled': 'true' }, expected: true },
    { name: 'legacy org', flags: { 'ew.enabled': 'false' }, expected: false },
    { name: 'opted-in org', flags: {}, optIn: true, expected: true },
    {
      name: 'disabled org',
      flags: { 'ew.enabled': 'true', 'ew.disableChat': 'true' },
      expected: false,
    },
    {
      name: 'disabled opted-in org',
      flags: { 'ew.disableChat': 'true' },
      optIn: true,
      expected: false,
    },
  ].forEach(({ name, flags, optIn, expected }, index) => {
    it(`applies shared chat availability to an ${name}`, async () => {
      if (optIn) localStorage.setItem('nx2:ew-user-enabled', 'true');
      installFetch({
        body: JSON.stringify({
          flags: { data: Object.entries(flags).map(([key, value]) => ({ key, value })) },
        }),
      });
      expect(await isEwChatEnabled({ org: `chat-availability-${index}` })).to.equal(expected);
    });
  });

  it('requires an org even when the browser is opted in', async () => {
    localStorage.setItem('nx2:ew-user-enabled', 'true');
    expect(await isEwChatEnabled({})).to.be.false;
  });

  it('inherits org chat-disable flags unless the site explicitly overrides them', async () => {
    installFlagsByPath({
      '/chat-override/': JSON.stringify({
        flags: { data: [{ key: 'ew.disableChat', value: 'false' }] },
      }),
      '/chat-inherit/': JSON.stringify({ flags: { data: [] } }),
      '/chat-org/': JSON.stringify({
        flags: {
          data: [
            { key: 'ew.enabled', value: 'true' },
            { key: 'ew.disableChat', value: 'true' },
          ],
        },
      }),
    });
    expect(await isEwChatEnabled({ org: 'chat-org', site: 'chat-inherit' })).to.be.false;
    expect(await isEwChatEnabled({ org: 'chat-org', site: 'chat-override' })).to.be.true;
  });
});

describe('getCoworkerConfig', () => {
  afterEach(() => restoreFetch());

  it('returns the coworker enablement', async () => {
    installFlagsByPath({
      '/cw-site1/': JSON.stringify({
        flags: { data: [{ key: 'ew.coworker', value: 'true' }] },
      }),
    });
    expect(await getCoworkerConfig({ org: 'cw-org1', site: 'cw-site1' })).to.deep.equal({
      enabled: true,
    });
  });

  it('returns false default when no coworker flag is set', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await getCoworkerConfig({ org: 'cw-org2', site: 'cw-site2' })).to.deep.equal({
      enabled: false,
    });
  });
});

describe('isCoworkerEnabled', () => {
  afterEach(() => restoreFetch());

  it('returns true when ew.coworker flag value is "true"', async () => {
    installFlagsByPath({
      '/cw-site1/': JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } }),
    });
    expect(await isCoworkerEnabled({ org: 'cw-org1', site: 'cw-site1' })).to.be.true;
  });

  it('returns false when ew.coworker flag is not set at any level', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await isCoworkerEnabled({ org: 'cw-org2', site: 'cw-site2' })).to.be.false;
  });
});

// Global escape hatch (temporary, see resolveHarness's own comment): explicit
// 'false' routes to legacy da-agent instead of CMA, for an org still mid-migration.
describe('resolveHarness', () => {
  // Any org passes (no service-code check): the bridge only needs a tenant.
  beforeEach(() => setMockIms({ projectedProductContext: [{ prodCtx: { owningEntity: 'org-1', serviceCode: 'other' } }] }));
  afterEach(() => {
    restoreFetch();
    resetMockIms();
  });

  it('returns coworker for ew.coworker=true', async () => {
    installFlagsByPath({
      '/rh-site1/': JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } }),
    });
    expect(await resolveHarness({ org: 'rh-org1', site: 'rh-site1' })).to.equal('coworker');
  });

  it('returns legacy for ew.coworker=false (the escape hatch)', async () => {
    installFlagsByPath({
      '/rh-site2/': JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'false' }] } }),
    });
    expect(await resolveHarness({ org: 'rh-org2', site: 'rh-site2' })).to.equal('legacy');
  });

  it('returns cma when the flag is unset', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await resolveHarness({ org: 'rh-org3', site: 'rh-site3' })).to.equal('cma');
  });

  it('returns cma for any other flag value', async () => {
    installFlagsByPath({
      '/rh-site4/': JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'cma' }] } }),
    });
    expect(await resolveHarness({ org: 'rh-org4', site: 'rh-site4' })).to.equal('cma');
  });

  it('returns legacy instead of cma when the user has no IMS org', async () => {
    setMockIms({ projectedProductContext: [] });
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await resolveHarness({ org: 'rh-org5', site: 'rh-site5' })).to.equal('legacy');
  });

  it('still returns coworker for ew.coworker=true when the user has no IMS org', async () => {
    setMockIms({ projectedProductContext: [] });
    installFlagsByPath({
      '/rh-site6/': JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } }),
    });
    expect(await resolveHarness({ org: 'rh-org6', site: 'rh-site6' })).to.equal('coworker');
  });
});

describe('getManifestId', () => {
  afterEach(() => restoreFetch());

  it('returns the configured ew.coworkerManifest value as-is', async () => {
    installFlagsByPath({
      '/mf-site1/': JSON.stringify({
        flags: { data: [{ key: 'ew.coworkerManifest', value: 'staging-manifest' }] },
      }),
    });
    expect(await getManifestId({ org: 'mf-org1', site: 'mf-site1' })).to.equal('staging-manifest');
  });

  it('returns null when ew.coworkerManifest is not set at any level', async () => {
    installFetch({ body: JSON.stringify({ flags: { data: [] } }) });
    expect(await getManifestId({ org: 'mf-org2', site: 'mf-site2' })).to.equal(null);
  });
});
