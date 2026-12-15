const LABEL_PREFIX = 'Rolled out';
const CLOCK_SKEW_MS = 60000;

const withExt = (path) => (path.split('/').pop().includes('.') ? path : `${path}.html`);

const splitPath = (path) => {
  const [, org, site] = path.split('/');
  return { org, site };
};

async function shortHash(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function statusError(response, operation) {
  return Object.assign(new Error(`${operation} failed (${response.status})`), { status: response.status });
}

export function createVersionStore({ fetch, daOrigin, warn = () => {} }) {
  const results = new Map();
  const denied = new Set();

  const list = async (path) => {
    const response = await fetch(`${daOrigin}/versionlist${path}`);
    if (!response.ok) throw statusError(response, 'Listing versions');
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error('Unexpected version list');
    return entries
      .filter((entry) => entry?.versionId && entry.url)
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  };

  const idOf = (path, entry) => {
    const { org, site } = splitPath(path);
    const prefix = `/versionsource/${org}/${site}/`;
    if (!entry.url.startsWith(prefix)) throw new Error('Unexpected version url');
    return entry.url.slice(prefix.length);
  };

  const read = async (sourcePath, id) => {
    if (!sourcePath || !id) return null;
    try {
      const { org, site } = splitPath(withExt(sourcePath));
      const response = await fetch(`${daOrigin}/versionsource/${org}/${site}/${id}`, { cache: 'no-store' });
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  };

  const create = async (path, content, hash) => {
    if (denied.has(path)) return null;
    const label = `${LABEL_PREFIX} ${hash}`;
    const startedAt = Date.now();
    const response = await fetch(`${daOrigin}/versionsource${path}`, {
      method: 'POST', body: JSON.stringify({ label }),
    });
    if (response.status === 403) {
      denied.add(path);
      return null;
    }
    if (!response.ok) throw statusError(response, 'Version save');
    const entry = (await list(path)).find((candidate) => candidate.label === label
      && (candidate.timestamp || 0) >= startedAt - CLOCK_SKEW_MS);
    if (!entry) throw new Error('Saved version not found');
    const id = idOf(path, entry);
    return (await read(path, id)) === content ? id : null;
  };

  const resolve = async (path, content, hash) => {
    const [newest] = await list(path);
    if (newest) {
      const id = idOf(path, newest);
      if ((await read(path, id)) === content) return id;
    }
    return create(path, content, hash);
  };

  const ensure = async (sourcePath, content) => {
    if (!sourcePath || !content) return null;
    const path = withExt(sourcePath);
    const hash = await shortHash(content);
    const key = `${path}\n${hash}`;
    if (!results.has(key)) {
      results.set(key, resolve(path, content, hash).catch((error) => {
        warn(`${sourcePath}: baseline version not saved (${error.message})`);
        return null;
      }));
    }
    return results.get(key);
  };

  return { ensure, read };
}
