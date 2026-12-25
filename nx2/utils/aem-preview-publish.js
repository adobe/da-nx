/*
 * Copyright 2026 Adobe. All rights reserved.
 * AEM admin preview / live (publish) flows aligned with da.live helpers.
 */
import { HLX_ADMIN } from './utils.js';
import {
  daFetch, aem, isHlx6, source,
} from './api.js';
import { accessRequests } from './access-requests.js';

const AEM_PERMISSION_TPL = '{"users":{"total":1,"limit":1,"offset":0,"data":[]},"data":{"total":1,"limit":1,"offset":0,"data":[{}]},":names":["users","data"],":version":3,":type":"multi-sheet"}';

const ACTION_ROLES = { preview: 'basic_author', publish: 'basic_publish' };
const HLX6_ACTION_ROLES = { preview: 'author', publish: 'publish' };

async function fetchSidekickHosts(org, site) {
  const path = `/${org}/${site}/config.json`;
  const [owner, repo, ...parts] = path.slice(1).split('/');
  const name = parts.pop() || repo || owner;
  parts.push(name.replace('.html', ''));
  const url = `${HLX_ADMIN}/sidekick/${owner}/${repo}/main/${parts.join('/')}`;
  const resp = await daFetch({ url, opts: { method: 'GET' } });
  if (!resp.ok) return {};
  try {
    return await resp.json();
  } catch {
    return {};
  }
}

export async function getAemHrefs(fullPath) {
  const [org, site, ...pathParts] = fullPath.slice(1).split('/');
  const pathname = `/${pathParts.join('/')}`;
  const { host, liveHost, previewHost: preview } = await fetchSidekickHosts(org, site);
  const prod = host || liveHost;
  if (!preview || !prod) return null;
  return {
    preview: new URL(pathname, `https://${preview}`),
    prod: new URL(pathname, `https://${prod}`),
  };
}

async function saveToAem(path, action) {
  const call = action === 'live' ? aem.publish : aem.preview;
  const resp = await call(path);
  if (!resp.ok) {
    const { status } = resp;
    const authErr = [401, 403].includes(status);
    const message = authErr ? `Not authorized to ${action}.` : `Error during ${action}`;
    const xerror = resp.headers.get('x-error');
    const error = { action, status, type: 'error', message };
    if (xerror && !authErr) {
      error.details = xerror.replace('[admin] ', '').replace(/^Unable to preview '[^']*':\s*/, '');
    }
    return { error };
  }
  return resp.json();
}

/**
 * @param {{ org?: string, site?: string, path?: string }} state
 * @returns {string | null} Lowercased AEM path `/owner/repo/...` or null if incomplete.
 */
export function buildAemPathFromHashState(state) {
  const { org, site, path } = state || {};
  if (!org || !site || !path) return null;
  const segments = [org, site, ...path.split('/').filter(Boolean)].map((s) => s.toLowerCase());
  return `/${segments.join('/')}`;
}

/**
 * Normalizes a code branch name (e.g. the `?ref=` param) to its AEM hostname form.
 * @param {string | null | undefined} ref
 * @returns {string | null} Branch hostname segment, or null for none / `main` / `local`.
 */
export function getAemBranch(ref) {
  if (!ref) return null;
  const branch = ref.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return ['main', 'local'].includes(branch) ? null : branch;
}

/**
 * @param {{ aemPath: string, branch: string, tier: 'preview' | 'live', webPath: string }} params
 * @returns {string | null} `https://{branch}--{site}--{org}.aem.{page|live}{webPath}`
 */
export function getAemBranchHref({
  aemPath, branch, tier, webPath,
}) {
  const [org, site] = aemPath?.slice(1).split('/') || [];
  if (!branch || !org || !site || !webPath) return null;
  const tld = tier === 'live' ? 'live' : 'page';
  return `https://${branch}--${site}--${org}.aem.${tld}${webPath}`;
}

/**
 * @param {{ message?: string, details?: string }} error
 * @returns {string}
 */
export function formatAemPreviewPublishError(error) {
  if (!error?.message) return 'Unknown error';
  return error.details ? `${error.message}: ${error.details}` : error.message;
}

/**
 * Preview (admin `preview`) or publish (`live` after a successful preview),
 * then resolve the URL to open.
 * When `branch` is set, the URL targets that code branch instead of main / the CDN host.
 * @param {{ aemPath: string, action: 'preview' | 'publish', branch?: string | null }} params
 * @returns {Promise<{ ok: true, url: string } | { ok: false, error: Record<string, unknown> }>}
 */
export async function runAemPreviewOrPublish({ aemPath, action, branch }) {
  if (action !== 'preview' && action !== 'publish') {
    return { ok: false, error: { message: 'Invalid action', type: 'error' } };
  }

  const jsonPreview = await saveToAem(aemPath, 'preview');
  if (jsonPreview.error) {
    return { ok: false, error: jsonPreview.error };
  }

  let json = jsonPreview;
  if (action === 'publish') {
    json = await saveToAem(aemPath, 'live');
    if (json.error) {
      // saveToAem builds the error against the internal 'live' action; rewrite
      // it to 'publish' so the dialog and role request reflect what the user asked for.
      const message = json.error.message.replace(/live(?=\.?$)/, 'publish');
      return { ok: false, error: { ...json.error, action: 'publish', message } };
    }
  }

  const env = action === 'publish' ? json.live : json.preview;
  const href = env?.url;
  const branchHref = getAemBranchHref({
    aemPath, branch, tier: action === 'publish' ? 'live' : 'preview', webPath: json.webPath,
  });
  const aemHrefs = branchHref ? null : await getAemHrefs(aemPath);
  const tier = action === 'publish' ? 'prod' : 'preview';
  const url = branchHref || ((aemHrefs?.[tier] && json.webPath)
    ? `${aemHrefs[tier].origin}${json.webPath}`
    : href);

  if (!url) {
    return { ok: false, error: { message: 'Preview URL missing from response.', type: 'error' } };
  }

  return { ok: true, url };
}

async function saveRoleRequest({ org, site, action, profile }) {
  const path = '/.da/aem-permission-requests.json';
  let json = JSON.parse(AEM_PERMISSION_TPL);
  const getResp = await source.get({ org, site, path });
  if (getResp.ok) {
    try { json = await getResp.json(); } catch { /* fall back to template */ }
  }

  const entry = {
    Email: profile.email,
    'First Name': profile.first_name,
    'Last Name': profile.last_name,
    'Country Code': '',
    Id: profile.authId,
    'Role Request': ACTION_ROLES[action],
  };
  json.users.data = [entry, ...json.users.data.filter((u) => u.Email !== entry.Email)];

  return source.save({ org, site, path, body: JSON.stringify(json) });
}

/**
 * Files a role request for the current IMS user, so an admin can grant
 * preview/publish access: in the DA permission requests file, or on Helix 6
 * with the publish requests worker.
 * @param {string} org
 * @param {string} site
 * @param {string} action  'preview' | 'publish'
 * @returns {Promise<{ message: [string, string] }>}
 */
export async function requestAemRole(org, site, action) {
  const profile = await window.adobeIMS?.getProfile();
  if (!profile) {
    return {
      message: ['Could not get user profile.', 'Please sign in and try again.'],
    };
  }

  const resp = await isHlx6(org, site)
    ? await accessRequests.create({ org, site, role: HLX6_ACTION_ROLES[action] })
    : await saveRoleRequest({ org, site, action, profile });

  if (!resp.ok) {
    return {
      message: ['Could not request permissions.', 'Please notify your administrator.'],
    };
  }
  return { message: ['Successfully requested role!', 'An administrator will need to approve.'] };
}
