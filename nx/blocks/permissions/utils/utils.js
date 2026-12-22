import { AEM_ORIGIN, DA_ORIGIN } from '../../../../nx2/public/utils/constants.js';
import {
  AEM_API, daFetch, isHlx6, source,
} from '../../../../nx2/utils/api.js';
import { accessRequests } from '../../../../nx2/utils/access-requests.js';

// See: https://www.aem.live/docs/authentication-setup-authoring
const AEM_ROLES = ['admin', 'basic_author', 'basic_publish', 'author', 'publish', 'develop', 'config', 'config_admin', 'view'];

// Helix 6 has no basic roles, so approving one would grant nothing.
const HLX6_ROLES = { basic_author: 'author', basic_publish: 'publish' };

const REQUESTS_PATH = '/.da/aem-permission-requests.json';

function pathToDetails(path) {
  const [, org, site] = path.split('/');
  return { org, site };
}

function handleError(status, path) {
  const error = { error: true, status };

  if (status === 404) return { ...error, message: `Permissions do not exist for ${path}.` };
  if (status === 403) return { ...error, message: `Not authorized to view permissions for ${path}.` };
  if (status === 401) return { ...error, message: `Not authorized to view permissions for ${path}.` };

  return { ...error, message: `Unknown error getting permissions for: ${path}.` };
}

async function formatOrgUsers(resp) {
  const json = await resp.json();

  json.users = json.users.map((user) => ({
    ...user,
    aemId: user.id,
    id: user.email,
  }));

  return json;
}

// Only admins get the whole site config; for others it lacks fields such as lastModified.
async function isHlx6Admin({ org, site }) {
  if (!await isHlx6(org, site)) return false;
  const resp = await daFetch({ url: `${AEM_API}/${org}/sites/${site}/config.json` });
  return resp.ok && Boolean((await resp.json()).lastModified);
}

async function formatAccess(resp, path) {
  const json = await resp.json();

  // The API leaves everything out for users who may not read the roles.
  if (!Object.keys(json).length && !await isHlx6Admin(pathToDetails(path))) {
    return handleError(403, path);
  }

  const roles = json.admin?.role || {};

  const users = Object.keys(roles).reduce((acc, key) => {
    roles[key].forEach((email) => {
      let user = acc.find((existingUser) => existingUser.email === email);
      if (!user) {
        user = { email, roles: [] };
        acc.push(user);
      }
      user.roles = [...user.roles, key];
    });

    return acc;
  }, []);
  return { users };
}

function fetchRequests({ org, site }) {
  if (site) return source.get({ org, site, path: REQUESTS_PATH });
  return daFetch({ url: `${DA_ORIGIN}/source/${org}${REQUESTS_PATH}` });
}

function saveRequests({ org, site, json }) {
  const body = JSON.stringify(json);
  if (site) return source.save({ org, site, path: REQUESTS_PATH, body });

  const formData = new FormData();
  formData.set('data', new Blob([body], { type: 'application/json' }));
  return daFetch({ url: `${DA_ORIGIN}/source/${org}${REQUESTS_PATH}`, opts: { method: 'POST', body: formData } });
}

// Build from present parts only; an empty string lets user.js fall back
// to the email (a template literal would yield "undefined undefined").
const getDisplayName = (...names) => names.filter(Boolean).join(' ');

async function getSheetUsers({ org, site, hlx6 }) {
  const resp = await fetchRequests({ org, site });
  if (!resp.ok) return [];
  return (await resp.json()).users?.data.map((user) => {
    const requested = (user['Role Request'] || '').split(',')
      .map((role) => role.trim())
      .filter(Boolean);
    return {
      displayName: getDisplayName(user['First Name'], user['Last Name']),
      email: user.Email,
      id: user.Id,
      requested: hlx6
        ? [...new Set(requested.map((role) => HLX6_ROLES[role] ?? role))]
        : requested,
    };
  }) || [];
}

export async function getDaUsers(path) {
  const { org, site } = pathToDetails(path);
  const hlx6 = Boolean(site) && await isHlx6(org, site);
  if (!hlx6) return { users: await getSheetUsers({ org, site }) };

  const [resp, sheetUsers] = await Promise.all([
    accessRequests.list({ org, site }),
    getSheetUsers({ org, site, hlx6 }),
  ]);
  const { requests } = resp.ok ? await resp.json().catch(() => ({})) : {};
  if (!requests) {
    return { users: sheetUsers, message: `Some requests for ${path} could not be loaded.` };
  }

  const users = requests.map(({ email, firstName, lastName, role }) => ({
    displayName: getDisplayName(firstName, lastName),
    email,
    id: email,
    requested: [role],
  }));
  const isStored = ({ email }) => users.some((user) => user.email === email);
  return { users: [...users, ...sheetUsers.filter((user) => !isStored(user))] };
}

async function fetchAemOrg(org) {
  return daFetch({ url: `${AEM_ORIGIN}/config/${org}.json` });
}

async function getAccessHref(org, site) {
  if (await isHlx6(org, site)) return `${AEM_API}/${org}/sites/${site}/config/access.json`;
  return `${AEM_ORIGIN}/config/${org}/sites/${site}/access.json`;
}

async function fetchAemSite(org, site) {
  const resp = await daFetch({ url: await getAccessHref(org, site) });
  if (resp.status === 404) {
    return {
      ok: true,
      json: async () => ({
        admin: {
          requireAuth: 'false',
          role: {
            admin: [],
            author: [],
            publish: [],
          },
        },
      }),
    };
  }
  return resp;
}

async function saveToAem(href, json, method = 'POST') {
  const opts = { method };

  if (method === 'POST') {
    opts.body = JSON.stringify(json);
    opts.headers = { 'Content-Type': 'application/json' };
  }

  return daFetch({ url: href, opts });
}

export async function getAemConfig(suppliedPath) {
  const { org, site } = pathToDetails(suppliedPath);
  const resp = site ? await fetchAemSite(org, site) : await fetchAemOrg(org);
  if (!resp.ok) return handleError(resp.status, suppliedPath);
  if (site) return formatAccess(resp, suppliedPath);
  return formatOrgUsers(resp);
}

function compareRoles(aemUser, daUser) {
  // If no requests, give back all the AEM roles
  if (daUser.requested.length < 1) return { roles: aemUser.roles, requested: [] };

  // Filter down to only net new requests
  const requested = daUser.requested
    .filter((requestedRole) => !aemUser.roles.some((role) => role === requestedRole));

  // Combine existing AEM roles with new requests
  return { roles: aemUser.roles, requested };
}

export function combineUsers(daUsers, aemUsers) {
  // Combine up all the existing AEM users that have new requests
  const combined = aemUsers.reduce((acc, aemUser) => {
    const foundUser = daUsers.find((daUser) => daUser.email === aemUser.email);

    // If user wasn't found in DA users, push them to aemUsers.
    if (!foundUser) {
      acc.aemUsers.push(aemUser);
      return acc;
    }

    const { roles, requested } = compareRoles(aemUser, foundUser);
    const userType = requested.length > 0 ? 'daUsers' : 'aemUsers';
    acc[userType].push({ ...aemUser, ...foundUser, roles, requested });

    return acc;
  }, { daUsers: [], aemUsers: [] });

  const onlyRequests = daUsers.filter((daUser) => {
    const inDaCombined = combined.daUsers.find((user) => daUser.email === user.email);
    const inAemCombined = combined.aemUsers.find((user) => daUser.email === user.email);
    return !inDaCombined && !inAemCombined && daUser.requested.length > 0;
  });

  combined.daUsers.push(...onlyRequests);

  // If there's absolutely nothing, drop the entire DA user list
  // user.js will see there are no permissions and put some default requests into an inactive state.
  if (combined.aemUsers.length === 0 && combined.daUsers.length === 0) {
    return { daUsers };
  }

  return combined;
}

async function clearSheetRequests({ org, site, path, user }) {
  const resp = await fetchRequests({ org, site });
  if (!resp.ok) return handleError(resp.status, path);
  const json = await resp.json();

  // Un-sanitized will be a capital Email as this can be pasted from adminconsole CSV.
  const daUsers = json.users?.data.filter((data) => data.Email === user.email);
  if (!daUsers?.length) return null;
  daUsers.forEach((daUser) => { daUser['Role Request'] = ''; });

  return saveRequests({ org, site, json });
}

export async function clearRequests(path, user) {
  const { org, site } = pathToDetails(path);
  if (!site || !await isHlx6(org, site)) return clearSheetRequests({ org, site, path, user });

  const resp = await accessRequests.clear({ org, site, email: user.email });
  if (!resp.ok) return resp;

  // Requests from the previous editor are still in the sheet.
  const sheetResp = await clearSheetRequests({ org, site, path, user });
  return !sheetResp || sheetResp.status === 404 ? resp : sheetResp;
}

async function saveAndClear(path, user, href, json, method) {
  const resp = await saveToAem(href, json, method);

  // Make sure existing requests are cleared out.
  if (resp.ok) await clearRequests(path, user);

  return resp;
}

async function approveSiteUser(org, site, path, user) {
  // Fetch a fresh copy of permissions
  const resp = site ? await fetchAemSite(org, site) : fetchAemOrg(org);
  if (!resp.ok) return handleError(resp.status, path);
  const json = await resp.json();
  json.admin ??= {};
  json.admin.role ??= {};

  const { requested = [], roles = [] } = user;

  const approvedRoles = [...new Set([...requested, ...roles])];

  AEM_ROLES.forEach((role) => {
    const existingRoleUsers = json.admin.role[role] || [];

    // Find the role in the approved role array
    const found = approvedRoles.some((approvedRole) => approvedRole === role);

    if (found) {
      // If found, check to see if the user is already in the list.
      const exists = existingRoleUsers.some((existingUser) => existingUser === user.email);

      // It's possible there's nothing in the role, so set it if the user isn't already there
      if (!exists) json.admin.role[role] = [...existingRoleUsers, user.email];
    } else {
      // Check to see if there are existing users in the current role
      if (!existingRoleUsers.length) return;

      // Ensure this user is removed if they've had the role taken away from them
      json.admin.role[role] = existingRoleUsers.filter(
        (existingUser) => existingUser !== user.email,
      );
    }
  });

  return saveAndClear(path, user, await getAccessHref(org, site), json);
}

async function approveOrgUser(org, path, user) {
  const { email, aemId, requested = [], roles = [] } = user;
  const approvedRoles = [...new Set([...requested, ...roles])];

  const usersHref = `${AEM_ORIGIN}/config/${org}/users`;
  const aemHref = aemId ? `${usersHref}/${aemId}.json` : `${usersHref}.json`;

  const json = { email, roles: approvedRoles };
  if (aemId) json.id = aemId;

  return saveAndClear(path, user, aemHref, json);
}

export async function approveUser(path, user) {
  const { org, site } = pathToDetails(path);

  if (site) return approveSiteUser(org, site, path, user);

  return approveOrgUser(org, path, user);
}

async function removeSiteUser(org, site, path, user) {
  // Fetch a fresh copy of permissions
  const resp = await fetchAemSite(org, site);
  if (!resp.ok) return handleError(resp.status, path);
  const json = await resp.json();

  Object.keys(json.admin.role).forEach((key) => {
    const roleUsers = json.admin.role[key];
    json.admin.role[key] = roleUsers.filter((roleUser) => roleUser !== user.email);
  });

  return saveAndClear(path, user, await getAccessHref(org, site), json);
}

async function removeOrgUser(org, path, user) {
  const aemHref = `${AEM_ORIGIN}/config/${org}/users/${user.aemId}.json`;

  return saveAndClear(path, user, aemHref, null, 'DELETE');
}

export async function removeUser(path, user) {
  const { org, site } = pathToDetails(path);

  if (site) return removeSiteUser(org, site, path, user);

  return removeOrgUser(org, path, user);
}
