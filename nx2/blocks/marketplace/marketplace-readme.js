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
  return {
    rawHref: `${RAW_ORIGIN}/${owner}/${repo}/${path}`,
    rawBase: `${RAW_ORIGIN}/${owner}/${repo}/${dir}`,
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

// README content is third-party: only these elements (what the markdown renderer emits) and
// attributes survive. Anything else is removed with its content; raw HTML never gets this far.
const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote',
  'ul', 'ol', 'li', 'input', 'strong', 'em', 'del', 'code', 'pre', 'sup', 'section',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img',
]);
const ALLOWED_PROPS = {
  '*': ['className'],
  img: ['src', 'alt', 'title'],
  ol: ['start'],
  th: ['align'],
  td: ['align'],
  input: ['type', 'checked', 'disabled'],
};

// Images may only load from GitHub, so a README can't pull in tracking pixels.
const isGitHubImage = (url) => url?.protocol === 'https:'
  && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'));

const pickProps = ({ tagName, properties = {} }) => {
  const allowed = [...ALLOWED_PROPS['*'], ...(ALLOWED_PROPS[tagName] ?? [])];
  return Object.fromEntries(Object.entries(properties).filter(([key]) => allowed.includes(key)));
};

function sanitizeNode({ node, rawBase }) {
  if (node.type === 'text') return [node];
  if (node.type !== 'element') return [];
  const children = () => (node.children ?? [])
    .flatMap((child) => sanitizeNode({ node: child, rawBase }));
  // Links are unwrapped: their text stays, nothing in the README navigates anywhere.
  if (node.tagName === 'a') return children();
  if (!ALLOWED_TAGS.has(node.tagName)) return [];

  const properties = pickProps(node);
  if (node.tagName === 'img') {
    const url = toUrl(properties.src ?? '', rawBase);
    if (!isGitHubImage(url)) return [];
    properties.src = url.href;
  }
  if (node.tagName === 'input') {
    if (properties.type !== 'checkbox') return [];
    properties.disabled = true;
  }
  return [{ ...node, properties, children: children() }];
}

export function sanitizeReadme({ hast, rawBase }) {
  hast.children = (hast.children ?? []).flatMap((node) => sanitizeNode({ node, rawBase }));
  return hast;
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
function dropLeadingTitle(hast) {
  const index = hast.children.findIndex((child) => child.type === 'element');
  if (hast.children[index]?.tagName === 'h1') hast.children.splice(index, 1);
  return hast;
}

export async function renderReadme({ text, rawBase }) {
  const {
    unified, remarkParse, remarkGfmNoLink, mdast2hast, hastToDom,
  } = await preloadReadmeRenderer();
  const mdast = unified().use(remarkParse).use(remarkGfmNoLink).parse(text);
  const hast = sanitizeReadme({ hast: dropLeadingTitle(mdast2hast(mdast)), rawBase });
  return hastToDom(hast, { fragment: true });
}
