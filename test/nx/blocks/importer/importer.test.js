import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/importer/importer.js';
import { importAll } from '../../../../nx/blocks/importer/index.js';
import { AEM_API, DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { callsTo, installFetch, restoreFetch } from '../../../nx2/mocks/fetch.js';

const TOO_LARGE = 'File is too large for the target site.';

function serve({ saveStatus, pingHlx6 = true }) {
  installFetch({ pingHlx6 });
  const recorded = window.fetch;
  window.fetch = async (url, opts) => {
    const resp = await recorded(url, opts);
    const isSave = [AEM_API, DA_ADMIN].some((origin) => url.toString().startsWith(origin));
    return isSave ? new Response('', { status: saveStatus }) : resp;
  };
}

async function importFile(toRepo, href = 'https://main--site--org.aem.page/big.pdf') {
  const url = new URL(href);
  url.toOrg = 'org';
  url.toRepo = toRepo;
  await importAll([url], false, '', () => {}, () => {});
  return url;
}

async function showErrors(urls) {
  const el = document.createElement('nx-importer');
  document.body.append(el);
  el._urls = urls;
  el._expanded = 'errors';
  await el.updateComplete;
  const rows = [...el.shadowRoot.querySelectorAll('.results li')].slice(1);
  return rows.map((row) => ({
    path: row.querySelector('.path').textContent.trim(),
    status: row.querySelector('.status').textContent,
    error: row.querySelector('.error')?.textContent,
  }));
}

describe('Importer', () => {
  afterEach(() => {
    restoreFetch();
    document.querySelector('nx-importer')?.remove();
  });

  it('gives a reason for a file the Helix 6 API refuses as too large', async () => {
    serve({ saveStatus: 413 });
    const url = await importFile('importer-large');

    expect(callsTo(AEM_API).length).to.equal(1);
    expect(url.status).to.equal(413);
    expect(url.error).to.equal(TOO_LARGE);
  });

  it('gives a reason for a file a legacy site refuses as too large', async () => {
    serve({ saveStatus: 413, pingHlx6: false });
    const url = await importFile('importer-legacy');

    expect(callsTo(DA_ADMIN).length).to.equal(1);
    expect(url.status).to.equal(413);
    expect(url.error).to.equal(TOO_LARGE);
  });

  it('gives no reason for a saved file or another failed save', async () => {
    serve({ saveStatus: 201 });
    const saved = await importFile('importer-saved');
    restoreFetch();
    serve({ saveStatus: 429 });
    const busy = await importFile('importer-busy');

    expect([saved.status, saved.error]).to.deep.equal([201, undefined]);
    expect([busy.status, busy.error]).to.deep.equal([429, undefined]);
  });

  it('shows the reason under the URL in the error list', async () => {
    const large = Object.assign(new URL('https://main--site--org.aem.page/big.pdf'), { status: 413, error: TOO_LARGE });
    const missing = Object.assign(new URL('https://main--site--org.aem.page/gone'), { status: 404 });

    expect(await showErrors([large, missing])).to.deep.equal([
      { path: large.href, status: '413', error: TOO_LARGE },
      { path: missing.href, status: '404', error: undefined },
    ]);
  });
});
