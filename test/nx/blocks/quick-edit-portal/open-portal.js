import { setConfig } from '../../../../nx/scripts/nexter.js';
import { MESSAGE_TYPES } from '../../../../nx/utils/message-types.js';

// Opens a DA page in the portal for a user with these actions. Use it once per test file, as each
// portal keeps listening on the window, and with its own site, as open tabs share a page's edits.
export default async function openPortal({ site, actions }) {
  setConfig({ imsClientId: 'test-client' });
  const imsScript = document.createElement('script');
  imsScript.type = 'text/plain';
  imsScript.src = 'https://auth.services.adobe.com/imslib/imslib.min.js';
  document.head.append(imsScript);
  window.adobeIMS = {
    getAccessToken: () => ({ token: 'test-token' }),
    getProfile: async () => ({}),
    isSignedInUser: () => false,
  };
  const { default: decorate } = await import('../../../../nx/blocks/quick-edit-portal/quick-edit-portal.js');

  const saved = { fetch: window.fetch, WebSocket: window.WebSocket };
  window.WebSocket = function FakeWebSocket() {
    this.send = () => {};
    this.close = () => {};
  };
  window.fetch = async (url) => {
    const { pathname } = new URL(url);
    const headers = pathname.startsWith('/source/') ? { 'x-da-actions': `${pathname}=${actions}` } : {};
    return new Response('', { headers });
  };

  const el = document.createElement('div');
  document.body.append(el);
  const decorated = decorate(el);
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = function set(key, value) {
    if (key !== 'nx-ims') setItem.call(this, key, value);
  };
  try {
    window.adobeid.onReady();
  } finally {
    Storage.prototype.setItem = setItem;
  }
  await decorated;

  const { port1: port, port2 } = new MessageChannel();
  const next = (type) => new Promise((resolve) => {
    port.onmessage = ({ data }) => { if (data.type === type) resolve(data); };
  });
  const payload = {
    config: { mountpoint: `https://content.da.live/org/${site}/` },
    location: { pathname: '/page' },
  };
  const ready = next(MESSAGE_TYPES.READY);
  window.postMessage({ type: MESSAGE_TYPES.INIT, payload }, '*', [port2]);

  return {
    port,
    next,
    ready: await ready,
    close: () => {
      port.close();
      Object.assign(window, saved);
    },
  };
}
