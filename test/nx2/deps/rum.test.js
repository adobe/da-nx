import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { sampleRUM as sampleRUM1 } from '../../../nx/deps/rum.js';
import { sampleRUM as sampleRUM2 } from '../../../nx2/deps/rum.js';

describe('RUM base URL', () => {
  [
    ['nx', sampleRUM1],
    ['nx2', sampleRUM2],
  ].forEach(([name, sampleRUM]) => {
    it(`uses the standard base for ${name}`, () => {
      const previousHlx = window.hlx;
      const rumBase = document.createElement('a');
      const previousRumBase = Object.getOwnPropertyDescriptor(window, 'RUM_BASE');
      const addEventListener = sinon.spy(window, 'addEventListener');
      const sendBeacon = sinon.stub(navigator, 'sendBeacon').returns(true);
      const appendChild = sinon.stub(document.head, 'appendChild').callsFake((node) => node);

      rumBase.id = 'RUM_BASE';
      rumBase.href = 'https://untrusted.invalid/';
      document.body.append(rumBase);
      sampleRUM.baseURL = undefined;
      sampleRUM.collectBaseURL = undefined;
      sampleRUM.enhance = undefined;
      window.hlx = { rum: { isSelected: true }, RUM_MANUAL_ENHANCE: true };

      try {
        expect(window.RUM_BASE).to.equal(rumBase);
        sampleRUM();
        sampleRUM.enhance();

        const script = appendChild.getCalls()
          .map(({ args }) => args[0])
          .find((node) => node.tagName === 'SCRIPT');
        expect(script.src).to.equal('https://rum.hlx.page/.rum/@adobe/helix-rum-enhancer@%5E2/src/index.js');
        expect(sendBeacon.firstCall.args[0]).to.equal('https://rum.hlx.page/.rum/100');
      } finally {
        addEventListener.getCalls().forEach(({ args }) => {
          if (['error', 'unhandledrejection'].includes(args[0])) {
            window.removeEventListener(args[0], args[1], args[2]);
          }
        });
        addEventListener.restore();
        sendBeacon.restore();
        appendChild.restore();
        rumBase.remove();
        if (previousRumBase) Object.defineProperty(window, 'RUM_BASE', previousRumBase);
        else delete window.RUM_BASE;
        if (previousHlx === undefined) delete window.hlx;
        else window.hlx = previousHlx;
        sampleRUM.baseURL = undefined;
        sampleRUM.collectBaseURL = undefined;
        sampleRUM.enhance = undefined;
      }
    });
  });
});
