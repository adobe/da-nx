import { isHlx6 } from './api.js';
import { fetchDaConfigs, getFirstSheet } from './daConfig.js';

/** The DA editors that an `editor.path` rule can name. The name is the path of the editor URL. */
export const EDITOR = Object.freeze({
  EDIT: 'edit',
  CANVAS: 'canvas',
  FORM: 'form',
  SHEET: 'sheet',
});

const WILDCARD = '*';
const GLOBSTAR = '**';

const escapeRegExp = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toUndefinedIfEmpty = (str) => str?.trim() || undefined;

/**
 * @typedef {{ pattern: string, editor?: string, icon?: string, label?: string }} EditorPathRule
 */

/**
 * Parses an `editor.path` rule value: `<path pattern>=<editor URL>|<icon URL>|<label>`.
 * The icon and label are optional; a label may itself contain `|`.
 * @param {string} value The rule value.
 * @returns {EditorPathRule|undefined} `undefined` when the value has no `=`.
 */
export function parseEditorPathRule(value) {
  if (typeof value !== 'string') return undefined;
  const separator = value.indexOf('=');
  if (separator < 0) return undefined;
  const [editor, icon, ...label] = value.slice(separator + 1).split('|');
  return {
    pattern: value.slice(0, separator).trim(),
    editor: toUndefinedIfEmpty(editor),
    icon: toUndefinedIfEmpty(icon),
    label: toUndefinedIfEmpty(label.join('|')),
  };
}

const toSegmentSource = (segment) => (segment === WILDCARD
  ? '[^/]+'
  : segment.split(WILDCARD).map(escapeRegExp).join('[^/]*'));

const compilePattern = (pattern) => {
  if (!pattern.includes(WILDCARD)) {
    return {
      test: (path) => path.startsWith(pattern),
      literalLength: pattern.length,
      globstars: 0,
      wildcards: 0,
    };
  }
  const segments = pattern.replace(/\/+$/, '/').split('/')
    .map((segment) => (segment === GLOBSTAR ? segment : segment.replace(/\*+/g, WILDCARD)))
    .filter((segment, i, all) => !(segment === GLOBSTAR && all[i - 1] === GLOBSTAR));
  const source = segments
    .map((segment, i) => {
      if (segment !== GLOBSTAR) return `${i ? '/' : ''}${toSegmentSource(segment)}`;
      // A trailing /** matches the path itself or anything below it, but not a longer name.
      return i === segments.length - 1 ? '(?:/|$)' : '(?:/[^/]+)*';
    })
    .join('');
  const regex = new RegExp(`^${source}`);
  const literal = segments.filter((segment) => segment !== GLOBSTAR).join('/');
  return {
    test: (path) => regex.test(path),
    literalLength: literal.replaceAll(WILDCARD, '').length,
    globstars: segments.filter((segment) => segment === GLOBSTAR).length,
    wildcards: (literal.match(/\*/g) || []).length,
  };
};

const bySpecificity = (a, b) => b.literalLength - a.literalLength
  || a.globstars - b.globstars
  || a.wildcards - b.wildcards
  || a.index - b.index;

/**
 * Compiles `editor.path` rule values once into a resolver for many paths. See `docs/editor-path.md`
 * for the pattern syntax and precedence.
 * @param {string[]} [editorConfs] The `editor.path` rule values, highest priority first.
 * @returns {(path: string) => (EditorPathRule|undefined)} Resolves a full `/org/site/...` path
 *   to its winning rule, or `undefined` when no rule matches.
 */
export function compileEditorPathRules(editorConfs) {
  const rules = (Array.isArray(editorConfs) ? editorConfs : [])
    .map(parseEditorPathRule)
    .filter(Boolean)
    .map((rule, index) => ({ rule: Object.freeze(rule), index, ...compilePattern(rule.pattern) }))
    .sort(bySpecificity);
  return (path) => (typeof path === 'string'
    ? rules.find(({ test }) => test(path))?.rule
    : undefined);
}

/**
 * Returns the editor that the `editor.path` rules assign to a path.
 * @param {string} path The full `/org/site/...` path.
 * @param {string[]} [editorConfs] The `editor.path` rule values.
 * @param {string} [defaultEditor] The editor to use when no rule matches or the rule has no editor.
 * @returns {string|undefined}
 */
export function getConfiguredEditor(path, editorConfs, defaultEditor) {
  return compileEditorPathRules(editorConfs)(path)?.editor ?? defaultEditor;
}

/**
 * Returns the `EDITOR` value of an editor URL, e.g. `form` for `/form#` or `https://da.live/form#`.
 * @param {string} [editor] The editor URL of an `editor.path` rule.
 * @returns {string|undefined} `undefined` when the URL is not a known editor.
 */
export function toEditorName(editor) {
  if (!editor) return undefined;
  try {
    const name = new URL(editor, window.location.origin).pathname.slice(1);
    return Object.values(EDITOR).find((value) => value === name);
  } catch {
    return undefined;
  }
}

/**
 * Returns the `EDITOR` value that the `editor.path` rules assign to a path. Helix 6 sites
 * keep org settings in the site's default profile, so only the site config is read there.
 * Other sites read the org and site configs.
 * @param {{ org: string, site: string, path: string }} params `path` is relative to the site.
 * @returns {Promise<string|undefined>} `undefined` when no rule matches a known editor.
 */
export async function getEditorName({ org, site, path }) {
  try {
    const hlx6 = await isHlx6(org, site);
    const [orgConfig, siteConfig] = fetchDaConfigs({ org, site });
    // Site rules come first, so they win over org rules with the same prefix.
    const configs = await Promise.all(hlx6 ? [siteConfig] : [siteConfig, orgConfig]);
    const editorConfs = configs.filter(Boolean)
      .flatMap((json) => getFirstSheet(json) || [])
      .filter(({ key, value }) => key === 'editor.path' && value)
      .map(({ value }) => value);
    return toEditorName(getConfiguredEditor(`/${org}/${site}/${path.replace(/^\/+/, '')}`, editorConfs));
  } catch {
    return undefined;
  }
}
