import { htmlDiff } from '../../../utils/htmldiff.js';

const ALLOWED_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup',
  'ul', 'ol', 'li', 'br', 'hr', 'img', 'blockquote', 'pre', 'code', 'span', 'div', 'ins', 'del',
]);
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'template', 'iframe', 'object', 'embed', 'noscript', 'svg', 'math', 'source',
  'textarea', 'select', 'button',
]);
const ALLOWED_ATTRS = new Set(['href', 'src', 'alt']);
const SAFE_CLASSES = new Set(['block', 'block-name', 'block-row', 'block-cell', 'diffins', 'diffdel']);
const SAFE_URL = /^(https?:|mailto:|tel:|(?![a-z][a-z\d+.-]*:))/i;
// Browsers ignore whitespace and control characters inside a URL scheme.
const isSafeUrl = (value) => SAFE_URL.test(value.replace(/[\s\p{Cc}]/gu, ''));

function copyAttributes({ from, to }) {
  [...from.attributes].forEach(({ name, value }) => {
    if (name === 'class') {
      const classes = value.split(/\s+/).filter((c) => SAFE_CLASSES.has(c));
      if (classes.length) to.setAttribute('class', classes.join(' '));
      return;
    }
    if (!ALLOWED_ATTRS.has(name)) return;
    if ((name === 'href' || name === 'src') && !isSafeUrl(value)) return;
    to.setAttribute(name, value);
  });
}

// Rebuilds a node in `doc` keeping only an allowlist of tags, attributes and classes.
function sanitizeNode({ node, doc }) {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent);
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = node.localName;
  if (DROP_WITH_CONTENT.has(tag)) return null;
  const children = [...node.childNodes].map((child) => sanitizeNode({ node: child, doc }))
    .filter(Boolean);
  if (!ALLOWED_TAGS.has(tag)) {
    const fragment = doc.createDocumentFragment();
    fragment.append(...children);
    return fragment;
  }
  const el = doc.createElement(tag);
  copyAttributes({ from: node, to: el });
  if (tag === 'a') {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  }
  el.append(...children);
  return el;
}

function blockLabel(block) {
  const [name, ...variants] = [...block.classList];
  return variants.length ? `${name} (${variants.join(', ')})` : name;
}

function createDiv({ doc, className }) {
  const div = doc.createElement('div');
  div.className = className;
  return div;
}

// DA blocks are div grids; render them table-like, the way authors see them.
// Real <table>s are avoided: the parser would hoist the diff's <ins>/<del> out of them.
function blockToTable(block, doc) {
  const table = createDiv({ doc, className: 'block' });
  const name = createDiv({ doc, className: 'block-name' });
  name.textContent = blockLabel(block);
  table.append(name);
  [...block.children].forEach((row) => {
    const tr = createDiv({ doc, className: 'block-row' });
    const cells = row.children.length ? [...row.children] : [row];
    cells.forEach((cell) => {
      const td = createDiv({ doc, className: 'block-cell' });
      td.append(...[...cell.childNodes].map((child) => child.cloneNode(true)));
      tr.append(td);
    });
    table.append(tr);
  });
  return table;
}

function convertSection(section, doc) {
  return [...section.childNodes].map((child) => {
    const isBlock = child.nodeType === Node.ELEMENT_NODE
      && child.localName === 'div' && child.classList.length;
    return isBlock ? blockToTable(child, doc) : child.cloneNode(true);
  });
}

// Turns stored DA page HTML into safe, author-facing markup for diffing.
export function toReviewHtml(source) {
  if (!source) return '';
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const root = doc.querySelector('main') ?? doc.body;
  const children = [...root.children];
  const isSectioned = children.length > 0
    && children.every((el) => el.localName === 'div' && !el.classList.length);
  const nodes = isSectioned
    ? children.flatMap((section, i) => [
      ...(i ? [doc.createElement('hr')] : []),
      ...convertSection(section, doc),
    ])
    : convertSection(root, doc);
  const container = doc.createElement('div');
  container.append(...nodes.map((node) => sanitizeNode({ node, doc })).filter(Boolean));
  return container.innerHTML;
}

export function isHtmlPath(path) {
  return /\.html?$/i.test(path ?? '');
}

function toReviewText(source) {
  if (!source) return '';
  const el = document.createElement('div');
  return source.split('\n').map((line) => {
    el.textContent = line;
    return `<p>${el.innerHTML || '&nbsp;'}</p>`;
  }).join('');
}

function toReviewMarkup({ path, source }) {
  return isHtmlPath(path) ? toReviewHtml(source) : toReviewText(source);
}

function toFragment(markup) {
  const parsed = new DOMParser().parseFromString(`<body>${markup}</body>`, 'text/html');
  const fragment = document.createDocumentFragment();
  fragment.append(...[...parsed.body.childNodes]
    .map((node) => sanitizeNode({ node, doc: document })).filter(Boolean));
  return fragment;
}

// Returns a sanitized DocumentFragment of the page as authors see it.
export function renderReview({ path, source }) {
  return toFragment(toReviewMarkup({ path, source }));
}

// Returns a sanitized DocumentFragment with <ins>/<del> marking the changes.
export function renderDiff({ path, before, after }) {
  const markup = htmlDiff(
    toReviewMarkup({ path, source: before }),
    toReviewMarkup({ path, source: after }),
  );
  return toFragment(markup);
}
