import { isHlx6 } from './api.js';
import { fetchDaConfigs, getFirstSheet } from './daConfig.js';

/** The DA editors that an `editor.path` rule can name. The name is the path of the editor URL. */
export const EDITOR = Object.freeze({
  EDIT: 'edit',
  CANVAS: 'canvas',
  FORM: 'form',
  SHEET: 'sheet',
});

/**
 * Returns the editor that the `editor.path` rules assign to a path. A rule value is
 * `<path prefix>=<editor URL>`. The longest matching prefix wins.
 * @param {string} path The full `/org/site/...` path.
 * @param {string[]} [editorConfs] The `editor.path` rule values.
 * @param {string} [defaultEditor] The editor to use when no rule matches.
 * @returns {string|undefined}
 */
export function getConfiguredEditor(path, editorConfs, defaultEditor) {
  const matchedConfs = (editorConfs || []).filter(
    (conf) => path.startsWith(conf.split('=')[0]),
  );
  if (matchedConfs.length === 0) return defaultEditor;

  const matchedConf = matchedConfs.sort(
    (a, b) => b.split('=')[0].length - a.split('=')[0].length,
  )[0];
  return matchedConf.split('=')[1];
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
