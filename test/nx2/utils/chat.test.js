import { expect } from '@esm-bundle/chai';
import { useAoChat, loadChat } from '../../../nx2/utils/chat.js';
import { resetMockIms, setMockIms } from '../mocks/ims.js';
import { REQUIRED_SERVICE_CODES } from '../../../nx2/utils/entitlement.js';

// isHlx6's upgrade probe reads resp.headers.get(...) before daConfig ever reads
// the body, so every mocked fetch here needs a real headers.get, not just json().
// loadChat() also imports the chat block, whose loadStyle() reads resp.text() —
// without it that promise never settles and the loadChat tests time out.
function mockFetch(json) {
  return async () => ({
    ok: true,
    headers: { get: () => null },
    json: async () => json,
    text: async () => '',
  });
}

function withUrl(hash, search, fn) {
  const originalHash = window.location.hash;
  const originalSearch = window.location.search;
  history.pushState(null, '', `${window.location.pathname}${search}${hash}`);
  try {
    return fn();
  } finally {
    history.pushState(null, '', `${window.location.pathname}${originalSearch}${originalHash}`);
  }
}

describe('useAoChat', () => {
  it('is always true: the legacy da-agent chat is retired', async () => {
    expect(await useAoChat()).to.equal(true);
  });
});

describe('loadChat', () => {
  let savedFetch;
  beforeEach(() => {
    savedFetch = window.fetch;
    resetMockIms();
  });
  afterEach(() => {
    window.fetch = savedFetch;
    resetMockIms();
  });

  // Every value but 'true' is CMA, entitled or not.
  const rows = [
    { name: 'ew.coworker unset -> CMA', value: null, harness: 'cma' },
    { name: 'ew.coworker=false -> CMA', value: 'false', harness: 'cma' },
    { name: 'ew.coworker=cma, not entitled -> CMA', value: 'cma', harness: 'cma' },
    { name: 'ew.coworker=cma, entitled -> CMA', value: 'cma', harness: 'cma', entitled: true },
    { name: 'ew.coworker=true -> Coworker', value: 'true', harness: 'coworker' },
  ];

  rows.forEach((row, i) => {
    it(row.name, async () => {
      if (row.entitled) {
        setMockIms({
          projectedProductContext: [{ prodCtx: { owningEntity: 'org-1', serviceCode: REQUIRED_SERVICE_CODES[0] } }],
        });
      }
      const data = row.value ? [{ key: 'ew.coworker', value: row.value }] : [];
      window.fetch = mockFetch({ flags: { data } });
      await withUrl(`#/table-org${i}/table-site${i}`, '', async () => {
        const chat = await loadChat();
        expect(chat.tagName.toLowerCase()).to.equal('nx-chat-ao');
        expect({ key: chat._harnessConfigKey, harness: chat._harness }).to.deep.equal({ key: `table-org${i}/table-site${i}`, harness: row.harness });
      });
    });
  });

  it('uses an explicit context instead of the hash', async () => {
    window.fetch = mockFetch({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } });
    await withUrl('', '', async () => {
      const chat = await loadChat({ context: { org: 'ctx-org', site: 'ctx-site' } });
      expect({ key: chat._harnessConfigKey, harness: chat._harness }).to.deep.equal({ key: 'ctx-org/ctx-site', harness: 'coworker' });
    });
  });

  it('returns null when chat is switched off for the site (ew.disableChat)', async () => {
    window.fetch = mockFetch({ flags: { data: [{ key: 'ew.disableChat', value: 'true' }] } });
    await withUrl('#/off-org/off-site', '', async () => {
      expect(await loadChat()).to.equal(null);
    });
  });

  it('defaults to CMA without an org/site and reads no config', async () => {
    let fetchCalled = false;
    window.fetch = async () => {
      fetchCalled = true;
      return { ok: true, json: async () => ({}) };
    };
    await withUrl('', '', async () => {
      const chat = await loadChat();
      expect({ key: chat._harnessConfigKey, harness: chat._harness }).to.deep.equal({ key: null, harness: 'cma' });
    });
    expect(fetchCalled).to.equal(false);
  });
});
