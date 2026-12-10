import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  isValidSiteIdentifier, getLivePreviewUrl, livePreviewLogin,
} from '../../../nx/utils/utils.js';

const BAD = ['attacker.example/', 'a/b', 'a\\b', '.', '..', '%2f', 'a.b', 'a@b', 'a:b', 'a?b', 'a#b', ' a', 'a\n', ''];

describe('live preview URL', () => {
  afterEach(() => sinon.restore());

  it('accepts single host label components only', () => {
    ['main', 'feat-1', 'my_repo', 'Adobe'].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.true);
    [...BAD, undefined, null, 1].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.false);
  });

  it('builds the preview origin for valid input', () => {
    expect(getLivePreviewUrl('org', 'repo', 'main')).to.match(/^https?:\/\/main--repo--org\./);
  });

  it('rejects any component that could change the host', () => {
    BAD.forEach((v) => {
      expect(() => getLivePreviewUrl('org', 'repo', v)).to.throw('Invalid site context');
      expect(() => getLivePreviewUrl('org', v, 'main')).to.throw('Invalid site context');
      expect(() => getLivePreviewUrl(v, 'repo', 'main')).to.throw('Invalid site context');
    });
  });

  it('never sends the token for an invalid ref', async () => {
    const fetch = sinon.stub(window, 'fetch').resolves(new Response(''));
    const ok = await livePreviewLogin('adobe', 'example', 'attacker.example/', { accessToken: { token: 't' } });
    expect(ok).to.be.false;
    expect(fetch.called).to.be.false;
  });
});
