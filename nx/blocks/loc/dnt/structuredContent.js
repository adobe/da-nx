// See docs/loc-structured-content.md.

const DOC_TYPE = 'sc-doc';
const VALUE_TYPE = 'sc-value';

export const VALUE_SELECTOR = `[data-type="${VALUE_TYPE}"]`;

const toBase64 = (text) => btoa(Array.from(new TextEncoder().encode(text), (byte) => (
  String.fromCharCode(byte))).join(''));
const fromBase64 = (base64) => new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => (
  char.charCodeAt(0))));

export const isStructuredContent = (json) => !json?.[':type'] && !!json?.data
  && typeof json.data === 'object' && !Array.isArray(json.data);

const escapeKey = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const unescapeKey = (key) => key.replaceAll('~1', '/').replaceAll('~0', '~');

function mergeSchemas(base, extra) {
  if (!base?.properties || !extra.properties) return { ...base, ...extra };
  const properties = Object.entries(extra.properties).reduce((acc, [key, prop]) => ({
    ...acc, [key]: Object.hasOwn(acc, key) ? mergeSchemas(acc[key], prop) : prop,
  }), base.properties);
  return { ...base, ...extra, properties };
}

function resolve(node, root, depth = 0) {
  if (!node?.$ref?.startsWith('#/') || depth > 32) return node;
  const { $ref, ...rest } = node;
  const target = $ref.slice(2).split('/').map(unescapeKey).reduce((obj, key) => obj?.[key], root);
  return target && mergeSchemas(resolve(target, root, depth + 1), rest);
}

const isText = (node) => [node?.type].flat().includes('string')
  && !node.enum && !('const' in node) && !node.pattern && !node.format;

function textValues({
  value, schema, root, pointer,
}) {
  const node = resolve(schema, root);
  if (typeof value === 'string') {
    if (!value.trim() || !isText(node)) return [];
    return [{ pointer, value, markup: node['x-semantic-type'] === 'rich-text' }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => textValues({
      value: item, schema: node?.items, root, pointer: `${pointer}/${index}`,
    }));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => textValues({
      value: item, schema: node?.properties?.[key], root, pointer: `${pointer}/${escapeKey(key)}`,
    }));
  }
  return [];
}

function setText(el, value) {
  value.split(/\r?\n/).forEach((line, index) => {
    if (index) el.append(el.ownerDocument.createElement('br'));
    el.append(line);
  });
}

function getText(el) {
  const clone = el.cloneNode(true);
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return clone.textContent;
}

/**
 * Converts structured content JSON to HTML for translation.
 * @param {Object} options
 * @param {Object} options.json - The document, `{ metadata, data }`.
 * @param {Object} options.schema - The document's JSON schema.
 * @returns {string} HTML string.
 */
export function structuredContentToHtml({ json, schema }) {
  if (!schema) throw new Error('Structured content needs its schema to be translated.');
  const dom = document.implementation.createHTMLDocument('');
  const source = dom.createElement('div');
  source.setAttribute('data-type', DOC_TYPE);
  source.setAttribute('translate', 'no');
  source.textContent = toBase64(JSON.stringify(json));
  dom.body.append(source);

  textValues({
    value: json.data, schema: schema.properties?.data, root: schema, pointer: '/data',
  }).forEach(({ pointer, value, markup }) => {
    const el = dom.createElement('div');
    el.setAttribute('data-type', VALUE_TYPE);
    el.setAttribute('key', pointer);
    if (markup) {
      el.setAttribute('markup', 'yes');
      el.innerHTML = value;
    } else {
      setText(el, value);
    }
    dom.body.append(el);
  });
  return dom.documentElement.outerHTML;
}

const keepEdges = (source, value) => `${source.match(/^\s*/)[0]}${value.trim()}${source.match(/\s*$/)[0]}`;

function setValue(json, pointer, value) {
  const keys = pointer.split('/').slice(1).map(unescapeKey);
  const last = keys.pop();
  const parent = keys.reduce((obj, key) => obj?.[key], json);
  if (typeof parent?.[last] === 'string') parent[last] = keepEdges(parent[last], value);
}

/**
 * Rebuilds structured content JSON from translated HTML.
 * @param {Document} dom - The translated HTML.
 * @returns {string|undefined} The JSON text, or undefined when the HTML is not structured content.
 */
export function structuredContentFromHtml(dom) {
  const source = dom.querySelector(`[data-type="${DOC_TYPE}"]`);
  if (!source) return undefined;
  const json = JSON.parse(fromBase64(source.textContent));
  dom.querySelectorAll(VALUE_SELECTOR).forEach((el) => {
    const value = el.getAttribute('markup') === 'yes' ? el.innerHTML : getText(el);
    setValue(json, el.getAttribute('key'), value);
  });
  return JSON.stringify(json);
}
