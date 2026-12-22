import { normalizeLocation } from './utils.js';
import { sourceFetch } from './source.js';

const VALID_ACTIONS = ['translate', 'copy', 'rollout', 'skip'];
const DEFAULT_ENV = 'prod';
const SKIPPED_ENV_KEYS = ['name', 'all', 'key'];
const KEY_PATH = 'translation.service.key.path';

// Blocks path traversal in the dynamic connector import.
const CONNECTOR_NAME = /^[a-z0-9-]+$/;

const hasValue = (value) => String(value ?? '').trim() !== '';
const splitList = (value) => String(value ?? '').split(',').map((v) => v.trim()).filter(Boolean);

/**
 * Joins items into readable prose: "a", "a and b", "a, b, and c".
 * @param {string[]} items - Items to join.
 * @returns {string} Joined text.
 */
function joinList(items, conjunction = 'and') {
  if (items.length < 3) return items.join(` ${conjunction} `);
  return `${items.slice(0, -1).join(', ')}, ${conjunction} ${items.at(-1)}`;
}

/**
 * Converts a service display name to its connector directory name.
 * @param {string} name - Service name, e.g. "Global Link".
 * @returns {string} Connector directory name.
 */
export function getConnectorName(name) {
  return String(name ?? '').trim().toLowerCase().replaceAll(' ', '-');
}

/**
 * Flattens key/value rows into a map. Tolerates malformed rows.
 * @param {object[]} data - Sheet rows.
 * @returns {Object<string, string>} Key/value map.
 */
function rowsToMap(data) {
  const rows = Array.isArray(data) ? data : [];
  return rows.reduce((acc, row) => {
    if (row?.key) acc[String(row.key).trim()] = row.value;
    return acc;
  }, {});
}

/**
 * Flattens config sheet rows into a key/value map. Tolerates malformed rows.
 * @param {object} sheets - Config sheets.
 * @returns {Object<string, string>} Config map.
 */
function toConfigMap(sheets) {
  return rowsToMap(sheets?.config?.data);
}

/**
 * Groups "translation.service.{env}.{prop}" entries by env.
 * @param {Object<string, string>} map - Flattened key/value map.
 * @returns {Object<string, Object<string, string>>} Values per env.
 */
function toEnvs(map) {
  return Object.keys(map).reduce((envs, key) => {
    const match = key.match(/^translation\.service\.([^.]+)\.(.+)$/);
    if (!match || SKIPPED_ENV_KEYS.includes(match[1])) return envs;
    const [, env, prop] = match;
    envs[env] ??= {};
    envs[env][prop] = map[key];
    return envs;
  }, {});
}

/**
 * Checks that a service has a known connector and its required values.
 * @param {object} params
 * @param {string} params.name - Service name.
 * @param {Object<string, string>} [params.values] - Values for the selected env.
 * @param {string} [params.env] - Selected env, used in messages.
 * @param {boolean} [params.credentials] - Also check credential keys (config + key sheet values).
 * @returns {Promise<string[]>} Error messages.
 */
export async function validateServiceValues({
  name,
  values = {},
  env = DEFAULT_ENV,
  credentials = false,
}) {
  if (!hasValue(name)) return ['Translation service is not set. Add "translation.service.name" to the translate config.'];
  const connector = getConnectorName(name);
  const mod = CONNECTOR_NAME.test(connector)
    ? await import(`../connectors/${connector}/index.js`).catch(() => undefined)
    : undefined;
  if (!Array.isArray(mod?.requiredKeys)) {
    return [`Unknown translation service "${name}". Check "translation.service.name" in the translate config.`];
  }
  const missing = (keys) => keys.filter((key) => !hasValue(values[key]));
  const label = (key) => `translation.service.${env}.${key}`;
  const credentialKeys = credentials && Array.isArray(mod.requiredCredentialKeys)
    ? mod.requiredCredentialKeys : [];
  const quote = (key) => `"${label(key)}"`;
  const anyGroups = Array.isArray(mod.requiredAnyKeys) ? mod.requiredAnyKeys : [];
  const absent = [
    ...[...missing(mod.requiredKeys), ...missing(credentialKeys)].map(quote),
    ...anyGroups
      .filter((group) => !group.some((key) => hasValue(values[key])))
      .map((group) => `one of ${joinList(group.map(quote), 'or')}`),
  ];
  if (!absent.length) return [];
  return [`Translation service "${name}" is missing ${joinList(absent)}.`];
}

/**
 * Reads the key sheet referenced by "translation.service.key.path".
 * @param {string} keyPath - Key sheet URL.
 * @returns {Promise<{ map?: Object<string, string>, error?: string }>} Key map, or an error.
 */
async function fetchKeySheet(keyPath) {
  const fail = (detail) => ({ error: `Unable to read the service key sheet "${keyPath}" (${detail}). Check "${KEY_PATH}" and your access to it.` });
  try {
    // An admin.da.live source url goes to the source bus on a Helix 6 site.
    const resp = await sourceFetch(keyPath);
    if (!resp?.ok) return fail(`status ${resp?.status ?? 'unknown'}`);
    const json = await resp.json();
    return { map: rowsToMap(json?.data) };
  } catch {
    return fail('request failed or response is not valid JSON');
  }
}

/**
 * Validates the service config (name, every listed env's required values, and key sheet).
 * @param {Object<string, string>} config - Flattened config map.
 * @returns {Promise<string[]>} Error messages.
 */
async function validateConnector(config) {
  const name = config['translation.service.name'];
  const envs = toEnvs(config);
  const keyPath = String(config[KEY_PATH] ?? '').trim();

  const listed = splitList(config['translation.service.all.env'])
    .filter((e) => !SKIPPED_ENV_KEYS.includes(e));
  const envList = listed.length ? listed : [DEFAULT_ENV];
  const errors = [];

  let keyEnvs = {};
  let keyReadable = true;
  if (keyPath) {
    const { map, error } = await fetchKeySheet(keyPath);
    keyReadable = !error;
    if (error) errors.push(error);
    else keyEnvs = toEnvs(map);
  }

  const hasEnvValues = Object.keys(envs).length || Object.keys(keyEnvs).length;
  const emptyEnvs = hasValue(name) && hasEnvValues && listed.length
    ? listed.filter((e) => !envs[e] && !keyEnvs[e]) : [];
  emptyEnvs.forEach((e) => errors.push(`Environment "${e}" in "translation.service.all.env" has no "translation.service.${e}.*" values.`));

  // The key sheet takes precedence over the config sheet, as at runtime.
  const filled = envList.filter((env) => !emptyEnvs.includes(env));
  const serviceErrors = await Promise.all((filled.length ? filled : envList.slice(0, 1))
    .map((env) => validateServiceValues({
      name,
      values: { ...envs[env], ...keyEnvs[env] },
      env,
      credentials: keyReadable,
    })));
  return [...new Set([...errors, ...serviceErrors.flat()])];
}

/**
 * Validates one language row's own fields (not cross-row checks).
 * @param {object} row - Language row.
 * @param {string} label - Row label, e.g. `Language "French"`.
 * @returns {string[]} Error messages.
 */
function validateRow(row, label) {
  const errors = [];
  const actions = splitList(row.actions);
  const missing = [
    !hasValue(row.name) && 'name',
    !hasValue(row.code) && 'code',
    !hasValue(row.location) && 'location',
    !actions.length && 'actions',
  ].filter(Boolean);
  if (missing.length) errors.push(`${label} is missing ${joinList(missing.map((f) => `"${f}"`))}.`);

  if (hasValue(row.location) && !String(row.location).trim().startsWith('/')) {
    errors.push(`${label} has location "${row.location}" that does not start with "/".`);
  }

  if (hasValue(row.source) && !String(row.source).trim().startsWith('/')) {
    errors.push(`${label} has source "${row.source}" that does not start with "/".`);
  }

  const unknown = actions.filter((a) => !VALID_ACTIONS.includes(a.toLowerCase()));
  if (unknown.length) {
    const noun = unknown.length > 1 ? 'actions' : 'action';
    errors.push(`${label} has unknown ${noun} ${joinList(unknown.map((a) => `"${a}"`))}. Valid actions: ${VALID_ACTIONS.join(', ')}.`);
  }
  return errors;
}

/**
 * Reports values shared by more than one row, one message per value.
 * @param {Map<string, { value: string, who: string[] }>} groups - Rows grouped by normalized value.
 * @param {string} field - Field name, e.g. "code".
 * @returns {string[]} Error messages.
 */
function reportDuplicates(groups, field) {
  return [...groups.values()]
    .filter(({ who }) => who.length > 1)
    .map(({ value, who }) => `Languages ${joinList(who)} share ${field} "${value}".`);
}

/**
 * Finds circular "source language" chains. Self-references are reported elsewhere.
 * @param {object[]} rows - Language sheet rows.
 * @returns {string[][]} Language names per cycle, in chain order.
 */
function findSourceCycles(rows) {
  const sourceOf = new Map();
  rows.forEach((row) => {
    const source = row?.['source language'];
    if (row?.name && hasValue(source) && source !== row.name) sourceOf.set(row.name, source);
  });

  const done = new Set();
  const cycles = [];
  sourceOf.forEach((_, start) => {
    const path = [];
    let node = start;
    while (node !== undefined && sourceOf.has(node) && !done.has(node) && !path.includes(node)) {
      path.push(node);
      node = sourceOf.get(node);
    }
    if (path.includes(node)) cycles.push(path.slice(path.indexOf(node)));
    path.forEach((name) => done.add(name));
  });
  return cycles;
}

/**
 * Validates the language rows.
 * @param {object[]} rows - Language sheet rows.
 * @param {Object<string, string>} config - Flattened config map.
 * @returns {string[]} Error messages.
 */
function validateLanguages(rows, config) {
  if (!rows.length) return ['No languages are configured. Add rows to the "languages" sheet of the translate config.'];

  const errors = [];
  const exactNames = new Set(rows.map((row) => row?.name).filter(Boolean));
  const groups = { code: new Map(), location: new Map() };
  const group = (field, key, value, who) => {
    const entry = groups[field].get(key) ?? { value, who: [] };
    entry.who.push(who);
    groups[field].set(key, entry);
  };

  rows.forEach((row, idx) => {
    const label = hasValue(row?.name) ? `Language "${String(row.name).trim()}"` : `Language row ${idx + 1}`;
    if (!row || typeof row !== 'object') {
      errors.push(`${label} is not valid.`);
      return;
    }
    errors.push(...validateRow(row, label));

    const sourceLang = row['source language'];
    if (hasValue(sourceLang)) {
      if (!exactNames.has(sourceLang)) {
        errors.push(`${label} has source language "${sourceLang}", which is not a configured language.`);
      } else if (sourceLang === row.name) {
        errors.push(`${label} has itself as its source language.`);
      }
    }

    const who = hasValue(row.name) ? `"${String(row.name).trim()}"` : `row ${idx + 1}`;
    if (hasValue(row.code)) group('code', String(row.code).trim().toLowerCase(), String(row.code).trim(), who);
    if (hasValue(row.location)) {
      group('location', normalizeLocation(row.location).toLowerCase(), String(row.location).trim(), who);
    }
  });

  errors.push(...reportDuplicates(groups.code, 'code'), ...reportDuplicates(groups.location, 'location'));
  findSourceCycles(rows).forEach((cycle) => {
    const who = joinList(cycle.map((name) => `"${String(name).trim()}"`));
    errors.push(`Languages ${who} form a circular source language chain.`);
  });

  const defaultSource = config['source.language'];
  if (hasValue(defaultSource) && !exactNames.has(defaultSource)) {
    errors.push(`"source.language" is "${defaultSource}", which is not a configured language.`);
  }
  return errors;
}

/**
 * Validates the translate config sheets. The service is checked only when a row uses Translate.
 * Never throws.
 * @param {object} sheets - Config sheets from `fetchConfig`.
 * @returns {Promise<{ errors: string[] }>} Human-readable errors; empty when valid.
 */
export async function validateConfig(sheets) {
  if (sheets?.loadError) return { errors: [sheets.loadError] };
  if (!sheets || sheets.error || !(sheets.config || sheets.languages)) {
    return { errors: ['No translate config available. Add a ".da/translate.json" config to the site or org.'] };
  }
  const config = toConfigMap(sheets);
  const rows = Array.isArray(sheets.languages?.data) ? sheets.languages.data : [];
  const usesTranslate = rows.some((row) => splitList(row?.actions)
    .some((action) => action.toLowerCase() === 'translate'));
  const connectorErrors = usesTranslate ? await validateConnector(config) : [];
  return { errors: [...validateLanguages(rows, config), ...connectorErrors] };
}

/**
 * Builds the error message shown in the loc actions bar.
 * @param {string[]} errors - Validation errors.
 * @returns {{ type: string, text: string, items?: string[] }} Message; several errors add `items`.
 */
export function configErrorMessage(errors) {
  if (errors.length === 1) return { type: 'error', text: errors[0] };
  return { type: 'error', text: `Translate config has ${errors.length} issues:`, items: errors };
}

/**
 * Validates a persisted project service (`options.service`).
 * @param {object} service - Service with `name` plus its env values.
 * @returns {Promise<{ errors: string[] }>} Human-readable errors; empty when valid.
 */
export async function validateService(service) {
  const { name, env, ...values } = service ?? {};
  return { errors: await validateServiceValues({ name, values, env }) };
}
