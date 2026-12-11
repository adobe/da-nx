import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setConfig } from '../../../../nx2/scripts/nx.js';
import { setMockIms, resetMockIms } from '../../../nx2/mocks/ims.js';

// shell.js reads the IMS profile once at import, so set it before importing.
setMockIms({
  projectedProductContext: [
    { prodCtx: { serviceCode: 'dma_tartan' } },
    { prodCtx: { owningEntity: 'ORG1@AdobeOrg' } },
  ],
});
const { default: decorate } = await import('../../../../nx/blocks/shell/shell.js');

describe('nx shell IMS org', () => {
  let originalUrl;

  beforeEach(async () => {
    originalUrl = window.location.href;
    history.replaceState(null, '', '/app/adobe/demo/tools/app/app?nxver=2&ref=local');
    await setConfig({ log: sinon.spy() });
    const fetch = window.fetch.bind(window);
    sinon.stub(window, 'fetch').callsFake((resource, options) => {
      if (String(resource).includes('/config/')) {
        return Promise.resolve(Response.json({ flags: { data: [] } }));
      }
      return fetch(resource, options);
    });
    sinon.stub(HTMLIFrameElement.prototype, 'src').set(function setSrc(value) {
      this.dataset.appSrc = value;
    });
  });

  afterEach(() => {
    document.querySelectorAll('[data-shell-test], aside.panel').forEach((el) => el.remove());
    history.replaceState(null, '', originalUrl);
    sinon.restore();
  });

  after(() => resetMockIms());

  it('sends the IMS org Coworker uses next to the token', async () => {
    const main = document.createElement('main');
    main.dataset.shellTest = '';
    main.innerHTML = '<div class="section"><div class="block-content"><div class="nx-shell"></div></div></div>';
    document.body.append(main);
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await decorate(main.querySelector('.nx-shell'));
      const iframe = main.querySelector('iframe');
      const send = sinon.stub(iframe.contentWindow, 'postMessage');
      iframe.dispatchEvent(new Event('load'));
      await clock.tickAsync(750);
      const [message] = send.firstCall.args;
      expect(message.token).to.equal('test-token');
      expect(message.imsOrg).to.equal('ORG1@AdobeOrg');
    } finally {
      clock.restore();
    }
  });
});
