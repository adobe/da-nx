// Turns a GitHub Doc Url into its README and renders it as safe DOM.

const RAW_ORIGIN = 'https://raw.githubusercontent.com';
const API_ORIGIN = 'https://api.github.com';
const README = 'README.md';
const ERROR = 'Could not load README.';

// `new URL()` that returns undefined instead of throwing.
export function toUrl(value, base) {
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

// Path of the README inside the repo, starting with the ref (e.g. `main/tools/msm/README.md`).
function getReadmePath([kind, ...rest]) {
  if (kind === undefined) return `HEAD/${README}`;
  if (kind === 'tree' && rest.length) return `${rest.join('/')}/${README}`;
  if (kind === 'blob' && rest.length > 1 && /\.md$/i.test(rest.at(-1))) return rest.join('/');
  return undefined;
}

// Latest commit touching the extension:
// its folder for `tree`, the file for `blob`, the whole repo otherwise.
function getCommitsHref({
  owner, repo, kind, path,
}) {
  const params = new URLSearchParams({ per_page: '1' });
  if (kind) {
    const [ref, ...rest] = path.split('/');
    if (kind === 'tree') rest.pop();
    params.set('sha', ref);
    if (rest.length) params.set('path', rest.join('/'));
  }
  return `${API_ORIGIN}/repos/${owner}/${repo}/commits?${params}`;
}

export function getReadmeSource(docHref) {
  const url = toUrl(docHref);
  if (url?.protocol !== 'https:' || url.hostname !== 'github.com') return undefined;

  const [owner, repo, ...segments] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo) return undefined;

  const path = getReadmePath(segments);
  if (!path) return undefined;

  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const [ref] = path.split('/');
  return {
    rawHref: `${RAW_ORIGIN}/${owner}/${repo}/${path}`,
    rawBase: `${RAW_ORIGIN}/${owner}/${repo}/${dir}`,
    rawRoot: `${RAW_ORIGIN}/${owner}/${repo}/${ref}/`,
    owner,
    commitsHref: getCommitsHref({ owner, repo, kind: segments[0], path }),
  };
}

export async function fetchReadme({ rawHref }) {
  try {
    const resp = await fetch(rawHref);
    if (!resp.ok) return { error: ERROR, status: resp.status };
    return { text: await resp.text() };
  } catch {
    return { error: ERROR };
  }
}

const COMMIT_ERROR = 'Could not load last commit.';

// Unauthenticated GitHub API (60 requests/hour/IP); callers fall back when it fails.
export async function fetchLastCommitDate({ commitsHref }) {
  try {
    const resp = await fetch(commitsHref);
    if (!resp.ok) return { error: COMMIT_ERROR, status: resp.status };
    const [latest] = await resp.json();
    const date = latest?.commit?.committer?.date;
    return date ? { date } : { error: COMMIT_ERROR };
  } catch {
    return { error: COMMIT_ERROR };
  }
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// Shown in the viewer's timezone, like GitHub.
// `YYYY-MM-DD` would parse as UTC, so read it as local too.
export function formatDate(value) {
  const local = DATE_ONLY.test(value ?? '') ? `${value}T00:00` : value;
  const time = Date.parse(local ?? '');
  return Number.isNaN(time) ? undefined : DATE_FORMAT.format(time);
}

// README content is third-party. Like Home Assistant's marketplace, raw HTML in a README is
// allowed but goes through an allowlist: these elements keep the listed attributes, dangerous
// ones are removed with their content, unknown ones are unwrapped so their text survives.
const ALLOWED = Object.fromEntries([
  [['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'table'], ['align']],
  [['th', 'td'], ['align', 'colspan', 'rowspan']],
  [['ol'], ['start']],
  [['details'], ['open']],
  [['img'], ['src', 'alt', 'title', 'width', 'height', 'align']],
  [['input'], ['type', 'checked', 'disabled']],
  [[
    'br', 'hr', 'blockquote', 'ul', 'li', 'dl', 'dt', 'dd', 'strong', 'em', 'b', 'i', 'u', 's',
    'del', 'ins', 'mark', 'small', 'code', 'pre', 'kbd', 'samp', 'sub', 'sup', 'span', 'section',
    'summary', 'picture', 'caption', 'thead', 'tbody', 'tfoot', 'tr',
  ], []],
].flatMap(([tags, attributes]) => tags.map((tag) => [tag, attributes])));
const DROPPED = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'template', 'noscript', 'slot',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal',
  'form', 'button', 'textarea', 'select', 'option', 'dialog',
  'svg', 'math', 'canvas', 'audio', 'video', 'source', 'track',
]);
const VALID = {
  align: (value) => ['left', 'center', 'right', 'justify'].includes(value.toLowerCase()),
  width: (value) => /^\d+%?$/.test(value),
  height: (value) => /^\d+%?$/.test(value),
  colspan: (value) => /^\d+$/.test(value),
  rowspan: (value) => /^\d+$/.test(value),
  start: (value) => /^\d+$/.test(value),
};

// Images may only load from GitHub, so a README can't pull in tracking pixels.
const isGitHubImage = (url) => url?.protocol === 'https:'
  && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'));

// A file page on GitHub is not an image; its raw file is (from Home Assistant's `rawGitHubFile`).
const GITHUB_FILE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/;
const toRawFile = (value) => value.replace(GITHUB_FILE, `${RAW_ORIGIN}/$1/$2/$3`);

// Like on GitHub: relative to the README's folder, or to the repository root with a leading `/`.
function resolveImage({ src, rawBase, rawRoot }) {
  const value = toRawFile((src ?? '').trim());
  const fromRoot = value.startsWith('/') && !value.startsWith('//');
  const url = fromRoot ? toUrl(value.replace(/^\/+/, ''), rawRoot) : toUrl(value, rawBase);
  return isGitHubImage(url) ? url.href : undefined;
}

function sanitizeElement({ element, rawBase, rawRoot }) {
  const allowed = ALLOWED[element.localName];
  [...element.attributes].forEach(({ name, value }) => {
    const keep = allowed.includes(name) && (VALID[name]?.(value) ?? true);
    if (!keep) element.removeAttribute(name);
  });
  if (element.localName === 'img') {
    const src = resolveImage({ src: element.getAttribute('src'), rawBase, rawRoot });
    if (!src) return false;
    element.setAttribute('src', src);
  }
  if (element.localName === 'input') {
    if (element.getAttribute('type') !== 'checkbox') return false;
    element.setAttribute('disabled', '');
  }
  return true;
}

// Works on an inert document from DOMParser, so nothing runs or loads while it is cleaned.
export function sanitizeReadme({ root, rawBase, rawRoot = rawBase }) {
  [...root.childNodes].forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) return;
    if (node.nodeType !== Node.ELEMENT_NODE || DROPPED.has(node.localName)) {
      node.remove();
      return;
    }
    sanitizeReadme({ root: node, rawBase, rawRoot });
    // Links are unwrapped: their text stays, nothing in the README navigates anywhere.
    // `is` is unwrapped too: the parser already bound the element to that custom element name,
    // so removing the attribute would not stop the page's element code from running on it.
    if (node.localName === 'a' || !ALLOWED[node.localName] || node.hasAttribute('is')) {
      node.replaceWith(...node.childNodes);
      return;
    }
    if (!sanitizeElement({ element: node, rawBase, rawRoot })) node.remove();
  });
  return root;
}

// Shares one import; call it early so the renderer downloads while the data is fetched.
export const preloadReadmeRenderer = (() => {
  let request;
  return () => {
    request ??= import('../../deps/mdast/dist/index.js');
    return request;
  };
})();

// The page header already shows the title, so a README's leading `# Title` would repeat it.
// An h1 with text before it, or one holding a logo, is content of its own and stays.
function dropLeadingTitle(root) {
  const first = [...root.childNodes].find((node) => node.nodeType === Node.ELEMENT_NODE
    || node.textContent.trim());
  if (first?.localName === 'h1' && !first.querySelector('img')) first.remove();
  return root;
}

// Markdown, including its raw HTML, becomes one HTML string that the browser parses into an
// inert document (so HTML split around markdown, like <details>, nests correctly), is
// sanitized there and only then moves into the page.
export async function renderReadme({ text, rawBase, rawRoot }) {
  const {
    unified, remarkParse, remarkGfmNoLink, mdast2hast, toHtml,
  } = await preloadReadmeRenderer();
  const mdast = unified().use(remarkParse).use(remarkGfmNoLink).parse(text);
  const hast = mdast2hast(mdast, { allowDangerousHtml: true });
  const html = toHtml(hast, { allowDangerousHtml: true });
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  dropLeadingTitle(sanitizeReadme({ root: body, rawBase, rawRoot }));
  const fragment = document.createDocumentFragment();
  fragment.append(...body.childNodes);
  return fragment;
}
