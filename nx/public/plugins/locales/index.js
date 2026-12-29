import { aem, source } from '../../../../nx2/utils/api.js';
import { createLimiter, withRetry } from '../../../../nx2/utils/rate-limit.js';
import { getSource } from '../../../blocks/loc/utils/source.js';

const LANG_CONF = '/.da/translate.json';

const limit = createLimiter();

const signWith = (token) => (url, opts = {}) => window.fetch(url, {
  ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` },
});

export const [setContext, getContext] = (() => {
  let ctx;
  return [
    (supplied) => {
      ctx = (() => {
        const {
          org, repo: site, path, token, fetch = signWith(token),
        } = supplied;
        return { org, site, path, token, fetch };
      })();
      return ctx;
    },
    () => ctx,
  ];
})();

export async function getLangsAndLocales() {
  const { org, site, fetch } = getContext();
  const resp = await getSource(`/${org}/${site}${LANG_CONF}`, { fetch });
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
  const { fetch } = getContext();
  const resp = await getSource(`${fullpath}.html`, { fetch });
  if (!resp.ok && resp.status !== 404) throw new Error(`There was an error reading ${fullpath} (${resp.status}).`);
  return resp.ok;
}

export async function copyPage(sourcePath, destPath) {
  const { fetch } = getContext();
  const resp = await source.copy(`${sourcePath}.html`, { destination: `${destPath}.html`, fetch });
  // 409: the page exists by now, e.g. after a second click.
  if (!resp.ok && resp.status !== 409) throw new Error(`There was an error copying ${sourcePath} (${resp.status}).`);
}

export async function publishPages(pages) {
  const { org, site, fetch } = getContext();
  const send = (method, path) => withRetry(
    () => aem[method]({ org, site, path, fetch }),
    { limit, cost: 2 },
  ).catch((e) => ({ error: e.message }));

  return Promise.all(pages.map(async (page) => {
    const preview = await send('preview', page.path);
    const { status, error } = preview.ok ? await send('publish', page.path) : preview;
    page.status = status;
    page.error = error;
    page.missing = preview.status === 404;
    return page;
  }));
}
