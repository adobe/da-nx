import { expect } from '@esm-bundle/chai';
import { DA_ORIGIN } from '../../../../nx2/public/utils/constants.js';
import { calls, installFetch, restoreFetch } from '../../../nx2/mocks/fetch.js';
import { loadConfig, saveConfig } from '../../../../nx/blocks/secure-org/utils.js';

const EMAIL = 'new-admin@example.com';

const sheet = (data) => ({ total: data.length, limit: data.length, offset: 0, data });
const settings = sheet([{ key: 'aem.repositoryId', value: 'author.example.com' }]);
const library = sheet([{ title: 'Blocks', path: '/library/blocks.json' }]);
const notes = { 'private-notes': sheet([{ note: 'keep' }]) };
const permissions = sheet([{ path: 'CONFIG', groups: 'admins@example.com', actions: 'write' }]);

async function save({ config, status }) {
  installFetch({ body: JSON.stringify(config), status });
  await saveConfig('org', EMAIL);
  return calls
    .filter(({ method }) => method === 'POST')
    .map(({ url, body }) => ({ url, config: JSON.parse(body.get('config')) }));
}

async function getSaved(config) {
  const [saved] = await save({ config });
  const { permissions: added, ...rest } = saved.config;
  expect(added.data.map(({ path, groups, actions }) => ({ path, groups, actions }))).to.deep.equal([
    { path: 'CONFIG', groups: EMAIL, actions: 'write' },
    { path: '/ + **', groups: EMAIL, actions: 'write' },
  ]);
  return rest;
}

describe('secure-org utils', () => {
  afterEach(() => restoreFetch());

  describe('loadConfig', () => {
    it('returns the config of an org', async () => {
      installFetch({ body: JSON.stringify({ permissions }) });
      expect(await loadConfig('org')).to.deep.equal({ status: 200, json: { permissions } });
    });

    it('returns no config and no message for an org without a config', async () => {
      installFetch({ status: 404 });
      expect(await loadConfig('org')).to.deep.equal({ status: 404 });
    });

    [401, 403].forEach((status) => {
      it(`says the user is not authorized on a ${status}`, async () => {
        installFetch({ status });
        const { message } = await loadConfig('org');
        expect(message).to.equal('You are not authorized to change this organization.');
      });
    });

    [429, 500].forEach((status) => {
      it(`says the config could not be loaded on a ${status}`, async () => {
        installFetch({ status });
        const { message } = await loadConfig('org');
        expect(message).to.equal('Could not load the config of this organization. Please try again.');
      });
    });
  });

  describe('saveConfig', () => {
    it('saves the default sheets for an org without a config', async () => {
      const [{ url, config }] = await save({ status: 404 });
      expect(url).to.equal(`${DA_ORIGIN}/config/org/`);
      expect(config[':names']).to.deep.equal(['data', 'permissions']);
      expect(config.permissions.data.map(({ groups }) => groups)).to.deep.equal([EMAIL, EMAIL]);
    });

    it('adds permissions to a config with several sheets', async () => {
      const config = { data: settings, library, ':names': ['data', 'library'], ':version': 3, ':type': 'multi-sheet' };
      expect(await getSaved(config)).to.deep.equal({
        ...config, ':names': ['data', 'library', 'permissions'],
      });
    });

    it('adds permissions to a config with several sheets but no data sheet', async () => {
      const config = {
        library, flags: settings, ':names': ['library', 'flags'], ':version': 3, ':type': 'multi-sheet', ':private': notes,
      };
      expect(await getSaved(config)).to.deep.equal({
        ...config, ':names': ['library', 'flags', 'permissions'],
      });
    });

    it('keeps the name of the only sheet and the private sheets', async () => {
      const config = { ...library, ':colWidths': [200, 300], ':sheetname': 'library', ':type': 'sheet', ':private': notes };
      expect(await getSaved(config)).to.deep.equal({
        library: { ...library, ':colWidths': [200, 300] },
        ':names': ['library', 'permissions'],
        ':version': 3,
        ':type': 'multi-sheet',
        ':private': notes,
      });
    });

    it('keeps private sheets of a config without other sheets', async () => {
      expect(await getSaved({ ':private': notes })).to.deep.equal({
        ':names': ['permissions'], ':version': 3, ':type': 'multi-sheet', ':private': notes,
      });
    });

    it('does not save when the org already has permissions', async () => {
      expect(await save({ config: { ...permissions, ':sheetname': 'permissions', ':type': 'sheet' } })).to.deep.equal([]);
      restoreFetch();
      expect(await save({ config: { data: settings, permissions, ':names': ['data', 'permissions'], ':type': 'multi-sheet' } })).to.deep.equal([]);
    });

    it('does not save when the config could not be loaded', async () => {
      expect(await save({ status: 500 })).to.deep.equal([]);
      restoreFetch();
      expect(await save({ status: 403 })).to.deep.equal([]);
    });

    [
      [403, 'You are not authorized to change this organization.'],
      [503, 'Could not save the config of this organization. Please try again.'],
    ].forEach(([status, message]) => {
      it(`says why the config was not saved on a ${status}`, async () => {
        installFetch();
        window.fetch = async (_, { method }) => new Response('{}', { status: method === 'POST' ? status : 200 });
        expect(await saveConfig('org', EMAIL)).to.deep.equal({ message });
      });
    });

    it('returns no message when the config was saved', async () => {
      installFetch();
      expect((await saveConfig('org', EMAIL)).message).to.equal(undefined);
    });
  });
});
