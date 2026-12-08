import {
  etcFetch, resolveMediaUrl, isDeliveryStandaloneUrl, convertToAemPage,
} from './urls.js';
import { MEDIA_UNDERSCORE_PREFIX } from './constants.js';
import { getMediaType, getSubtype } from './media.js';
import { decodeDisplayName, getFileName } from './files.js';
import { getMessage } from './messages.js';
import { isMediaLibraryPluginMode, withTimeout } from './utils.js';

function escapeCsvCell(value) {
  if (value == null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportFilename(org, repo, filterName) {
  const slug = (s) => (s || 'unknown').replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-');
  const filterSlug = (filterName || 'all').replace(/([A-Z])/g, '-$1').toLowerCase().replace(/^-/, '');
  const date = new Date().toISOString().slice(0, 10);
  return `${slug(org)}-${slug(repo)}-media-${filterSlug || 'all'}-${date}.csv`;
}

// Exports media to CSV string; optionally filtered.
export function exportToCsv(mediaData, options = {}) {
  if (!mediaData || mediaData.length === 0) return;

  const { org, repo, filterName } = options;
  const filename = (org && repo)
    ? exportFilename(org, repo, filterName)
    : `media-export-${Date.now()}.csv`;

  const headers = ['Name', 'URL', 'Type', 'References', 'Status', 'Usage Count'];
  const rows = mediaData.map((item) => [
    escapeCsvCell(item.displayName || item.name || ''),
    escapeCsvCell(item.url || ''),
    escapeCsvCell(getSubtype(item)),
    escapeCsvCell(item.doc || ''),
    escapeCsvCell(item.status || ''),
    escapeCsvCell(item.usageCount ?? ''),
  ]);
  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

const DA_SDK_LOAD_MS = 3000;
const SOURCE_CHECK_TIMEOUT_MS = 5000;

async function getDaSdkActions() {
  const { default: DA_SDK } = await import('../../../utils/sdk.js');
  return withTimeout(
    DA_SDK.then((sdk) => {
      const { actions } = sdk || {};
      if (!actions?.sendHTML) {
        throw new Error('da-sdk-actions-unavailable');
      }
      return actions;
    }),
    DA_SDK_LOAD_MS,
    'da-sdk-timeout',
  );
}

function buildMediaLinkInsertHtml(media) {
  const mediaUrl = media.url;
  const rawLabel = decodeDisplayName(media?.displayName || media?.name || '') || getFileName(mediaUrl);
  const label = (rawLabel && String(rawLabel).trim()) ? rawLabel : mediaUrl;
  const escapedHref = escapeHtml(mediaUrl);
  const escapedLabel = escapeHtml(label);
  return {
    html: `<p><a href="${escapedHref}">${escapedLabel}</a></p>`,
    plain: mediaUrl,
  };
}

async function copyNonImageLinkRichClipboard(media) {
  const { html, plain } = buildMediaLinkInsertHtml(media);
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([plain], { type: 'text/plain' }),
    }),
  ]);
}

async function resolveImageAuthoringUrl({ media, org, repo }) {
  const mediaUrl = media.url;
  if (getMediaType(media) !== 'image'
    || !isDeliveryStandaloneUrl(convertToAemPage(mediaUrl), org, repo)) return mediaUrl;

  const url = new URL(mediaUrl, `https://main--${repo}--${org}.aem.page`);
  if (getFileName(url.href).startsWith(MEDIA_UNDERSCORE_PREFIX)) return mediaUrl;

  const [{ fetchSource }, { DA_CONTENT }] = await Promise.all([
    import('./source.js'),
    import('../../../utils/utils.js'),
  ]);
  const sourcePath = `/${org}/${repo}${url.pathname}`;
  const response = await fetchSource(sourcePath, {
    method: 'HEAD',
    signal: AbortSignal.timeout(SOURCE_CHECK_TIMEOUT_MS),
  }, { maxWaitMs: SOURCE_CHECK_TIMEOUT_MS });
  if (response.status === 404) return mediaUrl;
  if (response.status === 429) throw new Error(getMessage('SITE_BUSY'));
  if (!response.ok) {
    throw new Error(getMessage('NOTIFY_IMAGE_SOURCE_CHECK_FAILED', { status: response.status }));
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('image/')) {
    throw new Error(getMessage('NOTIFY_IMAGE_SOURCE_INVALID'));
  }
  return `${DA_CONTENT}${sourcePath}${url.search}${url.hash}`;
}

async function insertMediaViaPluginSdk(media) {
  const mediaUrl = media.url;
  const mediaType = getMediaType(media);
  const actions = await getDaSdkActions();

  if (mediaType === 'image') {
    const escapedUrl = escapeHtml(mediaUrl);
    actions.sendHTML(`<img src="${escapedUrl}">`);
  } else {
    const { html } = buildMediaLinkInsertHtml(media);
    actions.sendHTML(html);
  }

  // Same pattern as DA docs: send to document, then close library palette.
  actions.closeLibrary?.();
}

async function copyImageToClipboard(imageUrl, org, repo, usePreviewDaLive = false) {
  const fetchUrl = (org && repo && usePreviewDaLive)
    ? resolveMediaUrl(imageUrl, org, repo, true)
    : imageUrl;

  let response;
  try {
    const url = new URL(fetchUrl);
    if (url.origin !== window.location.origin) {
      // Check actual hostname, not just parameter - defense against sending credentials
      // to external images when usePreviewDaLive=true (resolveMediaUrl may not convert them)
      const isPreviewDaLive = url.hostname.endsWith('.preview.da.live');
      if (isPreviewDaLive) {
        response = await fetch(fetchUrl, { credentials: 'include' });
      } else {
        response = await etcFetch(fetchUrl, 'cors');
      }
    }
  } catch (e) {
    /* fall through to direct fetch for invalid or relative URLs */
  }

  response ||= await fetch(fetchUrl);
  if (!response.ok) {
    if (response.status === 403) {
      throw new Error('You need Author or higher permissions on EDS to copy this resource. You can still browse existing media.');
    }
    if (response.status === 401) {
      throw new Error('Sign in to the site using Sidekick to copy this resource.');
    }
    throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);
  }

  const blob = await response.blob();

  let clipboardBlob = blob;
  let mimeType = blob.type;

  // Clipboard API only supports image/png, image/gif, image/webp
  // Convert other formats (like JPEG) to PNG
  if (!['image/png', 'image/gif', 'image/webp'].includes(blob.type)) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();

    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = URL.createObjectURL(blob);
    });

    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);

    clipboardBlob = await new Promise((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    mimeType = 'image/png';

    URL.revokeObjectURL(img.src);
  }

  // Copy multiple formats like browser's "Copy image" does
  // Use original imageUrl (not fetchUrl) so pasted content has canonical URLs
  // that work in published documents, not preview-specific URLs
  const escapedUrl = escapeHtml(imageUrl);
  const clipboardItem = new ClipboardItem({
    [mimeType]: clipboardBlob,
    'text/html': new Blob([`<img src="${escapedUrl}">`], { type: 'text/html' }),
    'text/plain': new Blob([imageUrl], { type: 'text/plain' }),
  });

  await navigator.clipboard.write([clipboardItem]);
}

export async function copyMediaToClipboard(media, org, repo, usePreviewDaLive = false) {
  const mediaType = getMediaType(media);
  const plugin = isMediaLibraryPluginMode();

  try {
    const mediaUrl = await resolveImageAuthoringUrl({ media, org, repo });
    if (plugin) {
      try {
        await insertMediaViaPluginSdk({ ...media, url: mediaUrl });
        return { silent: true };
      } catch (pluginErr) {
        // eslint-disable-next-line no-console
        console.warn('[media-library] Plugin insert unavailable, falling back to clipboard:', pluginErr?.message || pluginErr);
        if (mediaType !== 'image') {
          try {
            await copyNonImageLinkRichClipboard(media);
            return {
              heading: getMessage('NOTIFY_PLUGIN_FALLBACK_HEADING'),
              message: getMessage('NOTIFY_PLUGIN_FALLBACK_LINK_MSG'),
            };
          } catch {
            /* fall through to plain writeText */
          }
        }
      }
    }

    if (mediaType === 'image') {
      await copyImageToClipboard(mediaUrl, org, repo, usePreviewDaLive);
      if (plugin) {
        return {
          heading: getMessage('NOTIFY_PLUGIN_FALLBACK_HEADING'),
          message: getMessage('NOTIFY_PLUGIN_FALLBACK_IMAGE_MSG'),
        };
      }
      return { heading: getMessage('NOTIFY_COPIED'), message: getMessage('NOTIFY_COPIED_IMAGE') };
    }
    await navigator.clipboard.writeText(mediaUrl);
    if (plugin) {
      return {
        heading: getMessage('NOTIFY_PLUGIN_FALLBACK_HEADING'),
        message: getMessage('NOTIFY_PLUGIN_FALLBACK_PLAIN_MSG'),
      };
    }
    return { heading: getMessage('NOTIFY_COPIED'), message: getMessage('NOTIFY_COPIED_URL') };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to copy to clipboard:', error);
    const message = error?.message || getMessage('NOTIFY_COPY_ERROR');
    return { heading: getMessage('NOTIFY_ERROR'), message };
  }
}
