import { expect } from '@esm-bundle/chai';
import { setConfig } from '../../../../nx/scripts/nexter.js';
import { MESSAGE_TYPES } from '../../../../nx/utils/message-types.js';

setConfig({ imsClientId: 'test-client' });

const imsScript = document.createElement('script');
imsScript.type = 'text/plain';
imsScript.src = 'https://auth.services.adobe.com/imslib/imslib.min.js';
document.head.append(imsScript);
window.adobeIMS = {
  getAccessToken: () => ({ token: 'test-token' }),
  getProfile: async () => ({}),
};

const { default: decorate } = await import('../../../../nx/blocks/quick-edit-portal/quick-edit-portal.js');

describe('quick-edit portal', () => {
  it('opens the document again after a failed start, asking for the image cookie once', async () => {
    const calls = [];
    const savedFetch = window.fetch;
    const { setItem } = Storage.prototype;
    const first = new MessageChannel();
    const second = new MessageChannel();
    const payload = {
      config: { mountpoint: 'https://content.da.live/org/site/' },
      location: { pathname: '/page' },
    };
    const init = (port) => window.postMessage({ type: MESSAGE_TYPES.INIT, payload }, '*', [port]);

    try {
      const decorated = decorate(document.createElement('div'));
      Storage.prototype.setItem = function set(key, value) {
        if (key !== 'nx-ims') setItem.call(this, key, value);
      };
      try {
        window.adobeid.onReady();
      } finally {
        Storage.prototype.setItem = setItem;
      }
      await decorated;

      const ready = new Promise((resolve) => {
        second.port1.onmessage = ({ data }) => resolve(data);
      });
      window.fetch = async (url) => {
        const { pathname } = new URL(url);
        if (pathname.startsWith('/ping/')) return new Response('', { status: 200 });
        calls.push(pathname);
        if (pathname === '/gimme_cookie') return new Response('');
        if (calls.length === 2) {
          init(second.port2);
          throw new TypeError('Failed to fetch');
        }
        return new Response(null, { status: 404 });
      };
      init(first.port2);

      expect(await ready).to.deep.equal({ type: MESSAGE_TYPES.READY });
      expect(calls).to.deep.equal(['/gimme_cookie', '/source/org/site/page.html', '/source/org/site/page.html']);
    } finally {
      window.fetch = savedFetch;
      first.port1.close();
      second.port1.close();
    }
  });

  it('ignores INIT from origins that may not open the requested site', async () => {
    const calls = [];
    const replies = [];
    const savedFetch = window.fetch;
    const payload = {
      config: { mountpoint: 'https://content.da.live/org/site/' },
      location: { pathname: '/page' },
    };
    const channels = ['https://example.com', 'https://main--other--org.aem.page']
      .map((origin) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = ({ data }) => replies.push(data);
        return { origin, channel };
      });

    try {
      window.fetch = async (url) => {
        calls.push(new URL(url).pathname);
        return new Response('');
      };
      channels.forEach(({ origin, channel }) => {
        window.dispatchEvent(new MessageEvent('message', {
          data: { type: MESSAGE_TYPES.INIT, payload },
          origin,
          ports: [channel.port2],
        }));
      });
      await new Promise((resolve) => { setTimeout(resolve, 100); });

      expect(calls.filter((path) => !path.startsWith('/ping/'))).to.deep.equal([]);
      expect(replies).to.deep.equal([]);
    } finally {
      window.fetch = savedFetch;
      channels.forEach(({ channel }) => channel.port1.close());
    }
  });
});
