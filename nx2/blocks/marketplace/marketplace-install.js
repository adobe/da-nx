// Reads and writes the site config sheets an extension is installed into
// (`library` for plugins, `apps` for apps). Pure helpers first, network last.
import { config } from '../../utils/api.js';
import { toUrl } from './marketplace-readme.js';

const LOAD_ERROR = 'Could not load site config.';
const SAVE_ERROR = 'Could not install extension.';

const getRows = ({ json, sheet }) => {
  if (!json) return [];
  const rows = json[':type'] === 'multi-sheet'
    ? json[sheet]?.data
    : json[':sheetname'] === sheet && json.data;
  return Array.isArray(rows) ? rows : [];
};

const normalizePath = (value) => {
  const trimmed = String(value ?? '').trim();
  return (toUrl(trimmed)?.href ?? trimmed).replace(/\/$/, '');
};

// The site config editor identifies rows by name ("My Tool" = "my tool"), so a row with the
// same name counts as installed too; adding it again would create an invalid duplicate.
const nameOf = (title) => String(title ?? '').trim().toLowerCase().replaceAll(' ', '-');

export function isInstalled({
  json, sheet, path, title,
}) {
  const target = normalizePath(path);
  const name = title && nameOf(title);
  return getRows({ json, sheet })
    .some((row) => normalizePath(row.path) === target || (name && nameOf(row.title) === name));
}

// Column names follow the site config editor: apps use `image`, library plugins `icon`.
export function getInstallRow({ item, sheet }) {
  const iconKey = sheet === 'library' ? 'icon' : 'image';
  return {
    title: item.title,
    path: item.tryHref,
    ...(item.iconHref && { [iconKey]: item.iconHref }),
  };
}

const sheetOf = (data) => ({
  total: data.length, limit: data.length, offset: 0, data,
});

const emptyConfig = () => ({ ':names': [], ':version': 3, ':type': 'multi-sheet' });

// A single-sheet config becomes a multi-sheet so the new sheet can sit next to it.
const toMultiSheet = (json) => {
  if (!json) return emptyConfig();
  if (json[':type'] === 'multi-sheet') return structuredClone(json);
  const {
    ':sheetname': name = 'data', ':type': _, ':private': priv, ...rest
  } = structuredClone(json);
  return {
    [name]: rest,
    ':names': [name],
    ':version': 3,
    ':type': 'multi-sheet',
    ...(priv && { ':private': priv }),
  };
};

// Returns a copy with the row appended; a missing sheet is added after the existing ones.
export function addInstallRow({ json, sheet, row }) {
  const result = toMultiSheet(json);
  const rows = [...getRows({ json: result, sheet }), row];
  if (!result[sheet]) result[':names'] = [...result[':names'], sheet];
  result[sheet] = { ...result[sheet], ...sheetOf(rows) };
  return result;
}

export async function loadInstallState({ org, site }) {
  try {
    const resp = await config.get({ org, site, cachebust: true });
    const canWrite = Boolean(resp.permissions?.includes('write'));
    if (resp.status === 404) return { json: null, canWrite };
    if (!resp.ok) return { error: LOAD_ERROR, status: resp.status };
    return { json: await resp.json(), canWrite };
  } catch {
    return { error: LOAD_ERROR };
  }
}

export async function saveInstall({ org, site, json }) {
  try {
    const resp = await config.save({ org, site, body: JSON.stringify(json) });
    if (!resp.ok) return { error: SAVE_ERROR, status: resp.status };
    return { ok: true };
  } catch {
    return { error: SAVE_ERROR };
  }
}
