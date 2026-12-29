import { expect } from '@esm-bundle/chai';
import { getIsAllowed } from '../../../../nx/blocks/exp/utils.js';
import {
  calls, installFetch, makeSite, restoreFetch,
} from '../../../loc/hlx6/mock-fetch.js';

const check = (status) => {
  installFetch(() => new Response(null, { status }));
  const { org, site } = makeSite();
  return getIsAllowed({ url: `https://main--${site}--${org}.aem.page/en/page` });
};

describe('Experimentation access check', () => {
  afterEach(() => restoreFetch());

  [401, 403].forEach((status) => {
    it(`does not allow a page that answers ${status}`, async () => {
      expect(await check(status)).to.deep.equal({ ok: false });
      expect(calls.map(({ method }) => method)).to.deep.equal(['HEAD']);
    });
  });

  [200, 404].forEach((status) => {
    it(`allows a page that answers ${status}`, async () => {
      expect(await check(status)).to.deep.equal({ ok: true });
    });
  });
});
