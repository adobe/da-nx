import { expect } from '@esm-bundle/chai';
import {
  loadCachedSkills, fetchSkills, toSlashMenuItems,
} from '../../../../../nx2/blocks/chat-ao/utils/skills.js';
import { AO_HTTP_BASE } from '../../../../../nx2/blocks/chat-ao/coworker/constants.js';
import { AO_MANIFEST_ID } from '../../../../../nx2/blocks/chat-ao/ao-constants.js';
import { resetMockIms, setMockIms } from '../../../mocks/ims.js';

const cacheKey = (tenantId) => `da-chat-ao-skills--${tenantId}`;
// fetchSkills() -> resolveManifestId() also caches per tenant+user; clear it too.
const resolvedManifestCacheKey = (tenantId, userId) => `da-chat-ao-resolved-manifest--${tenantId}--${userId}`;
const projectedProductContext = (tenantId) => [{ prodCtx: { owningEntity: tenantId } }];

describe('loadCachedSkills', () => {
  beforeEach(() => {
    resetMockIms();
    setMockIms({ projectedProductContext: projectedProductContext('org1') });
  });

  afterEach(() => {
    localStorage.removeItem(cacheKey('org1'));
    localStorage.removeItem(cacheKey('org2'));
  });

  it('returns null when nothing is cached', async () => {
    expect(await loadCachedSkills()).to.equal(null);
  });

  it('returns the cached list for the active tenant, sorted by name', async () => {
    localStorage.setItem(cacheKey('org1'), JSON.stringify([
      { name: 'writeBlog', description: 'Write a blog post' },
      { name: 'summarize', description: 'Summarize a page' },
    ]));
    expect(await loadCachedSkills()).to.deep.equal([
      { name: 'summarize', description: 'Summarize a page' },
      { name: 'writeBlog', description: 'Write a blog post' },
    ]);
  });

  it('upgrades a legacy cache of plain skill names', async () => {
    localStorage.setItem(cacheKey('org1'), JSON.stringify(['writeBlog', 'summarize']));
    expect(await loadCachedSkills()).to.deep.equal([
      { name: 'summarize', description: '' },
      { name: 'writeBlog', description: '' },
    ]);
  });

  it('does not return another tenant\'s cached list', async () => {
    localStorage.setItem(cacheKey('org1'), JSON.stringify(['writeBlog']));
    setMockIms({ projectedProductContext: projectedProductContext('org2') });

    expect(await loadCachedSkills()).to.equal(null);
  });

  it('returns null for an empty cached list', async () => {
    localStorage.setItem(cacheKey('org1'), JSON.stringify([]));
    expect(await loadCachedSkills()).to.equal(null);
  });

  it('returns null for malformed JSON rather than throwing', async () => {
    localStorage.setItem(cacheKey('org1'), '{not json');
    expect(await loadCachedSkills()).to.equal(null);
  });
});

describe('fetchSkills', () => {
  let calls;
  let origFetch;

  const installFetch = ({ status: httpStatus = 200, body = '{}' } = {}) => {
    calls = [];
    origFetch = window.fetch;
    window.fetch = async (url, opts = {}) => {
      calls.push({ url: url.toString(), headers: opts.headers ?? {} });
      return new Response(body, { status: httpStatus });
    };
  };

  const restoreFetch = () => {
    if (origFetch) window.fetch = origFetch;
    origFetch = null;
  };

  const lastCall = () => calls[calls.length - 1];

  const defaultUserId = 'test-user@AdobeID'; // resetMockIms()'s own default

  beforeEach(() => {
    resetMockIms();
    setMockIms({ projectedProductContext: projectedProductContext('org1') });
    localStorage.removeItem(cacheKey('org1'));
    localStorage.removeItem(cacheKey('org2'));
    sessionStorage.removeItem(resolvedManifestCacheKey('org1', defaultUserId));
    sessionStorage.removeItem(resolvedManifestCacheKey('org2', defaultUserId));
  });

  afterEach(() => {
    restoreFetch();
    localStorage.removeItem(cacheKey('org1'));
    localStorage.removeItem(cacheKey('org2'));
    sessionStorage.removeItem(resolvedManifestCacheKey('org1', defaultUserId));
    sessionStorage.removeItem(resolvedManifestCacheKey('org2', defaultUserId));
  });

  it('requests the manifest\'s skill list with an auth header', async () => {
    installFetch({ body: JSON.stringify({ skills: [{ name: 'writeBlog' }] }) });

    await fetchSkills();

    expect(lastCall().url).to.equal(`${AO_HTTP_BASE}/api/v1/skills?manifest_id=${AO_MANIFEST_ID}`);
    expect(lastCall().headers.authorization).to.equal('Bearer test-token');
  });

  it('on the CMA harness, sends x-site so the bridge lists the site skills', async () => {
    installFetch({ body: JSON.stringify({ skills: [{ name: 'writeBlog' }] }) });

    await fetchSkills({ org: 'acme', site: 'brand-a', harness: 'cma' });

    expect(lastCall().headers['x-site']).to.equal('acme/brand-a');
  });

  it('does not send x-site to Coworker', async () => {
    installFetch({ body: JSON.stringify({ skills: [{ name: 'writeBlog' }] }) });

    await fetchSkills({ org: 'acme', site: 'brand-a', harness: 'coworker' });

    expect(lastCall().headers['x-site']).to.equal(undefined);
  });

  it('caches under the given scope, apart from the unscoped list', async () => {
    const keyA = `${cacheKey('org1')}--cma--o/a`;
    installFetch({ body: JSON.stringify({ skills: [{ name: 'siteSkill' }] }) });
    try {
      await fetchSkills({ manifestId: AO_MANIFEST_ID, cacheScope: 'cma--o/a' });
      expect(JSON.parse(localStorage.getItem(keyA))).to.deep.equal([{ name: 'siteSkill', description: '' }]);
      expect(localStorage.getItem(cacheKey('org1'))).to.equal(null);
      expect(await loadCachedSkills('cma--o/a')).to.deep.equal([{ name: 'siteSkill', description: '' }]);
      expect(await loadCachedSkills('cma--o/b')).to.equal(null);
      expect(await loadCachedSkills()).to.equal(null);
    } finally {
      localStorage.removeItem(keyA);
    }
  });

  it('with a given manifest id, makes no Agent Orchestrator call', async () => {
    installFetch({ body: JSON.stringify({ skills: [{ name: 'writeBlog' }] }) });

    await fetchSkills({ harness: 'cma', manifestId: AO_MANIFEST_ID });

    expect(calls.some((c) => c.url.includes('agent-orchestrator'))).to.equal(false);
    expect(lastCall().url).to.include(`/api/v1/skills?manifest_id=${AO_MANIFEST_ID}`);
  });

  it('filters out hidden and non-invocable skills, keeping valid names', async () => {
    installFetch({
      body: JSON.stringify({
        skills: [
          { name: 'writeBlog' },
          { name: 'hiddenSkill', hidden: true },
          { name: 'internalOnly', user_invocable: false },
          { name: 'bad name!' },
          { name: 42 },
        ],
      }),
    });

    expect(await fetchSkills()).to.deep.equal([{ name: 'writeBlog', description: '' }]);
  });

  it('lists a name once when the site skill is shadowed by the user\'s own skill', async () => {
    installFetch({
      body: JSON.stringify({
        skills: [
          { name: 'create-project', scope: 'owner', description: 'mine' },
          { name: 'create-project', scope: 'site', description: 'site', shadowed_by: 'sk_mine' },
        ],
      }),
    });

    expect(await fetchSkills()).to.deep.equal([{ name: 'create-project', description: 'mine' }]);
  });

  it('returns skills sorted alphabetically (case-insensitive) with their descriptions', async () => {
    installFetch({
      body: JSON.stringify({
        skills: [
          { name: 'writeBlog', display_description: '  Write a blog post ' },
          { name: 'Audit', display_description: 'Audit a page' },
          { name: 'summarize', display_description: 42 },
        ],
      }),
    });

    expect(await fetchSkills()).to.deep.equal([
      { name: 'Audit', description: 'Audit a page' },
      { name: 'summarize', description: '' },
      { name: 'writeBlog', description: 'Write a blog post' },
    ]);
  });

  it('prefers display_description and falls back to description when it is missing', async () => {
    installFetch({
      body: JSON.stringify({
        skills: [
          { name: 'writeBlog', description: 'Model instructions', display_description: 'Write a blog post' },
          { name: 'summarize', description: 'Summarize a page' },
          { name: 'audit', description: 'Audit a page', display_description: '   ' },
          { name: 'translate' },
        ],
      }),
    });

    expect(await fetchSkills()).to.deep.equal([
      { name: 'audit', description: 'Audit a page' },
      { name: 'summarize', description: 'Summarize a page' },
      { name: 'translate', description: '' },
      { name: 'writeBlog', description: 'Write a blog post' },
    ]);
  });

  it('returns null and does not cache when the filtered list is empty', async () => {
    installFetch({ body: JSON.stringify({ skills: [{ name: 'hiddenSkill', hidden: true }] }) });

    expect(await fetchSkills()).to.equal(null);
    expect(await loadCachedSkills()).to.equal(null);
  });

  it('caches the fetched list for the active tenant', async () => {
    installFetch({
      body: JSON.stringify({
        skills: [{ name: 'writeBlog', display_description: 'Write' }, { name: 'summarize', display_description: 'Sum' }],
      }),
    });

    await fetchSkills();

    expect(await loadCachedSkills()).to.deep.equal([
      { name: 'summarize', description: 'Sum' },
      { name: 'writeBlog', description: 'Write' },
    ]);
    setMockIms({ projectedProductContext: projectedProductContext('org2') });
    expect(await loadCachedSkills()).to.equal(null);
  });

  it('returns null on a non-ok response', async () => {
    installFetch({ status: 500 });

    expect(await fetchSkills()).to.equal(null);
  });

  it('returns null when the fetch itself throws', async () => {
    origFetch = window.fetch;
    window.fetch = async () => { throw new Error('network down'); };

    expect(await fetchSkills()).to.equal(null);
  });
});

describe('toSlashMenuItems', () => {
  const longDescription = `Check a web page against brand rules ${'x'.repeat(40)}`;
  const skills = [
    { name: 'account-research', description: 'Deep company and account research' },
    { name: 'aem-governance-evaluate-page', description: longDescription },
    { name: 'summarize', description: '' },
  ];

  it('renders a section header followed by slash-prefixed skills with full descriptions', () => {
    expect(toSlashMenuItems({ skills })).to.deep.equal([
      { section: 'Skills' },
      { id: 'account-research', label: '/account-research', description: 'Deep company and account research' },
      {
        id: 'aem-governance-evaluate-page',
        label: '/aem-governance-evaluate-page',
        description: longDescription,
      },
      { id: 'summarize', label: '/summarize', description: '' },
    ]);
  });

  it('filters by skill name, case-insensitively', () => {
    const items = toSlashMenuItems({ skills, filter: 'aem' });
    expect(items.map((i) => i.id ?? i.section)).to.deep.equal(['Skills', 'aem-governance-evaluate-page']);
  });

  it('returns an empty list when nothing matches', () => {
    expect(toSlashMenuItems({ skills, filter: 'nope' })).to.deep.equal([]);
    expect(toSlashMenuItems({ skills: [] })).to.deep.equal([]);
  });
});
