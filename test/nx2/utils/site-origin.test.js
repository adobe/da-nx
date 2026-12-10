import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { isValidSiteIdentifier, getSiteOrigin, previewLogin } from '../../../nx2/utils/site-origin.js';

const BAD = ['attacker.example/', 'a/b', 'a\\b', '.', '..', '%2f', 'a.b', 'a@b', 'a:b', 'a?b', 'a#b', ' a', 'a\n', ''];

describe('site-origin', () => {
  afterEach(() => sinon.restore());

  it('accepts single host label components only', () => {
    ['main', 'feat-1', 'my_repo', 'Adobe'].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.true);
    [...BAD, undefined, null, 1].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.false);
  });

  it('builds the origin for the given domain', () => {
    expect(getSiteOrigin({ org: 'org', site: 'site', domain: 'preview.da.live' }))
      .to.equal('https://main--site--org.preview.da.live');
    expect(getSiteOrigin({ org: 'Org', site: 'site', ref: 'Feat-1', domain: 'aem.live' }))
      .to.equal('https://feat-1--site--org.aem.live');
    expect(getSiteOrigin({ org: 'org', site: 'site', domain: 'localhost:8000' }))
      .to.equal('http://main--site--org.localhost:8000');
  });

  it('rejects any part that could change the host', () => {
    BAD.forEach((v) => {
      const domain = 'preview.da.live';
      expect(() => getSiteOrigin({ org: v, site: 's', domain })).to.throw('Invalid site context');
      expect(() => getSiteOrigin({ org: 'o', site: v, domain })).to.throw('Invalid site context');
      expect(() => getSiteOrigin({ org: 'o', site: 's', ref: v, domain })).to.throw('Invalid site context');
    });
  });

  it('sends the token only to the validated preview host', async () => {
    const fetch = sinon.stub(window, 'fetch').resolves(new Response(''));
    const resp = await previewLogin({ org: 'o', site: 's', domain: 'preview.da.live', token: 't' });
    expect(resp.ok).to.be.true;
    expect(fetch.firstCall.args[0]).to.equal('https://main--s--o.preview.da.live/gimme_cookie');
    expect(fetch.firstCall.args[1].headers.Authorization).to.equal('Bearer t');
  });

  it('never sends the token for an invalid ref', async () => {
    const fetch = sinon.stub(window, 'fetch').resolves(new Response(''));
    let error;
    try {
      await previewLogin({ org: 'adobe', site: 'example', ref: 'attacker.example/', domain: 'preview.da.live', token: 't' });
    } catch (e) { error = e; }
    expect(error?.message).to.equal('Invalid site context');
    expect(fetch.called).to.be.false;
  });
});
