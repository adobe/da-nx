import { aem, source } from '../../../../nx2/utils/api.js';
import { createLimiter, getSiteLimiter, withRetry } from '../../../../nx2/utils/rate-limit.js';
import { getSource } from '../../../blocks/loc/utils/source.js';

const LANG_CONF = '/.da/translate.json';

export const [setContext, getContext] = (() => {
  let ctx;
  return [
    (supplied) => {
      ctx = (() => {
        const { org, repo: site, path, token } = supplied;
        return { org, site, path, token };
      })();
      return ctx;
    },
    () => ctx,
  ];
})();

const authFetch = (url, opts = {}) => fetch(url, {
  ...opts, headers: { ...opts.headers, Authorization: `Bearer ${getContext().token}` },
});

export async function getLangsAndLocales() {
  const { org, site } = getContext();
  const resp = await getSource(`/${org}/${site}${LANG_CONF}`, { fetch: authFetch });
  if (!resp.ok) return { message: { text: 'There was an error fetching languages.', type: 'error' } };
  const sheet = await resp.json();
  const { data: langData } = sheet.languages;
  const { data: localeData } = sheet.locales;

  const langs = langData.map((row) => ({ name: row.name, location: row.location }));

  const locales = localeData.map((row) => {
    const localeLangs = langs.map((lang) => ({
      name: lang.name,
      globalLocation: lang.location,
      location: `${lang.location}-${row.location.replace('/', '')}`,
    }));
    return {
      ...row,
      langs: localeLangs,
    };
  });

  return { langs, locales };
}

export async function getPage(fullpath) {
  const resp = await getSource(`${fullpath}.html`, { fetch: authFetch });
  if (!resp.ok && resp.status !== 404) throw new Error(`Reading ${fullpath} failed (${resp.status})`);
  return resp.ok;
}

export async function copyPage(sourcePath, destPath) {
  const resp = await source.copy(`${sourcePath}.html`, { destination: `${destPath}.html`, fetch: authFetch });
  if (!resp.ok) throw new Error(`Copying ${sourcePath} failed (${resp.status})`);
}

export async function publishPages(pages) {
  const { org, site } = getContext();
  const limit = await getSiteLimiter({ org, site }) ?? createLimiter();
  const send = (method, path) => withRetry(() => aem[method]({
    org, site, path, fetch: authFetch,
  }), { limit });
  const publish = async (path) => {
    const resp = await send('preview', path);
    return resp.ok ? send('publish', path) : resp;
  };

  return Promise.all(pages.map(async (page) => {
    const { status } = await publish(page.path).catch(() => ({ status: 500 }));
    page.status = status;
    return page;
  }));
}
