import { getFirstSheet } from '../../utils/utils.js';
import { getReadmeSource, toUrl } from './marketplace-readme.js';

export const MARKETPLACE_PATH = '/marketplace.json';

const SAFE_PROTOCOLS = ['http:', 'https:'];

function toSafeHref({ value, origin }) {
  const trimmed = (value ?? '').trim();
  const url = trimmed ? toUrl(trimmed, origin) : undefined;
  return SAFE_PROTOCOLS.includes(url?.protocol) ? url.href : undefined;
}

export function normalizeItem({ row, origin }) {
  const title = (row.Title ?? '').trim();
  const docHref = toSafeHref({ value: row['Doc Url'], origin });
  const tryHref = toSafeHref({ value: row['Try Url'], origin });
  if (!title || (!docHref && !tryHref)) return null;

  const description = (row.Description ?? '').trim();
  const category = (row.Category ?? '').trim();
  const iconHref = toSafeHref({ value: row.Logo, origin });
  const imageHref = toSafeHref({ value: row.Image, origin });
  const status = (row.Status ?? '').trim();
  const date = (row.Date ?? '').trim();
  const type = (row.Type ?? '').trim();

  return {
    title, description, docHref, tryHref, category, iconHref, imageHref, status, date, type,
  };
}

const ALL_FILTER = { value: 'all', label: 'All Types' };

export function getCategoryFilters(items = []) {
  const categories = items.reduce((acc, { category }) => {
    const value = category?.toLowerCase();
    if (value && value !== ALL_FILTER.value && !acc.has(value)) acc.set(value, category);
    return acc;
  }, new Map());
  return [ALL_FILTER, ...[...categories].map(([value, label]) => ({ value, label }))];
}

export function filterByCategory({ items, filter = ALL_FILTER.value }) {
  if (filter === ALL_FILTER.value) return items;
  return items.filter(({ category }) => category?.toLowerCase() === filter);
}

export function searchItems({ items, query }) {
  const needle = (query ?? '').trim().toLowerCase();
  if (!needle) return items;
  return items.filter(({ title = '', description = '' }) => (
    title.toLowerCase().includes(needle) || description.toLowerCase().includes(needle)));
}

export function getVisibleItems({ items, filter, query }) {
  return searchItems({ items: filterByCategory({ items, filter }), query });
}

// GitHub READMEs render on a details page below the list page, keeping the site hash:
// `/marketplace#/org/site` -> `/marketplace/details?ext=<docHref>#/org/site`.
export function getDetailsHref({ docHref, listPath = '', fullpath }) {
  if (!getReadmeSource(docHref)) return undefined;
  // `:` and `/` are valid in a query value; leaving them keeps the url readable.
  const ext = encodeURIComponent(docHref).replaceAll('%3A', ':').replaceAll('%2F', '/');
  const hash = fullpath ? `#${fullpath}` : '';
  return `${listPath.replace(/\/$/, '')}/details?ext=${ext}${hash}`;
}

// Where an extension gets installed in the site config. `Try Url` doubles as install url for now.
export function getInstallTarget({ type, tryHref }) {
  if (!tryHref) return undefined;
  return { sheet: type?.trim().toLowerCase() === 'plugin' ? 'library' : 'apps', path: tryHref };
}

function getDetailsAction({ docHref, listPath, fullpath }) {
  if (!docHref) return undefined;
  const detailsHref = getDetailsHref({ docHref, listPath, fullpath });
  return {
    id: 'details', label: 'View details', href: detailsHref ?? docHref, external: !detailsHref,
  };
}

// List rows: View details last (rightmost). Grid cards: View details first.
export function getActions({
  docHref, tryHref, view = 'list', listPath, fullpath,
}) {
  const details = getDetailsAction({ docHref, listPath, fullpath });
  const tryOut = tryHref && {
    id: 'try', label: 'Try out', href: tryHref, external: true,
  };
  const ordered = view === 'grid' ? [details, tryOut] : [tryOut, details];
  return ordered.filter(Boolean);
}

async function loadMarketplace({ origin }) {
  try {
    const resp = await fetch(new URL(MARKETPLACE_PATH, origin));
    if (!resp.ok) return { error: 'Could not load marketplace.', status: resp.status };

    const json = await resp.json();
    const sheet = getFirstSheet(json);
    const data = Array.isArray(sheet) ? sheet : [];
    const items = data.map((row) => normalizeItem({ row, origin })).filter(Boolean);

    return { items };
  } catch {
    return { error: 'Could not load marketplace.' };
  }
}

// Shares one request per origin; failed results are evicted so a later call retries.
const marketplaceCache = (() => {
  const requests = new Map();
  return {
    fetch({ origin }) {
      if (!requests.has(origin)) {
        const request = loadMarketplace({ origin }).then((result) => {
          if (result.error) requests.delete(origin);
          return result;
        });
        requests.set(origin, request);
      }
      return requests.get(origin);
    },
    reset: () => requests.clear(),
  };
})();

export const fetchMarketplace = marketplaceCache.fetch;

// Test-only: clears the shared per-origin request cache.
export const resetMarketplaceCache = marketplaceCache.reset;
