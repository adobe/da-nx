import { DA_ORIGIN } from '../../../nx2/public/utils/constants.js';
import { daFetch } from '../../../nx2/utils/api.js';

const DEF_CONFIG = `{
    "data": {
        "total": 1,
        "limit": 1,
        "offset": 0,
        "data": [{}]
    },
    "permissions": {
        "total": 2,
        "limit": 2,
        "offset": 0,
        "data": [
          {
              "path": "CONFIG",
              "groups": "{{EMAIL}}",
              "actions": "write",
              "comments": "The ability to set configurations for an org."
          },
          {
              "path": "/ + **",
              "groups": "{{EMAIL}}",
              "actions": "write",
              "comments": "The ability to create content."
          }
        ]
    },
    ":names": [
        "data",
        "permissions"
    ],
    ":version": 3,
    ":type": "multi-sheet"
}`;

async function fetchConfig(org, body) {
  let opts;
  if (body) opts = { method: 'POST', body };

  return daFetch({ url: `${DA_ORIGIN}/config/${org}/`, opts });
}

function getErrorMessage(status, action) {
  return status === 401 || status === 403
    ? 'You are not authorized to change this organization.'
    : `Could not ${action} the config of this organization. Please try again.`;
}

export async function loadConfig(org) {
  const resp = await fetchConfig(org);

  const result = { status: resp.status };

  if (!resp.ok) {
    if (resp.status !== 404) result.message = getErrorMessage(resp.status, 'load');
  } else {
    const json = await resp.json();
    if (json) result.json = json;
  }

  return result;
}

export function hasPermissions(json) {
  return !!json?.permissions || json?.[':sheetname'] === 'permissions';
}

function addPermissions(config, permissions) {
  const { ':sheetname': name = 'data', ':type': _, ':private': priv, ...sheet } = config;
  // The rows of a single sheet are at the top level
  const sheets = Array.isArray(config.data)
    ? { [name]: sheet, ':names': [name], ...(priv && { ':private': priv }) }
    : config;

  return {
    ':version': 3,
    ...sheets,
    permissions,
    ':names': [...(sheets[':names'] ?? []), 'permissions'],
    ':type': 'multi-sheet',
  };
}

export async function saveConfig(org, email) {
  // The config may have changed since the org was loaded
  const { message, json } = await loadConfig(org);
  if (message || hasPermissions(json)) return { message };

  const defConfigStr = DEF_CONFIG.replaceAll('{{EMAIL}}', email);
  const defConfig = JSON.parse(defConfigStr);
  const config = json ? addPermissions(json, defConfig.permissions) : defConfig;

  const body = new FormData();
  body.append('config', JSON.stringify(config));

  const resp = await fetchConfig(org, body);
  return resp.ok ? {} : { message: getErrorMessage(resp.status, 'save') };
}
