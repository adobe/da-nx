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

// README content is third-party. DOMPurify removes everything that can run code; on top of
// that only the elements and attributes READMEs need for layout are kept (no style, class or
// id), links are unwrapped (text kept), and images may only load from GitHub.
const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'br', 'hr', 'blockquote',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'mark',
    'small', 'code', 'pre', 'kbd', 'samp', 'sub', 'sup', 'span', 'section', 'details', 'summary',
    'picture', 'img', 'input', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  ],
  ALLOWED_ATTR: [
    'align', 'width', 'height', 'colspan', 'rowspan', 'start', 'open',
    'src', 'alt', 'title', 'type', 'checked', 'disabled',
  ],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  // Removed tags keep their content (that unwraps links); these lose it too.
  ADD_FORBID_CONTENTS: ['form', 'button', 'select', 'textarea', 'object', 'canvas'],
  RETURN_DOM_FRAGMENT: true,
};

// Images may only load from GitHub, so a README can't pull in tracking pixels.
const isGitHubImage = (url) => url?.protocol === 'https:'
  && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'));

// A file page on GitHub is not an image; its raw file is (from Home Assistant's `rawGitHubFile`).
const GITHUB_FILE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/;
const toRawFile = (value) => value.replace(GITHUB_FILE, `${RAW_ORIGIN}/$1/$2/$3`);

// Like on GitHub: relative to the README's folder, or to the repository root with a leading `/`.
function resolveImage({ src, rawBase, rawRoot }) {
  // DOMPurify already removed an unsafe src (javascript: and the like); no src, no image.
  const value = toRawFile((src ?? '').trim());
  if (!value) return undefined;
  const fromRoot = value.startsWith('/') && !value.startsWith('//');
  const url = fromRoot ? toUrl(value.replace(/^\/+/, ''), rawRoot) : toUrl(value, rawBase);
  return isGitHubImage(url) ? url.href : undefined;
}

// One DOMPurify instance of our own, so its hook can't affect anyone else using DOMPurify.
const loadPurifier = (() => {
  let request;
  return () => {
    request ??= import('../../deps/dompurify/dist/index.js').then(({ default: createPurify }) => {
      const purify = createPurify(window);
      let context;
      // Runs inside DOMPurify's inert document, before anything loads.
      purify.addHook('afterSanitizeAttributes', (node) => {
        if (node.localName === 'img') {
          const src = resolveImage({ src: node.getAttribute('src'), ...context });
          if (src) node.setAttribute('src', src);
          else node.removeAttribute('src');
        }
        if (node.localName === 'input') node.setAttribute('disabled', '');
      });
      return ({ html, rawBase, rawRoot }) => {
        context = { rawBase, rawRoot: rawRoot ?? rawBase };
        const fragment = purify.sanitize(html, PURIFY_CONFIG);
        // Images left without a GitHub source and inputs other than task list checkboxes go.
        fragment.querySelectorAll('img:not([src]), input:not([type="checkbox" i])')
          .forEach((node) => node.remove());
        return fragment;
      };
    });
    return request;
  };
})();

export async function sanitizeReadme({ html, rawBase, rawRoot }) {
  const sanitize = await loadPurifier();
  return sanitize({ html, rawBase, rawRoot });
}

// Shares one import; call it early so the renderer downloads while the data is fetched.
export const preloadReadmeRenderer = (() => {
  let request;
  return () => {
    request ??= import('../../deps/mdast/dist/index.js');
    loadPurifier();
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

// Markdown, including its raw HTML, becomes one HTML string that DOMPurify parses in an inert
// document (so HTML split around markdown, like <details>, nests correctly) and sanitizes.
export async function renderReadme({ text, rawBase, rawRoot }) {
  const {
    unified, remarkParse, remarkGfmNoLink, mdast2hast, toHtml,
  } = await preloadReadmeRenderer();
  const mdast = unified().use(remarkParse).use(remarkGfmNoLink).parse(text);
  const hast = mdast2hast(mdast, { allowDangerousHtml: true });
  const html = toHtml(hast, { allowDangerousHtml: true });
  return dropLeadingTitle(await sanitizeReadme({ html, rawBase, rawRoot }));
}
