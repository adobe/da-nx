import { expect } from '@esm-bundle/chai';
import { clearConfigCache, fetchConfig } from '../../../nx/blocks/loc/utils/utils.js';
import { validateConfig } from '../../../nx/blocks/loc/utils/validate-config.js';
import { getUrls } from '../../../nx/blocks/loc/views/translate/index.js';
import '../../../nx/blocks/loc/views/validate/validate.js';
import {
  calls, installFetch, makeSite, restoreFetch,
} from '../hlx6/mock-fetch.js';

const CONFIG = { config: { data: [{ key: 'from', value: 'site' }] } };
const throwRead = () => { throw new TypeError('Failed to fetch'); };
const isConfigRead = ({ url }) => url.endsWith('/.da/translate.json');
const configReads = () => calls.filter(isConfigRead);
const CONFIG_ERROR = 'Could not read the translation config (Failed to fetch). Reload the page to try again.';

describe('loc config that cannot be read', () => {
  let org;
  let site;

  const failConfigReads = ({ times = Infinity, fail = throwRead } = {}) => {
    let failed = 0;
    installFetch((call) => {
      if (isConfigRead(call) && failed < times) {
        failed += 1;
        return fail();
      }
      return new Response(JSON.stringify(CONFIG), { status: 200 });
    });
  };

  beforeEach(() => {
    ({ org, site } = makeSite());
    clearConfigCache();
  });

  afterEach(() => {
    restoreFetch();
    clearConfigCache();
  });

  it('reports the error and does not cache it', async () => {
    failConfigReads({ times: 1 });
    const failed = await fetchConfig(org, site);
    expect(failed).to.deep.equal({ loadError: 'Failed to fetch' });
    expect((await validateConfig(failed)).errors).to.deep.equal(['Failed to fetch']);
    const options = await fetchConfig(org, site);
    expect(options.config.data[0].value).to.equal('site');
    expect(configReads()).to.have.length(2);
  });

  it('reports a config that is not JSON', async () => {
    failConfigReads({ times: 1, fail: () => new Response('<html></html>', { status: 200 }) });
    const failed = await fetchConfig(org, site);
    expect(failed.loadError).to.be.a('string');
    const options = await fetchConfig(org, site);
    expect(options.config.data[0].value).to.equal('site');
  });

  it('marks every url instead of reading pages for translation', async () => {
    failConfigReads();
    const connector = { dnt: { addDnt: (content) => content } };
    const { urls } = await getUrls(org, site, { connector }, '/en', '/en', [{ suppliedPath: '/en/page' }], true);
    expect(urls[0].error).to.equal('Failed to fetch');
    expect(calls.some(({ url }) => url.endsWith('.html'))).to.equal(false);
  });

  it('loads pages for copy without reading the translate config', async () => {
    failConfigReads();
    const { urls } = await getUrls(org, site, {}, '/en', '/en', [{ suppliedPath: '/en/page' }], true);
    expect(urls[0].error).to.be.undefined;
    expect(configReads()).to.have.length(0);
    expect(calls.some(({ url }) => url.endsWith('.html'))).to.equal(true);
  });

  it('shows the error in validate without selecting an unchecked page', async () => {
    failConfigReads();
    const el = document.createElement('nx-loc-validate');
    const url = { pathname: '/en/page', checked: false };
    el._org = org;
    el._site = site;
    el._urls = [url];
    await el.checkUrls();
    el.handleChanged(url);
    expect(el._message).to.deep.equal({ type: 'error', text: CONFIG_ERROR });
    expect(el._configSheet).to.be.undefined;
    expect(url.checked).to.equal(false);
    expect(configReads()).to.have.length(1);
  });

  it('keeps the config error in validate when the author moves on', async () => {
    failConfigReads();
    const el = document.createElement('nx-loc-validate');
    el._org = org;
    el._site = site;
    el._urls = [{ pathname: '/en/page', checked: false }];
    await el.checkUrls();
    const actions = [];
    el.addEventListener('action', (e) => actions.push(e));
    await el.handleAction({ detail: { view: 'basics' } });
    await el.handleAction({ detail: { view: 'options' } });
    expect(el._message).to.deep.equal({ type: 'error', text: CONFIG_ERROR });
    expect(actions).to.have.length(0);
  });
});
