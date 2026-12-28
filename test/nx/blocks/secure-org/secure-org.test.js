import { expect } from '@esm-bundle/chai';
import { installFetch, restoreFetch } from '../../../nx2/mocks/fetch.js';
import { setMockIms, resetMockIms } from '../../../nx2/mocks/ims.js';
import init from '../../../../nx/blocks/secure-org/secure-org.js';

const sheet = { total: 1, limit: 1, offset: 0, data: [{ path: 'CONFIG', groups: 'admins@example.com', actions: 'write' }] };

describe('secure-org block', () => {
  let el;
  let originalUrl;

  beforeEach(() => {
    originalUrl = window.location.href;
    setMockIms({ emailVerified: 'true' });
  });

  afterEach(() => {
    el.remove();
    restoreFetch();
    resetMockIms();
    history.replaceState(null, '', originalUrl);
  });

  async function load(response) {
    installFetch(response);
    history.replaceState(null, '', '#/org');
    el = document.createElement('div');
    document.body.append(el);
    init(el);
    const { shadowRoot } = el.querySelector('nx-secure-org');
    const getView = () => ({
      alert: shadowRoot.querySelector('.nx-alert p')?.textContent,
      setup: !!shadowRoot.querySelector('.config-preview'),
    });
    for (let i = 0; i < 50 && !getView().alert && !getView().setup; i += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    return getView();
  }

  it('offers the setup for an org without a config', async () => {
    expect(await load({ status: 404 })).to.deep.equal({ alert: undefined, setup: true });
  });

  it('offers the setup for an org without permissions', async () => {
    const body = JSON.stringify({ ...sheet, ':sheetname': 'data', ':type': 'sheet' });
    expect(await load({ body })).to.deep.equal({ alert: undefined, setup: true });
  });

  it('does not offer the setup when permissions are one of several sheets', async () => {
    const body = JSON.stringify({ data: sheet, permissions: sheet, ':names': ['data', 'permissions'], ':type': 'multi-sheet' });
    expect(await load({ body })).to.deep.equal({ alert: 'This org has permissions set.', setup: false });
  });

  it('does not offer the setup when permissions are the only sheet', async () => {
    const body = JSON.stringify({ ...sheet, ':sheetname': 'permissions', ':type': 'sheet' });
    expect(await load({ body })).to.deep.equal({ alert: 'This org has permissions set.', setup: false });
  });

  it('does not offer the setup when the config could not be loaded', async () => {
    const { alert, setup } = await load({ status: 500 });
    expect(setup).to.equal(false);
    expect(alert).to.equal('Could not load the config of this organization. Please try again.');
  });

  it('keeps the setup open when the config could not be saved', async () => {
    await load({ status: 404 });
    window.fetch = async (_, { method }) => new Response(null, { status: method === 'POST' ? 503 : 404 });
    const cmp = el.querySelector('nx-secure-org');
    cmp.shadowRoot.querySelector('#authorize').click();
    await cmp.updateComplete;
    const button = cmp.shadowRoot.querySelector('.config-preview sl-button');
    button.click();
    for (let i = 0; i < 50 && !cmp.shadowRoot.querySelector('.nx-alert'); i += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    expect(cmp.shadowRoot.querySelector('.nx-alert p').textContent).to.equal('Could not save the config of this organization. Please try again.');
    expect(button.disabled).to.equal(false);
    expect(button.textContent).to.equal('Update config');
  });
});
