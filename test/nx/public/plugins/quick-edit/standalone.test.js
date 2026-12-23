import { expect } from '@esm-bundle/chai';
import {
  getQuickEditPortalSrc,
  getQuickEditPreviewSrc,
  getStandaloneConfig,
  isStandaloneShell,
  relayControllerMessage,
  withPageDefaults,
} from '../../../../../nx/public/plugins/quick-edit/src/standalone.js';

describe('standalone quick-edit shell', () => {
  it('uses the aem.page document as the standalone shell', () => {
    expect(isStandaloneShell('https://main--site--org.aem.page/path?quick-edit=on')).to.equal(true);
    expect(isStandaloneShell(
      'https://main--site--org.preview.da.live/path?quick-edit=on',
    )).to.equal(false);
    expect(isStandaloneShell(
      'https://main--site--org.aem.page/path?quick-edit=on&controller=parent',
    )).to.equal(false);
  });

  it('reuses the existing portal page for cookie bootstrap', () => {
    expect(getQuickEditPortalSrc(
      'https://main--site--org.aem.page/path?quick-edit=on',
      { bootstrap: true },
    )).to.equal('https://da.live/plugins/quick-edit?controller=bootstrap');
  });

  it('preserves a quick-edit branch when bootstrapping the portal', () => {
    expect(getQuickEditPortalSrc(
      'https://main--site--org.aem.page/path?quick-edit=feature%2Fqe',
      { bootstrap: true },
    )).to.equal(
      'https://main--da-live--adobe.aem.live/plugins/quick-edit?nx=feature%2Fqe&controller=bootstrap',
    );
  });

  it('opens the main branch portal for quick-edit=on on localhost', () => {
    expect(getQuickEditPortalSrc('http://localhost:3000/path?quick-edit=on'))
      .to.equal('https://main--da-live--adobe.aem.live/plugins/quick-edit?nx=main');
    expect(getQuickEditPortalSrc('http://localhost:3000/path?quick-edit=feature'))
      .to.equal('https://main--da-live--adobe.aem.live/plugins/quick-edit?nx=feature');
  });

  it('builds an embedded controller=parent preview URL', () => {
    expect(getQuickEditPreviewSrc(
      'https://main--site--org.aem.page/path?quick-edit=feature%2Fqe#section',
    )).to.equal(
      'https://main--site--org.preview.da.live/path?quick-edit=feature%2Fqe&controller=parent#section',
    );
  });

  it('preserves standalone write behavior without changing explicit permissions', () => {
    expect(getStandaloneConfig({ mountpoint: '/org/site' })).to.deep.equal({
      mountpoint: '/org/site',
      canWrite: true,
    });
    expect(getStandaloneConfig({ mountpoint: '/org/site', canWrite: false })).to.deep.equal({
      mountpoint: '/org/site',
      canWrite: false,
    });
  });

  it('queues messages until the receiving controller is ready', () => {
    const posted = [];
    const source = {
      initialized: false,
      port: { postMessage: (data) => posted.push(['source', data]) },
      queue: [{ type: 'set-body' }],
    };
    const target = {
      initialized: false,
      port: { postMessage: (data) => posted.push(['target', data]) },
      queue: [],
    };

    relayControllerMessage({ data: { type: 'ready' }, source, target });

    expect(source.initialized).to.equal(true);
    expect(source.queue).to.deep.equal([]);
    expect(target.queue).to.deep.equal([{ type: 'ready' }]);
    expect(posted).to.deep.equal([['source', { type: 'set-body' }]]);
  });

  it('derives the mountpoint and path from a preview.da.live page', () => {
    expect(withPageDefaults({
      detail: {},
      href: 'https://main--frescopa--exp-workspace.preview.da.live/drafts/page?quick-edit=on',
    })).to.deep.equal({
      config: { mountpoint: 'https://content.da.live/exp-workspace/frescopa/' },
      location: { pathname: '/drafts/page' },
    });
  });

  it('derives the mountpoint and path from an aem.page page', () => {
    expect(withPageDefaults({
      detail: {},
      href: 'https://feat-x--my-site--my-org.aem.page/?quick-edit=on',
    })).to.deep.equal({
      config: { mountpoint: 'https://content.da.live/my-org/my-site/' },
      location: { pathname: '/' },
    });
  });

  it('keeps payload fields next to the derived mountpoint', () => {
    expect(withPageDefaults({
      detail: { config: { canWrite: false }, location: { pathname: '/other' }, extra: 1 },
      href: 'https://main--site--org.aem.page/path?quick-edit=on',
    })).to.deep.equal({
      config: { canWrite: false, mountpoint: 'https://content.da.live/org/site/' },
      location: { pathname: '/other' },
      extra: 1,
    });
  });

  it('leaves a payload with a mountpoint unchanged', () => {
    const detail = { config: { mountpoint: 'https://content.da.live/a/b/' } };
    expect(withPageDefaults({
      detail,
      href: 'https://main--site--org.aem.page/path?quick-edit=on',
    })).to.equal(detail);
  });

  it('leaves the payload unchanged on other hosts', () => {
    [
      'https://www.example.com/path?quick-edit=on',
      'https://main--site--org.aem.live/path?quick-edit=on',
      'https://da.live/plugins/quick-edit',
      'https://site--org.aem.page/path?quick-edit=on',
      'https://main--a--b--c.aem.page/path?quick-edit=on',
      'https://main--site---org.preview.da.live/path?quick-edit=on',
      'http://localhost:3000/path?quick-edit=on',
    ].forEach((href) => {
      const detail = {};
      expect(withPageDefaults({ detail, href })).to.equal(detail);
    });
  });
});
