import { expect } from '@esm-bundle/chai';
import { setConfig } from '../../../../nx/scripts/nexter.js';

setConfig({ imsClientId: 'test-client' });

const imsScript = document.createElement('script');
imsScript.type = 'text/plain';
imsScript.src = 'https://auth.services.adobe.com/imslib/imslib.min.js';
document.head.append(imsScript);
window.adobeIMS = {
  getAccessToken: () => ({ token: 'test-token' }),
  getProfile: async () => ({}),
};

const { getIsAllowed } = await import('../../../../nx/blocks/exp/utils.js');

const page = { url: 'https://main--site--org.aem.live/page' };

async function checkIsAllowed(status) {
  const savedFetch = window.fetch;
  window.fetch = async () => new Response(null, { status });
  try {
    const pending = getIsAllowed(page);
    window.adobeid.onReady();
    return await pending;
  } finally {
    window.fetch = savedFetch;
  }
}

describe('getIsAllowed', () => {
  it('returns not ok when the HEAD request responds 403', async () => {
    expect(await checkIsAllowed(403)).to.deep.equal({ ok: false });
  });

  it('returns ok when the HEAD request responds 200', async () => {
    expect(await checkIsAllowed(200)).to.deep.equal({ ok: true });
  });
});
