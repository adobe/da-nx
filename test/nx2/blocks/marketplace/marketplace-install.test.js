import { expect } from '@esm-bundle/chai';
import { DA_ADMIN } from '../../../../nx2/utils/utils.js';
import {
  calls, installFetch, restoreFetch, lastCall,
} from '../../mocks/fetch.js';
import {
  isInstalled,
  addInstallRow,
  getInstallRow,
  loadInstallState,
  saveInstall,
} from '../../../../nx2/blocks/marketplace/marketplace-install.js';

const APP = 'https://da.live/app/o/r/tools/apps/msm/msm';

const multi = (sheets) => ({
  ...Object.fromEntries(Object.entries(sheets).map(([name, data]) => [name, {
    total: data.length, limit: data.length, offset: 0, data,
  }])),
  ':names': Object.keys(sheets),
  ':version': 3,
  ':type': 'multi-sheet',
});

describe('isInstalled', () => {
  const json = multi({ data: [], apps: [{ title: 'MSM', path: ` ${APP}/ ` }] });

  it('matches the path in the target sheet, ignoring whitespace and a trailing slash', () => {
    expect(isInstalled({ json, sheet: 'apps', path: APP })).to.equal(true);
  });

  it('does not match other sheets, other paths or missing config', () => {
    expect(isInstalled({ json, sheet: 'library', path: APP })).to.equal(false);
    expect(isInstalled({ json, sheet: 'apps', path: `${APP}-other` })).to.equal(false);
    expect(isInstalled({ json: null, sheet: 'apps', path: APP })).to.equal(false);
  });

  it('treats an entry with the same name as installed, since the title identifies a row', () => {
    const named = multi({ apps: [{ title: ' msm ', path: 'https://other.example/msm' }] });
    expect(isInstalled({
      json: named, sheet: 'apps', path: APP, title: 'MSM',
    })).to.equal(true);
  });

  it('reads a single-sheet config whose sheet has the target name', () => {
    const single = { ':type': 'sheet', ':sheetname': 'apps', data: [{ path: APP }] };
    expect(isInstalled({ json: single, sheet: 'apps', path: APP })).to.equal(true);
  });
});

describe('getInstallRow', () => {
  const item = { title: 'MSM', tryHref: APP, iconHref: 'https://da.live/media/msm.png' };

  it('uses image for apps and icon for library plugins', () => {
    expect(getInstallRow({ item, sheet: 'apps' })).to.deep.equal({ title: 'MSM', path: APP, image: item.iconHref });
    expect(getInstallRow({ item, sheet: 'library' })).to.deep.equal({ title: 'MSM', path: APP, icon: item.iconHref });
  });

  it('leaves the icon out when there is none', () => {
    expect(getInstallRow({ item: { title: 'MSM', tryHref: APP }, sheet: 'apps' })).to.deep.equal({ title: 'MSM', path: APP });
  });
});

describe('addInstallRow', () => {
  const row = { title: 'MSM', path: APP };

  it('appends to an existing sheet without touching the input', () => {
    const json = multi({ data: [{ key: 'a', value: '1' }], apps: [{ title: 'Other', path: 'x' }] });
    const before = structuredClone(json);
    const result = addInstallRow({ json, sheet: 'apps', row });
    expect(json).to.deep.equal(before);
    expect(result.apps.data).to.deep.equal([{ title: 'Other', path: 'x' }, row]);
    expect(result.apps.total).to.equal(2);
    expect(result.data).to.deep.equal(json.data);
  });

  it('keeps private settings and other sheet metadata', () => {
    const json = {
      ...multi({ data: [{ key: 'a', value: '1' }], apps: [] }),
      ':private': { 'private-data': { data: [{ key: 'secret', value: 'x' }] } },
    };
    json.data[':colWidths'] = [100, 200];
    const result = addInstallRow({ json, sheet: 'apps', row });
    expect(result[':private']).to.deep.equal(json[':private']);
    expect(result.data[':colWidths']).to.deep.equal([100, 200]);

    const single = {
      ':type': 'sheet', ':sheetname': 'data', ':private': { p: 1 }, data: [],
    };
    expect(addInstallRow({ json: single, sheet: 'apps', row })[':private']).to.deep.equal({ p: 1 });
  });

  it('adds a missing sheet after the existing ones', () => {
    const json = multi({ data: [{ key: 'a', value: '1' }] });
    const result = addInstallRow({ json, sheet: 'library', row });
    expect(result[':names']).to.deep.equal(['data', 'library']);
    expect(result.library.data).to.deep.equal([row]);
  });

  it('turns a single-sheet config into a multi-sheet one, keeping its data', () => {
    const json = {
      ':type': 'sheet', ':sheetname': 'data', total: 1, limit: 1, offset: 0, data: [{ key: 'a', value: '1' }],
    };
    const result = addInstallRow({ json, sheet: 'apps', row });
    expect(result[':type']).to.equal('multi-sheet');
    expect(result[':names']).to.deep.equal(['data', 'apps']);
    expect(result.data.data).to.deep.equal([{ key: 'a', value: '1' }]);
    expect(result.apps.data).to.deep.equal([row]);
  });

  it('creates a config when the site has none', () => {
    const result = addInstallRow({ json: null, sheet: 'apps', row });
    expect(result[':names']).to.deep.equal(['apps']);
    expect(result.apps.data).to.deep.equal([row]);
  });
});

describe('loadInstallState', () => {
  // isHlx6 memoizes per org/site, so each test uses its own site.
  let counter = 0;
  const site = () => {
    counter += 1;
    return `site-${counter}`;
  };
  afterEach(() => restoreFetch());

  it('returns the site config and write access', async () => {
    const json = multi({ apps: [{ path: APP }] });
    installFetch({ body: JSON.stringify(json), headers: { 'x-da-actions': '/o/s/=read,write' } });
    const s = site();
    const result = await loadInstallState({ org: 'o', site: s });
    expect(result).to.deep.equal({ json, canWrite: true });
    expect(calls.some(({ url }) => url.startsWith(`${DA_ADMIN}/config/o/${s}/`))).to.equal(true);
  });

  it('reports read-only access', async () => {
    installFetch({ body: '{}', headers: { 'x-da-actions': '/o/s/=read' } });
    expect((await loadInstallState({ org: 'o', site: site() })).canWrite).to.equal(false);
  });

  it('treats a missing config as empty', async () => {
    installFetch({ status: 404, body: '', headers: { 'x-da-actions': '/o/s/=read,write' } });
    expect(await loadInstallState({ org: 'o', site: site() })).to.deep.equal({ json: null, canWrite: true });
  });

  it('returns an error when the config cannot be read', async () => {
    installFetch({ status: 403, body: '' });
    expect(await loadInstallState({ org: 'o', site: site() }))
      .to.deep.equal({ error: 'Could not load site config.', status: 403 });
  });
});

describe('saveInstall', () => {
  let counter = 0;
  const site = () => {
    counter += 1;
    return `save-${counter}`;
  };
  afterEach(() => restoreFetch());

  it('saves the whole config', async () => {
    installFetch({ status: 200 });
    const json = multi({ apps: [{ path: APP }] });
    const s = site();
    expect(await saveInstall({ org: 'o', site: s, json })).to.deep.equal({ ok: true });
    const call = lastCall();
    expect(call.method).to.equal('PUT');
    expect(call.url).to.equal(`${DA_ADMIN}/config/o/${s}/`);
    expect(JSON.parse(call.body.get('config'))).to.deep.equal(json);
  });

  it('returns an error when saving fails', async () => {
    installFetch({ status: 403 });
    expect(await saveInstall({ org: 'o', site: site(), json: {} }))
      .to.deep.equal({ error: 'Could not install extension.', status: 403 });
  });
});
