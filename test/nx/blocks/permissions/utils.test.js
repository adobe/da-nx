import { expect } from '@esm-bundle/chai';
import { DA_ORIGIN } from '../../../../nx2/public/utils/constants.js';
import {
  AEM_API, DA_ADMIN, HLX_ADMIN, PUBLISH_REQUESTS,
} from '../../../../nx2/utils/utils.js';
import {
  approveUser,
  clearRequests,
  combineUsers,
  getAemConfig,
  getDaUsers,
  removeUser,
} from '../../../../nx/blocks/permissions/utils/utils.js';

const GROUP = '138a07885ee042d20a495cfa/authors';
const REQUESTER = { Id: 'uid-1', Email: 'user@example.com', 'First Name': 'Test', 'Last Name': 'User' };

const STORED = { email: 'user@example.com', firstName: 'Test', lastName: 'User', role: 'publish' };

const sheet = (...rows) => ({
  users: { total: rows.length, limit: rows.length, offset: 0, data: rows },
  data: { total: 1, limit: 1, offset: 0, data: [{}] },
  ':names': ['users', 'data'],
  ':version': 3,
  ':type': 'multi-sheet',
});

const access = () => ({
  admin: {
    role: { admin: ['admin@example.com'], author: [GROUP], publish: [] },
    acl: { jp: { paths: ['/jp/**'], role: { publish: [GROUP] } } },
    requireAuth: 'auto',
  },
});

// isHlx6 caches per org/site for the lifetime of the page, so each test uses its own site.
let counter = 0;
const uniqSite = () => {
  counter += 1;
  return `permissions-${counter}`;
};

const urlsFor = (site) => ({
  hlx6: {
    requests: `${AEM_API}/org/sites/${site}/source/.da/aem-permission-requests.json`,
    access: `${AEM_API}/org/sites/${site}/config/access.json`,
    config: `${AEM_API}/org/sites/${site}/config.json`,
    stored: `${PUBLISH_REQUESTS}/api/access-requests?org=org&site=${site}`,
    clear: `${PUBLISH_REQUESTS}/api/access-requests/clear`,
  },
  legacy: {
    requests: `${DA_ADMIN}/source/org/${site}/.da/aem-permission-requests.json`,
    access: `${HLX_ADMIN}/config/org/sites/${site}/access.json`,
  },
});

describe('permissions utils', () => {
  let origFetch;
  let calls;

  const mockFetch = ({ hlx6 = false, docs = {}, denied = [], stored = [] }) => {
    window.fetch = async (url, opts = {}) => {
      const href = url.toString();
      calls.push({ href, method: opts.method || 'GET', body: opts.body });
      if (href.startsWith(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { headers: hlx6 ? { 'x-api-upgrade-available': 'true' } : {} });
      }
      if (denied.includes(href) && (opts.method === 'POST' || !docs[href])) return new Response('', { status: 403 });
      if (href.startsWith(`${PUBLISH_REQUESTS}/api/access-requests?`)) return new Response(JSON.stringify({ requests: stored }));
      if (opts.method === 'POST') return new Response('{}', { status: 201 });
      if (!docs[href]) return new Response('', { status: 404 });
      return new Response(JSON.stringify(docs[href]));
    };
  };

  const posted = (href) => calls.find((call) => call.href === href && call.method === 'POST');
  const hosts = () => [...new Set(calls
    .filter(({ href }) => !href.startsWith(`${HLX_ADMIN}/ping/`))
    .map(({ href }) => new URL(href).origin))];

  beforeEach(() => {
    calls = [];
    origFetch = window.fetch;
  });

  afterEach(() => {
    window.fetch = origFetch;
    localStorage.removeItem('hlx6-upgrade');
  });

  describe('Helix 6 site', () => {
    let site;
    let path;
    let urls;

    beforeEach(() => {
      site = uniqSite();
      path = `/org/${site}`;
      urls = urlsFor(site).hlx6;
    });

    it('reads the requests of the sheet from the source bus', async () => {
      mockFetch({ hlx6: true, docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'publish' }) } });
      const { users } = await getDaUsers(path);
      expect(users).to.deep.equal([{
        displayName: 'Test User', email: 'user@example.com', id: 'uid-1', requested: ['publish'],
      }]);
      expect(hosts()).to.not.include(DA_ADMIN).and.not.include(HLX_ADMIN);
    });

    it('lists the requests kept by the worker', async () => {
      mockFetch({ hlx6: true, stored: [STORED, { ...STORED, email: 'b@example.com', firstName: '', lastName: '', role: 'author' }] });
      expect((await getDaUsers(path)).users).to.deep.equal([
        { displayName: 'Test User', email: 'user@example.com', id: 'user@example.com', requested: ['publish'] },
        { displayName: '', email: 'b@example.com', id: 'b@example.com', requested: ['author'] },
      ]);
    });

    it('lists the requests of the worker and the sheet, one per user', async () => {
      const other = { ...REQUESTER, Id: 'uid-2', Email: 'other@example.com', 'Role Request': 'admin' };
      mockFetch({
        hlx6: true,
        stored: [STORED],
        docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'basic_author' }, other) },
      });
      const { users } = await getDaUsers(path);
      expect(users.map(({ email, requested }) => [email, requested])).to.deep.equal([
        ['user@example.com', ['publish']],
        ['other@example.com', ['admin']],
      ]);
    });

    it('reports requests it could not load and keeps those of the sheet', async () => {
      mockFetch({
        hlx6: true,
        docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'publish' }) },
        denied: [urls.stored],
      });
      const { users, message } = await getDaUsers(path);
      expect(users.map(({ email }) => email)).to.deep.equal(['user@example.com']);
      expect(message).to.equal(`Some requests for ${path} could not be loaded.`);
    });

    it('keeps the requests of the sheet when the worker answers without a list', async () => {
      mockFetch({
        hlx6: true,
        docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'publish' }) },
        stored: null,
      });
      const { users, message } = await getDaUsers(path);
      expect(users.map(({ email }) => email)).to.deep.equal(['user@example.com']);
      expect(message).to.equal(`Some requests for ${path} could not be loaded.`);
    });

    it('clears an approved request in the worker', async () => {
      mockFetch({ hlx6: true, stored: [STORED], docs: { [urls.access]: access() } });
      const { users: [user] } = await getDaUsers(path);
      const resp = await approveUser(path, user);
      expect(resp.status).to.equal(201);
      expect(JSON.parse(posted(urls.access).body).admin.role.publish).to.deep.equal(['user@example.com']);
      expect(JSON.parse(posted(urls.clear).body)).to.deep.equal({ org: 'org', site, email: 'user@example.com' });
      expect(posted(urls.requests)).to.equal(undefined);
    });

    it('clears a denied request in the worker and the sheet', async () => {
      const row = { ...REQUESTER, 'Role Request': 'basic_author' };
      mockFetch({ hlx6: true, stored: [STORED], docs: { [urls.requests]: sheet(row, row) } });
      const { users: [user] } = await getDaUsers(path);
      const resp = await clearRequests(path, user);
      expect(resp.ok).to.equal(true);
      expect(Boolean(posted(urls.clear))).to.equal(true);
      const { users } = JSON.parse(posted(urls.requests).body);
      expect(users.data.map((data) => data['Role Request'])).to.deep.equal(['', '']);
      expect(posted(urls.access)).to.equal(undefined);
    });

    it('keeps the sheet when the worker does not clear the request', async () => {
      mockFetch({
        hlx6: true,
        docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'publish' }) },
        denied: [urls.clear],
      });
      const resp = await clearRequests(path, { email: 'user@example.com' });
      expect(resp.status).to.equal(403);
      expect(posted(urls.requests)).to.equal(undefined);
    });

    it('offers author and publish for basic role requests', async () => {
      const rows = [
        { ...REQUESTER, 'Role Request': 'basic_author' },
        { ...REQUESTER, Email: 'other@example.com', 'Role Request': 'basic_publish, publish, admin' },
      ];
      mockFetch({ hlx6: true, docs: { [urls.requests]: sheet(...rows) } });
      const { users } = await getDaUsers(path);
      expect(users[0].requested).to.deep.equal(['author']);
      expect(users[1].requested).to.deep.equal(['publish', 'admin']);
    });

    it('lists IMS groups with their roles', async () => {
      mockFetch({ hlx6: true, docs: { [urls.access]: access() } });
      const { users } = await getAemConfig(path);
      expect(users).to.deep.equal([
        { email: 'admin@example.com', roles: ['admin'] },
        { email: GROUP, roles: ['author'] },
      ]);
      expect(hosts()).to.not.include(DA_ADMIN).and.not.include(HLX_ADMIN);
    });

    it('approves a request on a site without admin roles', async () => {
      mockFetch({
        hlx6: true,
        docs: {
          [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'author' }),
          [urls.access]: { site: { allow: ['*@example.com'] } },
        },
      });
      expect(await getAemConfig(path)).to.deep.equal({ users: [] });
      const { users: [user] } = await getDaUsers(path);
      await approveUser(path, user);
      expect(JSON.parse(posted(urls.access).body)).to.deep.equal({
        site: { allow: ['*@example.com'] },
        admin: { role: { author: ['user@example.com'] } },
      });
    });

    it('approves a request and keeps IMS groups and path rules', async () => {
      const other = { ...REQUESTER, Email: 'other@example.com', 'Role Request': 'author' };
      mockFetch({
        hlx6: true,
        docs: {
          [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'basic_publish' }, other),
          [urls.access]: access(),
        },
      });
      const { users: [user] } = await getDaUsers(path);
      const resp = await approveUser(path, user);

      expect(resp.status).to.equal(201);
      const expected = access();
      expected.admin.role.publish = ['user@example.com'];
      expect(JSON.parse(posted(urls.access).body)).to.deep.equal(expected);
      expect(JSON.parse(posted(urls.requests).body)).to.deep.equal(sheet({ ...REQUESTER, 'Role Request': '' }, other));
      expect(hosts()).to.not.include(DA_ADMIN).and.not.include(HLX_ADMIN);
    });

    it('reports roles the user may not read', async () => {
      mockFetch({ hlx6: true, docs: { [urls.access]: {}, [urls.config]: { version: 1 } } });
      const result = await getAemConfig(path);
      expect(result).to.deep.equal({
        error: true, status: 403, message: `Not authorized to view permissions for ${path}.`,
      });
    });

    it('shows an admin a site with empty access settings', async () => {
      const config = { version: 1, lastModified: '2026-12-22T10:00:00.000Z' };
      mockFetch({ hlx6: true, docs: { [urls.access]: {}, [urls.config]: config } });
      expect(await getAemConfig(path)).to.deep.equal({ users: [] });
    });

    it('clears a request when the sheet has no users', async () => {
      const noUsers = { ...sheet(), users: undefined };
      mockFetch({ hlx6: true, docs: { [urls.requests]: noUsers } });
      const resp = await clearRequests(path, { email: 'user@example.com' });
      expect(resp.status).to.equal(201);
    });

    it('keeps the request when the roles are not saved', async () => {
      mockFetch({
        hlx6: true,
        docs: {
          [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'admin' }),
          [urls.access]: access(),
        },
        denied: [urls.access],
      });
      const { users: [user] } = await getDaUsers(path);
      const resp = await approveUser(path, user);
      expect(resp.status).to.equal(403);
      expect(posted(urls.requests)).to.equal(undefined);
    });

    it('takes the view role away', async () => {
      const config = access();
      config.admin.role.view = ['*@example.com', 'user@example.com'];
      mockFetch({ hlx6: true, docs: { [urls.access]: config } });
      await approveUser(path, { email: 'user@example.com', roles: [] });
      expect(JSON.parse(posted(urls.access).body).admin.role.view).to.deep.equal(['*@example.com']);
    });

    it('denies a request without changing roles', async () => {
      mockFetch({ hlx6: true, docs: { [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'publish' }) } });
      const resp = await clearRequests(path, { email: 'user@example.com' });
      expect(resp.status).to.equal(201);
      expect(JSON.parse(posted(urls.requests).body).users.data[0]['Role Request']).to.equal('');
      expect(posted(urls.access)).to.equal(undefined);
      expect(hosts()).to.not.include(DA_ADMIN).and.not.include(HLX_ADMIN);
    });

    it('removes an IMS group', async () => {
      mockFetch({ hlx6: true, docs: { [urls.access]: access() } });
      await removeUser(path, { email: GROUP, roles: ['author'] });
      const expected = access();
      expected.admin.role.author = [];
      expect(JSON.parse(posted(urls.access).body)).to.deep.equal(expected);
      expect(hosts()).to.not.include(DA_ADMIN).and.not.include(HLX_ADMIN);
    });

    it('removes a user who has a row in the request sheet', async () => {
      const config = access();
      config.admin.role.publish = ['user@example.com'];
      mockFetch({
        hlx6: true,
        docs: {
          [urls.requests]: sheet({ ...REQUESTER, 'Role Request': '' }),
          [urls.access]: config,
        },
      });
      const { users } = await getAemConfig(path);
      const { aemUsers } = combineUsers((await getDaUsers(path)).users, users);
      await removeUser(path, aemUsers.find((user) => user.email === 'user@example.com'));
      expect(JSON.parse(posted(urls.access).body)).to.deep.equal(access());
    });
  });

  describe('legacy site', () => {
    it('keeps the requests on DA and the roles on the Admin API', async () => {
      const site = uniqSite();
      const path = `/org/${site}`;
      const urls = urlsFor(site).legacy;
      mockFetch({
        docs: {
          [urls.requests]: sheet({ ...REQUESTER, 'Role Request': 'basic_publish' }),
          [urls.access]: access(),
        },
      });
      const { users: [user] } = await getDaUsers(path);
      expect(user.requested).to.deep.equal(['basic_publish']);
      await approveUser(path, user);

      expect(JSON.parse(posted(urls.access).body).admin.role.basic_publish).to.deep.equal(['user@example.com']);
      const saved = JSON.parse(await posted(urls.requests).body.get('data').text());
      expect(saved.users.data[0]['Role Request']).to.equal('');
      expect(hosts()).to.deep.equal([DA_ADMIN, HLX_ADMIN]);
    });
  });

  it('denies a pasted user without a request', async () => {
    const site = uniqSite();
    const { requests } = urlsFor(site).legacy;
    mockFetch({ docs: { [requests]: sheet(REQUESTER) } });
    const resp = await clearRequests(`/org/${site}`, { email: 'user@example.com' });
    expect(resp.status).to.equal(201);
  });

  describe('org', () => {
    it('reads the org request sheet without a site check', async () => {
      const href = `${DA_ORIGIN}/source/org/.da/aem-permission-requests.json`;
      mockFetch({ docs: { [href]: sheet({ ...REQUESTER, 'Role Request': 'admin' }) } });
      const { users: [user] } = await getDaUsers('/org');
      expect(user.requested).to.deep.equal(['admin']);
      expect(calls.map((call) => call.href)).to.deep.equal([href]);
    });
  });
});
