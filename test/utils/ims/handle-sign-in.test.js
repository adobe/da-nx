import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';

// Query string bypasses the import map that swaps /nx2/utils/ims.js for a mock.
const modules = {
  nx: () => import('../../../nx/utils/ims.js'),
  nx2: () => import(`${new URL('../../../nx2/utils/ims.js', import.meta.url)}?real`),
};

Object.entries(modules).forEach(([name, load]) => {
  describe(`${name} handleSignIn`, () => {
    let original;

    beforeEach(() => {
      original = window.adobeIMS;
      window.adobeIMS = { signIn: sinon.stub() };
    });

    afterEach(() => {
      window.adobeIMS = original;
      localStorage.removeItem('nx-ims');
    });

    it('signs in with the authorization code (PKCE) flow', async () => {
      const { handleSignIn } = await load();
      handleSignIn();
      expect(window.adobeIMS.signIn.calledOnceWithExactly({}, undefined, 'code')).to.be.true;
      expect(localStorage.getItem('nx-ims')).to.equal('true');
    });
  });
});
