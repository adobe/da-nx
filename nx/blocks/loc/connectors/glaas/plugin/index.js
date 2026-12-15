import { DA_ORIGIN } from '../../../../../public/utils/constants.js';
import { getLivePreviewDomain } from '../../../../../utils/utils.js';
import { previewLogin } from '../../../../../../nx2/utils/site-origin.js';
import { checkSite, getSource, saveSource } from '../../../utils/source.js';
import {
  isEligibleMultimodalImageUrl, parseSelections, writeSelections, mergeSelections, toHref,
  parseAemPageHost, aemPageToPreviewDaLiveUrl,
} from '../imageSelections.js';
import { collectMultimodalVideoUrls } from '../videoAssets.js';
import { parseVideoSelections, writeVideoSelections } from '../videoSelections.js';

const pagePath = ({ org, site, path }) => `/${org}/${site}${path}.html`;

function buildSourceUrl(page) {
  return `${DA_ORIGIN}/source${pagePath(page)}`;
}

// Helix 6 sites read and save through the source bus; legacy DA sites keep admin.da.live.
export async function fetchPageHtml({
  org, site, path, token, fetch: sdkFetch,
}) {
  const opts = { headers: { Authorization: `Bearer ${token}` } };
  const resp = await (await checkSite(org, site, { fetch: sdkFetch })
    ? getSource(pagePath({ org, site, path }), { fetch: sdkFetch })
    : fetch(buildSourceUrl({ org, site, path }), opts));
  if (!resp.ok) return null;
  return resp.text();
}

// DA-internal storage requires the same Bearer token the plugin already uses for the page
// itself - an <img> tag can't send one, so these need fetchAuthenticatedThumbnail below
// instead of being usable as a thumbnail src directly.
const DA_INTERNAL_HOSTS = new Set(['content.da.live', 'admin.da.live']);
function needsAuthenticatedFetch(href) {
  try {
    return DA_INTERNAL_HOSTS.has(new URL(href).hostname);
  } catch {
    return false;
  }
}

// Display-only: fetches the image bytes with the page's own token and hands back an
// object URL an <img> can render. Falls back to the raw href (will 401 as an <img> src,
// same as before this existed) if the fetch fails - never blocks the row from appearing.
async function fetchAuthenticatedThumbnail(href, token) {
  try {
    const resp = await fetch(href, { headers: { Authorization: `Bearer ${token}` } });
    if (!resp.ok) return null;
    return URL.createObjectURL(await resp.blob());
  } catch {
    return null;
  }
}

async function savePageHtml({
  org, site, path, token, fetch: sdkFetch, html,
}) {
  if (await checkSite(org, site, { fetch: sdkFetch })) {
    const resp = await saveSource(pagePath({ org, site, path }), html, { fetch: sdkFetch });
    return { ok: resp.ok, status: resp.status };
  }
  const blob = new Blob([html], { type: 'text/html' });
  const body = new FormData();
  body.append('data', blob);
  const opts = { method: 'POST', body, headers: { Authorization: `Bearer ${token}` } };
  const resp = await fetch(buildSourceUrl({ org, site, path }), opts);
  return { ok: resp.ok, status: resp.status };
}

// The media bus names every image media_<hash>, which authors can't rename. GLaaS accepts
// underscores, so these names pass.
const MEDIA_BUS_NAME = /^media_[0-9a-f]+\.[A-Za-z0-9]+$/i;

function followsImageNamingGuidelines(href) {
  try {
    const filename = decodeURIComponent(new URL(href).pathname.split('/').pop());
    return MEDIA_BUS_NAME.test(filename) || /^[A-Za-z0-9-]+\.[A-Za-z0-9]+$/.test(filename);
  } catch {
    return false;
  }
}

/** One row per <img> found on the page, deduped by normalized src. */
export function buildImageRows(htmlOrDoc, { org, site } = {}) {
  const doc = typeof htmlOrDoc === 'string'
    ? new DOMParser().parseFromString(htmlOrDoc, 'text/html')
    : htmlOrDoc;
  const selections = parseSelections(doc);
  const seen = new Set();
  const rows = [];
  [...doc.querySelectorAll('img[src]')].forEach((img) => {
    const src = img.getAttribute('src');
    const href = toHref(src, { org, site }) ?? src;
    if (seen.has(href)) return;
    seen.add(href);
    // Display-only: an aem.page thumbnail src needs the preview.da.live cookie to render
    // as an <img>. The row's own `src` (used for marking/writing) is never touched.
    const previewHost = parseAemPageHost(href);
    const supported = isEligibleMultimodalImageUrl(href);
    const validName = followsImageNamingGuidelines(href);
    rows.push({
      src: href,
      thumbnail: previewHost ? aemPageToPreviewDaLiveUrl(href, previewHost) : href,
      previewHost,
      needsAuthenticatedFetch: needsAuthenticatedFetch(href),
      alt: img.getAttribute('alt') || '',
      eligible: supported && validName,
      ineligibleReason: supported && !validName
        ? 'Image name does not adhere to GLaaS guidelines. Use only letters (A-Z, a-z), numbers (0-9), and hyphens (-); no spaces, underscores, or special characters.'
        : 'Not eligible for image translation (unsupported host, format, or URL).',
      checked: selections.has(href),
    });
  });
  return rows;
}

export function buildVideoRows(doc) {
  const selections = parseVideoSelections(doc);
  const urls = new Set(collectMultimodalVideoUrls(doc).map(toHref).filter(Boolean));
  return [...urls].map((src) => ({ src, checked: selections.has(src) }));
}

// Resolves thumbnails for DA-internal rows in place (see fetchAuthenticatedThumbnail).
// Caller is responsible for triggering a re-render afterward.
export async function resolveAuthenticatedThumbnails(rows, token) {
  await Promise.all(rows.filter((row) => row.needsAuthenticatedFetch).map(async (row) => {
    row.thumbnail = (await fetchAuthenticatedThumbnail(row.src, token)) ?? row.src;
  }));
}

// Plugin-only auth: this iframe never bootstraps the full IMS SDK (unlike the main
// da.live app), so it can't reuse nx/utils/utils.js's livePreviewLogin as-is - that
// one resolves its own token via loadIms(). Reuse the plugin's own DA_SDK token instead.
const thumbnailLogins = new Map();
function gimmeCookie({ org, repo, ref }, token) {
  const key = `${org}/${repo}/${ref}`;
  if (!thumbnailLogins.has(key)) {
    const login = previewLogin({
      org, site: repo, ref, domain: getLivePreviewDomain(), token,
    });
    thumbnailLogins.set(key, login.then((resp) => resp.ok).catch(() => false));
  }
  return thumbnailLogins.get(key);
}

// Logs into preview.da.live for every distinct aem.page host among rows, so their
// thumbnails (rewritten to preview.da.live) don't 401 once rendered.
export function ensureThumbnailLogins(rows, token) {
  const hosts = new Map();
  rows.forEach((row) => {
    if (row.previewHost) hosts.set(`${row.previewHost.org}/${row.previewHost.repo}/${row.previewHost.ref}`, row.previewHost);
  });
  return Promise.all([...hosts.values()].map((host) => gimmeCookie(host, token)));
}

function toSelectionRows(rows) {
  return rows.map((row) => ({ src: row.src, translate: row.checked ? 'true' : 'false' }));
}

function mergeVideoSelections({ doc, initialRows, currentRows }) {
  const latest = buildVideoRows(doc);
  const currentBySrc = new Map(currentRows.map((row) => [row.src, row]));
  const current = latest.map((row) => currentBySrc.get(row.src) ?? row);
  return mergeSelections(
    toSelectionRows(latest),
    toSelectionRows(initialRows),
    toSelectionRows(current),
  );
}

// Re-fetches before writing so a concurrent change elsewhere survives (see mergeSelections).
export async function saveSelections({
  org, site, path, token, fetch: sdkFetch,
  initialRows, currentRows, initialVideoRows, currentVideoRows,
}) {
  const latestHtml = await fetchPageHtml({
    org, site, path, token, fetch: sdkFetch,
  });
  if (latestHtml === null) return { error: 'Could not fetch the latest page content.' };

  const latestDoc = new DOMParser().parseFromString(latestHtml, 'text/html');
  const latestSelections = parseSelections(latestDoc);
  const initial = toSelectionRows(initialRows);
  const current = toSelectionRows(currentRows);
  const latest = current.map((row) => ({
    src: row.src,
    translate: latestSelections.has(row.src) ? 'true' : 'false',
  }));

  const merged = mergeSelections(latest, initial, current);
  const imageHtml = writeSelections(latestDoc, merged);
  const updatedHtml = currentVideoRows
    ? writeVideoSelections(latestDoc, mergeVideoSelections({
      doc: latestDoc,
      initialRows: initialVideoRows,
      currentRows: currentVideoRows,
    }))
    : imageHtml;
  return savePageHtml({
    org, site, path, token, fetch: sdkFetch, html: updatedHtml,
  });
}
