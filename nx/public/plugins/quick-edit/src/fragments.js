const PLAIN_SUFFIX = '.plain.html';

const pending = new Map();
let fetchInstalled = false;

export function fragmentPath(href) {
  if (!href) return null;
  try {
    return new URL(href, window.location.href).pathname.replace(/(\.plain)?\.html$/, '');
  } catch {
    return null;
  }
}

function queue(href, index) {
  const path = fragmentPath(href);
  if (!path || index == null) return;
  if (!pending.has(path)) pending.set(path, []);
  pending.get(path).push(index);
}

const isFragmentLink = (a) => a.closest('.fragment') || a.getAttribute('href')?.includes('/fragments/');

// ponytail: same path twice is matched by fetch order, which follows decoration order.
const within = (root, selector) => [
  ...(root.matches?.(selector) ? [root] : []),
  ...root.querySelectorAll(selector),
];

const isLinkOnly = (a) => a.closest('[data-prose-index]').textContent.trim() === a.textContent.trim();

export function trackFragments(root) {
  pending.clear();
  within(root, '.fragment[data-block-index], [data-prose-index] a[href*="/fragments/"]').forEach((el) => {
    if (el.matches('.fragment')) {
      const href = el.querySelector('a')?.getAttribute('href') || el.textContent.trim();
      queue(href, el.getAttribute('data-block-index'));
    } else if (!el.closest('[data-block-index]') && isLinkOnly(el)) {
      queue(el.getAttribute('href'), el.closest('[data-prose-index]').getAttribute('data-prose-index'));
    }
  });
}

export function tagFragmentHtml({ html, index, path }) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  [...tpl.content.children].flatMap((section) => [...section.children]).forEach((el) => {
    el.setAttribute('data-block-index', index);
    el.setAttribute('data-fragment', path);
  });
  tpl.content.querySelectorAll('a[href]').forEach((a) => {
    if (isFragmentLink(a)) queue(a.getAttribute('href'), index);
  });
  return tpl.innerHTML;
}

function takeTracked(input) {
  const url = input instanceof Request ? input.url : String(input);
  const { pathname } = new URL(url, window.location.href);
  if (!pathname.endsWith(PLAIN_SUFFIX)) return null;
  const path = pathname.slice(0, -PLAIN_SUFFIX.length);
  const index = pending.get(path)?.shift();
  return index == null ? null : { index, path };
}

export function installFragmentFetch() {
  if (fetchInstalled) return;
  fetchInstalled = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const tracked = takeTracked(input);
    if (!tracked) return realFetch(input, init);
    const resp = await realFetch(input, { ...init, cache: 'no-store' });
    if (!resp.ok) return resp;
    const headers = new Headers(resp.headers);
    headers.delete('content-length');
    const body = tagFragmentHtml({ html: await resp.text(), ...tracked });
    return new Response(body, { status: resp.status, statusText: resp.statusText, headers });
  };
}

export function withFragmentTracking(reload) {
  installFragmentFetch();
  return (doc, replaced) => {
    const root = replaced?.el ?? doc?.querySelector?.('main');
    if (root) trackFragments(root);
    return reload(doc, replaced);
  };
}
