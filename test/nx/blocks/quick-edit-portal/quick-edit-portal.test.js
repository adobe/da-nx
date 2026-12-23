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

      expect(calls.filter((path) => !path.startsWith('/ping/'))).to.deep.equal(['/sidekick/org/site/main/config.json']);
      expect(replies).to.deep.equal([]);
    } finally {
      window.fetch = savedFetch;
      channels.forEach(({ channel }) => channel.port1.close());
    }
  });

  it('opens the document for the preview host in the sidekick config', async () => {
    const calls = [];
    const savedFetch = window.fetch;
    const channel = new MessageChannel();
    const payload = {
      config: { mountpoint: 'https://content.da.live/org/custom/' },
      location: { pathname: '/page' },
    };

    try {
      await decorate(document.createElement('div'));
      const opened = new Promise((resolve) => {
        window.fetch = async (url) => {
          const { pathname } = new URL(url);
          calls.push(pathname);
          if (pathname.startsWith('/sidekick/')) return Response.json({ previewHost: 'preview.example.com' });
          if (pathname.startsWith('/source/')) resolve(pathname);
          return new Response(null, { status: 404 });
        };
      });
      const ready = new Promise((resolve) => {
        channel.port1.onmessage = ({ data }) => resolve(data);
      });
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: MESSAGE_TYPES.INIT, payload },
        origin: 'https://preview.example.com',
        ports: [channel.port2],
      }));

      expect(await ready).to.deep.equal({ type: MESSAGE_TYPES.READY });
      expect(await opened).to.equal('/source/org/custom/page.html');
      expect(calls[0]).to.equal('/sidekick/org/custom/main/config.json');
    } finally {
      window.fetch = savedFetch;
      channel.port1.close();
    }
  });

  it('stays on the document it opened first', async () => {
    const calls = [];
    const savedFetch = window.fetch;
    const channels = [];
    const init = ({ site, pathname }) => {
      const channel = new MessageChannel();
      const replies = [];
      channel.port1.onmessage = ({ data }) => replies.push(data);
      channels.push(channel);
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: MESSAGE_TYPES.INIT,
          payload: { config: { mountpoint: `https://content.da.live/org/${site}/` }, location: { pathname } },
        },
        origin: `https://main--${site}--org.aem.page`,
        ports: [channel.port2],
      }));
      return { port: channel.port1, replies };
    };
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 100); });

    try {
      await decorate(document.createElement('div'));
      window.fetch = async (url, { method = 'GET' } = {}) => {
        const { pathname } = new URL(url);
        if (pathname.startsWith('/ping/')) return new Response('', { status: 200 });
        calls.push(`${method} ${pathname}`);
        return new Response(null, { status: pathname.startsWith('/source/') ? 404 : 200 });
      };
      const first = init({ site: 'first', pathname: '/page' });
      await settle();
      const otherSite = init({ site: 'second', pathname: '/page' });
      const otherPath = init({ site: 'first', pathname: '/other' });
      await settle();
      first.port.postMessage({ type: MESSAGE_TYPES.PREVIEW });
      await settle();
      const again = init({ site: 'first', pathname: '/page' });
      await settle();

      expect(first.replies).to.deep.equal([
        { type: MESSAGE_TYPES.READY },
        { type: MESSAGE_TYPES.PREVIEW, payload: { ok: true } },
      ]);
      expect(otherSite.replies).to.deep.equal([]);
      expect(otherPath.replies).to.deep.equal([]);
      expect(again.replies).to.deep.equal([{ type: MESSAGE_TYPES.READY }]);
      expect(calls).to.deep.equal([
        'GET /gimme_cookie',
        'HEAD /source/org/first/page.html',
        'POST /preview/org/first/main/page',
      ]);
    } finally {
      window.fetch = savedFetch;
      channels.forEach(({ port1 }) => port1.close());
    }
  });

  it('ignores INIT without a canonical page path', async () => {
    const calls = [];
    const replies = [];
    const savedFetch = window.fetch;
    const config = { mountpoint: 'https://content.da.live/org/paths/' };
    const channels = [
      undefined, '', 'page', '/docs/../page', '/docs/%2E%2e/page', '/docs%2fpage', '/docs%252Fpage', '/%252%65%252%65/page', '/docs\\page', '/page?a=1', '/page#a', '/pa\tge',
    ]
      .map((pathname) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = ({ data }) => replies.push(data);
        return { pathname, channel };
      });

    try {
      await decorate(document.createElement('div'));
      window.fetch = async (url) => {
        calls.push(url);
        return new Response(null, { status: 404 });
      };
      channels.forEach(({ pathname, channel }) => {
        window.dispatchEvent(new MessageEvent('message', {
          data: { type: MESSAGE_TYPES.INIT, payload: { config, location: { pathname } } },
          origin: 'https://main--paths--org.aem.page',
          ports: [channel.port2],
        }));
      });
      await new Promise((resolve) => { setTimeout(resolve, 100); });

      expect(calls).to.deep.equal([]);
      expect(replies).to.deep.equal([]);
    } finally {
      window.fetch = savedFetch;
      channels.forEach(({ channel }) => channel.port1.close());
    }
  });
});
