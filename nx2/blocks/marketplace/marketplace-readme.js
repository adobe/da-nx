// Turns a GitHub Doc Url into its README and renders it as safe DOM.
import { sanitizeLinks } from '../chat/utils/links.js';

const RAW_ORIGIN = 'https://raw.githubusercontent.com';
const HTML_ORIGIN = 'https://github.com';
const README = 'README.md';
const ERROR = 'Could not load README.';

function toUrl(value, base) {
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

export function getReadmeSource(docHref) {
  const url = toUrl(docHref);
  if (url?.protocol !== 'https:' || url.hostname !== 'github.com') return undefined;

  const [owner, repo, ...segments] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo) return undefined;

  const path = getReadmePath(segments);
  if (!path) return undefined;

  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const [ref, ...dirPath] = dir.split('/');
  return {
    rawHref: `${RAW_ORIGIN}/${owner}/${repo}/${path}`,
    rawBase: `${RAW_ORIGIN}/${owner}/${repo}/${dir}`,
    htmlBase: `${HTML_ORIGIN}/${owner}/${repo}/blob/${ref}/${dirPath.join('/')}`,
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

const resolve = ({ value, base }) => toUrl(value ?? '', base)?.href;

// Relative images load from raw.githubusercontent, relative links open on github.com.
// Images that are not https are dropped. Anchors are made safe later by sanitizeLinks.
export function resolveReadmeUrls({ hast, rawBase, htmlBase }) {
  if (!hast.children) return hast;
  hast.children = hast.children.filter((child) => {
    if (child.type !== 'element') return true;
    if (child.tagName === 'img') {
      const src = resolve({ value: child.properties?.src, base: rawBase });
      if (!src?.startsWith('https:')) return false;
      child.properties = { ...child.properties, src };
    } else if (child.tagName === 'a' && child.properties?.href) {
      child.properties = {
        ...child.properties,
        href: resolve({ value: child.properties.href, base: htmlBase }),
      };
    }
    resolveReadmeUrls({ hast: child, rawBase, htmlBase });
    return true;
  });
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

export async function renderReadme({ text, rawBase, htmlBase }) {
  const {
    unified, remarkParse, remarkGfmNoLink, mdast2hast, hastToDom,
  } = await preloadReadmeRenderer();
  const mdast = unified().use(remarkParse).use(remarkGfmNoLink).parse(text);
  const hast = resolveReadmeUrls({ hast: dropLeadingTitle(mdast2hast(mdast)), rawBase, htmlBase });
  return hastToDom(sanitizeLinks(hast), { fragment: true });
}
