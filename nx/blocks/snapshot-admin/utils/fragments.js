/* eslint-disable no-continue */
import { source } from '../../../../nx2/utils/api.js';
import { getSiteLimiter, withRetry } from '../../../../nx2/utils/rate-limit.js';
import { appendHtmlUnlessExtension } from './utils.js';

const FRAGMENT_SELECTOR = 'a[href*="/fragments/"], .fragment a';

function getFragmentUrls(htmlText) {
  const parser = new DOMParser();
  const dom = parser.parseFromString(htmlText, 'text/html');

  // Get fragment URLs from anchor elements
  const anchorUrls = [...dom.body.querySelectorAll(FRAGMENT_SELECTOR)]
    .map((a) => a.getAttribute('href'));

  // Get fragment URLs from image alt attributes
  const imgAltUrls = [...dom.body.querySelectorAll('img[alt]')]
    .map((img) => {
      const alt = img.getAttribute('alt');
      if (alt.includes('/fragments/')) {
        const [href] = alt.split('|');
        if (href?.includes('/fragments/')) return href.trim();
      }
      return null;
    })
    .filter(Boolean);

  return [...anchorUrls, ...imgAltUrls];
}

function toPathname(href) {
  try {
    const { pathname } = new URL(href, 'https://placeholder.com');
    return pathname.endsWith('.html') ? pathname.replace('.html', '') : pathname;
  } catch {
    return null;
  }
}

export async function findFragments(resources, org, site, { limit, onPause, signal } = {}) {
  const siteLimit = limit ?? await getSiteLimiter({ org, site });
  // A Helix 6 read goes straight to the API: preflight and call count as two requests.
  const read = (path) => {
    const task = () => source.get(`/${org}/${site}${appendHtmlUnlessExtension(path)}`);
    return siteLimit ? withRetry(task, { limit: siteLimit, cost: 2, onPause, signal }) : task();
  };
  const existingPaths = new Set(resources.map((res) => res.path));
  const visited = new Set();
  const discovered = [];
  const failed = [];

  const queue = [...resources];

  while (queue.length > 0) {
    const batch = queue.splice(0, 10);

    const results = await Promise.all(batch.map(async (res) => {
      const { path } = res;
      if (visited.has(path)) return {};
      visited.add(path);

      try {
        const resp = await read(path);
        if (resp.status === 404) return {};
        if (!resp.ok) return { unread: path };
        const text = await resp.text();
        return { hrefs: getFragmentUrls(text) };
      } catch (e) {
        return e?.name === 'AbortError' ? {} : { unread: path };
      }
    }));

    if (signal?.aborted) break;
    for (const { hrefs = [], unread } of results) {
      if (unread) failed.push(unread);
      for (const href of hrefs) {
        const pathname = toPathname(href);
        if (!pathname) continue;
        if (!pathname.includes('/fragments/')) continue;
        if (existingPaths.has(pathname)) continue;
        if (visited.has(pathname)) continue;

        existingPaths.add(pathname);
        discovered.push({ path: pathname, selected: true });
        queue.push({ path: pathname });
      }
    }
  }

  return { fragments: discovered, failed };
}
