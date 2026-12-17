import { FILTER_CONFIG, getFilterLabel } from './filters.js';
import { getMediaCardLabel } from './templates.js';
import { getCanonicalMediaTimestamp } from '../core/utils.js';
import { getFileName } from '../core/files.js';
import { getSubtype, isPdfUrl } from '../core/media.js';
import { isInternalToSite } from '../core/urls.js';
import { getMessage } from '../core/messages.js';
import { YOUTUBE_VIDEO_RE, VIMEO_VIDEO_RE } from '../core/constants.js';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function getMediaCategoryLabel({ media, org, repo }) {
  const category = ['icons', 'images', 'videos', 'documents', 'fragments']
    .find((key) => FILTER_CONFIG[key](media)) || 'links';
  const subtype = getSubtype(media);
  const label = subtype === 'External' ? getFilterLabel(category, 1) : subtype;
  if (category !== 'links' && org && repo && !isInternalToSite(media.url, org, repo)) {
    return getMessage('UI_EXTERNAL_MEDIA_TYPE', { type: label });
  }
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function getMediaResultLabel({ media, org, repo }) {
  if (!media.url || !org || !repo || isInternalToSite(media.url, org, repo)) {
    return getMediaCardLabel(media);
  }
  const youtube = media.url.match(YOUTUBE_VIDEO_RE);
  if (youtube) return getMessage('UI_YOUTUBE_NAME', { id: youtube[1] || youtube[2] });
  const vimeo = media.url.match(VIMEO_VIDEO_RE);
  if (vimeo) return getMessage('UI_VIMEO_NAME', { id: vimeo[1] });
  return isPdfUrl(media.url) ? getFileName(media.url) : getMediaCardLabel(media);
}

function getReferenceCount(media) {
  if (media.usageCount === undefined || media.usageCount === null || media.usageCount === '') {
    return undefined;
  }
  const count = Number(media.usageCount);
  return Number.isFinite(count) ? count : undefined;
}

export function sortMediaResults({
  mediaData, key, direction, org, repo,
}) {
  const getValue = {
    name: (media) => getMediaResultLabel({ media, org, repo }),
    type: (media) => getMediaCategoryLabel({ media, org, repo }),
    references: getReferenceCount,
    updated: (media) => getCanonicalMediaTimestamp(media) || undefined,
  }[key];
  if (!getValue || !['asc', 'desc'].includes(direction)) {
    throw new RangeError('Unsupported media result ordering');
  }
  return mediaData.map((media) => ({ media, value: getValue(media) }))
    .sort((a, b) => {
      if (a.value === undefined) return b.value === undefined ? 0 : 1;
      if (b.value === undefined) return -1;
      const compared = typeof a.value === 'string'
        ? collator.compare(a.value, b.value)
        : a.value - b.value;
      return direction === 'asc' ? compared : -compared;
    }).map(({ media }) => media);
}
