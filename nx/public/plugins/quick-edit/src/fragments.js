const PLAIN_SUFFIX = '.plain.html';

const pending = new Map();
let loading = [];
let observer = null;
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
  if (!path) return;
  if (!pending.has(path)) pending.set(path, []);
  pending.get(path).push(index);
}

const isFragmentLink = (a) => a.closest('.fragment') || a.getAttribute('href')?.includes('/fragments/');

const within = (root, selector) => [
  ...(root.matches?.(selector) ? [root] : []),
  ...root.querySelectorAll(selector),
];

const isLinkOnly = (a) => a.closest('[data-prose-index]')?.textContent.trim() === a.textContent.trim();

function getSource(el) {
  if (el.matches('.fragment')) {
    const href = el.querySelector('a')?.getAttribute('href') || el.textContent.trim();
    return { el, href, getIndex: () => el.getAttribute('data-block-index') };
  }
  const tracked = !el.closest('[data-block-index]') && isLinkOnly(el);
  const text = tracked ? el.closest('[data-prose-index]') : null;
  return { el, href: el.getAttribute('href'), getIndex: () => text?.getAttribute('data-prose-index') ?? null };
}

function setIndex(el, index) {
  if (index == null) el.removeAttribute('data-block-index');
  else el.setAttribute('data-block-index', index);
}

// The source an insertion replaces: removed with it, around it, or removed next to it.
function findSource({ target, removedNodes, previousSibling, nextSibling }, path) {
  const removed = [...removedNodes];
  const siblings = [previousSibling, nextSibling].filter(Boolean);
  const isGone = ({ el }) => !target.getRootNode().contains(el);
  const found = [
    ({ el }) => removed.some((node) => node.contains(el)),
    ({ el }) => el.contains(target),
    (source) => isGone(source) && siblings.some((node) => node.contains(source.el)),
  ].map((matches) => loading.filter(matches)).find(({ length }) => length) ?? [];
  if (found.length < 2) return found[0];
  const samePath = found.filter(({ href }) => fragmentPath(href) === path);
  return samePath.length === 1 ? samePath[0] : undefined;
}

function findOuterFragment({ target, removedNodes }, path) {
  const hasLink = (el) => within(el, 'a[href]')
    .some((a) => fragmentPath(a.getAttribute('href')) === path);
  return [...removedNodes].filter((node) => node.nodeType === Node.ELEMENT_NODE)
    .flatMap((node) => within(node, '[data-fragment]')).find(hasLink)
    ?? target.closest?.('[data-fragment]');
}

// Scoped reloads move a source into a detached tree before it loads.
function observeSources() {
  loading.forEach(({ el }) => {
    observer.observe(el.getRootNode(), { childList: true, subtree: true });
  });
}

// The same path can load in any order, so the index comes from where the content lands.
function indexInserted(records) {
  const loaded = new Set();
  records.forEach((record) => {
    const added = [...record.addedNodes].filter((node) => node.nodeType === Node.ELEMENT_NODE)
      .flatMap((node) => within(node, '[data-fragment]'));
    if (!added.length) return;
    added.forEach((el) => {
      const path = el.getAttribute('data-fragment');
      const source = findSource(record, path);
      const outer = source ? null : findOuterFragment(record, path);
      if (!source && !outer) {
        if (!record.target.closest?.('main')) setIndex(el, null);
        return;
      }
      setIndex(el, source ? source.getIndex() : outer.getAttribute('data-block-index'));
      if (source) loaded.add(source);
    });
  });
  loading = loading.filter((source) => !loaded.has(source));
  observeSources();
}

export function trackFragments(root) {
  pending.clear();
  const sources = within(root, '.fragment, a[href*="/fragments/"]')
    .filter((el) => el.matches('.fragment') || !el.closest('.fragment'))
    .map(getSource);
  const tracked = new Set(sources.filter(({ getIndex }) => getIndex() != null)
    .map(({ href }) => fragmentPath(href)));
  loading = sources.filter(({ href }) => tracked.has(fragmentPath(href)));
  // Untracked links last, so the fallback never gives their missing index to a tracked one.
  [...loading].sort((a, b) => (a.getIndex() == null) - (b.getIndex() == null))
    .forEach(({ href, getIndex }) => queue(href, getIndex()));
  observer?.disconnect();
  observer = new MutationObserver(indexInserted);
  observeSources();
}

export function tagFragmentHtml({ html, index, path }) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  [...tpl.content.children].flatMap((section) => [...section.children]).forEach((el) => {
    setIndex(el, index);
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
  const indices = pending.get(path);
  if (!indices?.length) return null;
  // Keep the last index: the page's own first load may still request the same fragment.
  return { index: indices.length > 1 ? indices.shift() : indices[0], path };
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
