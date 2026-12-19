const CARD_IMAGE_WIDTHS = [400, 500, 750];

export const CARD_IMAGE_SIZES = '(max-width: 480px) 100vw, (max-width: 768px) 50vw, 300px';

export const LIST_IMAGE_WIDTHS = [48, 96];
export const LIST_IMAGE_SIZES = '48px';

export function formatFileSize(bytes) {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${parseFloat((bytes / (k ** i)).toFixed(2))} ${sizes[i]}`;
}

export function pathLabelWithoutDomain(url) {
  if (!url || typeof url !== 'string') return '';
  const clean = url.split('?')[0].split('#')[0];
  try {
    if (/^https?:\/\//i.test(clean)) {
      const u = new URL(clean);
      let p = u.pathname;
      if (p.length > 1 && p.endsWith('/')) {
        p = p.slice(0, -1);
      }
      return p.startsWith('/') ? p.slice(1) : p;
    }
  } catch {
    return clean.replace(/^\/+/, '');
  }
  return clean.replace(/^\/+/, '');
}

export function getFileName(url) {
  try {
    const urlObj = new URL(url);
    const { pathname } = urlObj;
    const filename = pathname.split('/').pop() || '';
    return decodeURIComponent(filename);
  } catch {
    const filename = url?.split('/')?.pop() || '';
    try {
      return decodeURIComponent(filename);
    } catch {
      return filename;
    }
  }
}

export function getOriginalPaths(value) {
  if (!value) return [];
  const paths = value.startsWith('["') || value === '[]' ? JSON.parse(value) : [value];
  if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string' || !path.trim())) {
    throw new Error('Invalid media original paths');
  }
  return paths;
}

export function mergeOriginalPaths(...values) {
  const paths = [...new Set(values.flatMap(getOriginalPaths))].sort();
  return paths.length > 1 ? JSON.stringify(paths) : paths[0] || '';
}

export function getOriginalFilenames(value) {
  return [...new Set(getOriginalPaths(value).map(getFileName))];
}

export function getSourceNames(value) {
  return getOriginalFilenames(value).filter((name) => name && !/^media_[a-f0-9]+\./i.test(name));
}

export function getOriginalDisplayName({ originalPath, displayName }) {
  const names = getSourceNames(originalPath);
  return names.includes(displayName) ? displayName : names[0] || displayName;
}

export function decodeDisplayName(name) {
  if (!name) return name;

  let decoded = name;
  let prevDecoded = '';
  let iterations = 0;
  const maxIterations = 3;

  while (decoded !== prevDecoded && iterations < maxIterations) {
    prevDecoded = decoded;
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return prevDecoded;
    }
    iterations += 1;
  }

  return decoded;
}

export function optimizeImageUrls(src, widths = CARD_IMAGE_WIDTHS) {
  if (!src) return null;
  try {
    const url = src.startsWith('http')
      ? new URL(src)
      : new URL(src, window.location.href);
    const base = `${url.origin}${url.pathname}`;
    const ext = url.pathname.split('.').pop()?.toLowerCase() || 'jpg';
    if (ext === 'svg') return null;

    const w = Array.isArray(widths) ? widths : [widths];
    const webpSrcset = w
      .map((width) => `${base}?width=${width}&format=webp&optimize=medium ${width}w`)
      .join(', ');
    const fallbackSrcset = w
      .map((width) => `${base}?width=${width}&format=${ext}&optimize=medium ${width}w`)
      .join(', ');
    const fallbackUrl = `${base}?width=${w[w.length - 1]}&format=${ext}&optimize=medium`;

    return {
      webpSrcset,
      fallbackSrcset,
      fallbackUrl,
    };
  } catch {
    return null;
  }
}
