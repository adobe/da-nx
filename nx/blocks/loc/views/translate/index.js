import { Queue } from '../../../../../nx2/public/utils/tree.js';

import {
  copy,
  convertPath,
  createSnapshotPrefix,
  fetchConfig,
  findSourceLocation,
  getProjectSourceLocations,
} from '../../utils/utils.js';
import { getSource } from '../../utils/source.js';
import { isStructuredContent } from '../../dnt/structuredContent.js';
import { MAX_CONCURRENT_READS, MAX_CONCURRENT_WRITES } from '../../project/index.js';

let CONNECTOR;

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

async function readSchema(org, site, name) {
  const resp = await getSource(`/${org}/${site}/.da/forms/schemas/${name}.json`);
  if (!resp.ok) throw new Error(`Can't read the schema ${name} (${resp.status}).`);
  return resp.json();
}

export async function setupConnector(service) {
  const serviceName = service.name.toLowerCase().replaceAll(' ', '-');
  CONNECTOR = await import(`../../connectors/${serviceName}/index.js`);
  return CONNECTOR;
}

export async function getUrls(
  org,
  site,
  service,
  sourceLocation,
  destLocation,
  urls,
  fetchContent,
  snapshot,
  sourceLocations = [sourceLocation],
) {
  const { connector } = service;
  const snapshotPrefix = createSnapshotPrefix(snapshot);

  // Format the URLs to get all possible path variations
  const formattedUrls = urls.map((url) => {
    const converConf = {
      path: url.suppliedPath,
      sourcePrefix: findSourceLocation({ path: url.suppliedPath, locations: sourceLocations })
        || sourceLocation,
      destPrefix: destLocation,
      snapshotPrefix,
    };
    const formatted = convertPath(converConf);

    return {
      ...url,
      ...formatted,
      aemHref: `https://main--${site}--${org}.aem.page${formatted.aemBasePath}`,
    };
  });

  // Only fetch the content if needed
  if (fetchContent) {
    const config = connector ? await fetchConfig(org, site) : undefined;
    if (config?.loadError) {
      formattedUrls.forEach((url) => { url.error = config.loadError; });
      return { urls: formattedUrls };
    }
    const schemas = new Map();
    const getSchema = (content) => {
      const json = parseJson(content);
      if (!isStructuredContent(json)) return undefined;
      const name = json.metadata?.schemaName;
      if (!name) throw new Error('It has no schemaName in its metadata.');
      if (!schemas.has(name)) schemas.set(name, readSchema(org, site, name));
      return schemas.get(name);
    };

    // Fetch the content and add DNT
    const readUrl = async (url) => {
      const resp = await getSource(`/${org}/${site}${url.daDestPath}`, { noCache: true })
        .catch((error) => ({ error }));
      if (!resp.ok) {
        url.error = `Error fetching content from ${url.daDestPath} - ${resp.error?.message ?? resp.status}`;
        return;
      }

      const content = await resp.text();

      if (content.includes('da-diff-added') || content.includes('da-diff-deleted')
        // TODO: Remove da-loc-* once we've migrated all regional edits to the new loc tags
        || content.includes('da-loc-added') || content.includes('da-loc-deleted')) {
        url.error = `${url.daDestPath} has unmerged changes. Please resolve before translating.`;
        return;
      }

      const fileType = url.daBasePath.includes('.json') ? 'json' : undefined;

      // Only add DNT if a connector exists
      // Copy sources will not have a connector
      url.content = content;
      if (connector) {
        try {
          const schema = fileType === 'json' ? await getSchema(content) : undefined;
          const dntOpts = {
            fileType, path: url.daBasePath.slice(snapshotPrefix.length), ...(schema && { schema }),
          };
          url.content = await connector.dnt.addDnt(content, config, dntOpts);
        } catch (error) {
          url.error = `Error adding DNT to ${url.daDestPath} - ${error.message}`;
        }
      }
    };

    const fetchUrl = async (url) => {
      try {
        await readUrl(url);
      } catch (error) {
        url.error = `Error fetching content from ${url.daDestPath} - ${error.message}`;
      }
    };

    const queue = new Queue(fetchUrl, MAX_CONCURRENT_READS);

    await Promise.allSettled(formattedUrls.map((url) => queue.push(url)));
  }

  return { urls: formattedUrls };
}

/**
 * Resolve the DA path a translated url is saved to for a language.
 * @param {Object} config The config.
 * @param {Object} config.url The project url (suppliedPath, basePath).
 * @param {Object} config.lang The target language (location).
 * @param {string[]} config.sourceLocations Configured source locations.
 * @param {string} [config.snapshotPrefix] Optional snapshot prefix.
 * @returns {string} The DA destination path.
 */
export function getSaveDestPath({ url, lang, sourceLocations, snapshotPrefix = '' }) {
  const sourcePrefix = findSourceLocation({ path: url.suppliedPath, locations: sourceLocations });
  const path = sourcePrefix ? url.suppliedPath : url.basePath;
  const { daDestPath } = convertPath({
    path,
    sourcePrefix: sourcePrefix || '/',
    destPrefix: lang.location,
    snapshotPrefix,
  });
  return daDestPath;
}

async function saveLang({
  org,
  site,
  snapshot,
  title,
  service,
  connector,
  behavior,
  lang,
  langIndex,
  urls,
  sendMessage,
  options,
  langs,
  sourceLocations: projectLocations,
}) {
  const snapshotPrefix = createSnapshotPrefix(snapshot);
  const sourceLocations = getProjectSourceLocations({
    sourceLocations: projectLocations,
    options,
    langs,
  });

  const urlsToSave = urls.map((url) => {
    const daDestPath = getSaveDestPath({ url, lang, sourceLocations, snapshotPrefix });
    return { ...url, destination: `/${org}/${site}${daDestPath}` };
  });

  const saveFn = async (url) => {
    const overwrite = behavior === 'overwrite' || url.hasExt || url.ext !== 'html';
    const copyFn = overwrite ? copy.overwriteCopy : copy.mergeCopy;
    await copyFn(url, title);
    const remaining = urlsToSave.filter((urlToSave) => !urlToSave.sourceContent).length;
    sendMessage({ text: `${remaining} items left to save for ${lang.name}.` });
  };

  const saved = await connector.saveItems({
    org,
    site,
    service,
    lang,
    langIndex,
    urls: urlsToSave,
    behavior,
    saveFn,
    sendMessage,
  });

  const savedCount = saved.filter((url) => url.status === 'success').length;
  const errors = saved.filter((url) => url.status !== 'success');
  return { savedCount, errors };
}

/**
 * Saves one language's translated items to DA and records the outcome on the language.
 * @param {Object} params
 * @param {Object} params.saveLangConf - Project conf plus connector, behavior and sendMessage.
 * @param {Object} params.lang - The language to save.
 * @param {number} params.langIndex - Index of the language in the conf.
 * @returns {Promise<Object[]>} Per-item save errors.
 */
async function saveAndRecordLang({ saveLangConf, lang, langIndex }) {
  const { sendMessage, urls } = saveLangConf;
  sendMessage({ text: `Fetching ${urls.length} items for ${lang.name}` });
  const { savedCount, errors } = await saveLang({ ...saveLangConf, lang, langIndex });
  lang.translation.saved = savedCount;
  lang.translation.status = savedCount === urls.length ? 'complete' : 'error';
  return errors;
}

/**
 * Saves translated items to DA per language, persisting the project after each language.
 * @param {object} options Service options.
 * @param {object} conf Translation conf with `langs`, `urls` and `actions`.
 * @param {object} connector Connector implementing `saveItems`.
 * @param {Function} sendMessage Message callback.
 * @returns {Promise<{errors: object[]}>} Errors from languages that failed to save.
 */
export async function saveLangItemsToDa(options, conf, connector, sendMessage) {
  const behavior = options['translate.conflict.behavior'];

  const saveLangConf = { ...conf, options, connector, behavior, sendMessage };

  const saveLanguage = async ({ lang, langIndex }) => {
    if (lang.translation.status === 'complete') return [];
    return saveAndRecordLang({ saveLangConf, lang, langIndex });
  };

  const concurrency = connector.saveLangConcurrency ?? 1;
  const errors = [];
  const collectError = (lang, result) => {
    const path = result.suppliedPath ? ` (${result.suppliedPath})` : '';
    const message = result.error?.message || result.error || 'Save failed; no error details were returned.';
    const text = `Error saving ${lang.name}${path}: ${message}`;
    errors.push({ ...result, code: lang.code, text });
  };
  const queue = new Queue(async ({ lang, langIndex }) => {
    try {
      const failed = await saveLanguage({ lang, langIndex });
      failed.forEach((item) => collectError(lang, item));
      if (lang.translation.status === 'error' && !failed.length) {
        throw new Error('The connector returned incomplete save results.');
      }
    } catch (error) {
      collectError(lang, { error });
    }
    // Persist after each language so an interrupted save resumes where it stopped.
    await conf.actions?.saveState?.(undefined, { waitForSave: true });
  }, concurrency, ({ lang }, error) => collectError(lang, { error }));

  await Promise.all(conf.langs.map((lang, langIndex) => (
    lang.translation.status === 'complete' ? undefined : queue.push({ lang, langIndex })
  )));
  return { errors };
}

/**
 * Saves a language again, including when it is already complete, so content
 * the vendor redelivered after the first save replaces what was saved.
 * @param {Object} params
 * @param {Object} params.options - Project options.
 * @param {Object} params.conf - Translation conf with the full `langs` list.
 * @param {Object} params.connector - The service connector.
 * @param {Object} params.lang - The language to save again.
 * @param {Function} params.sendMessage - Status message callback.
 * @returns {Promise<void>}
 */
export async function reDownloadLang({ options, conf, connector, lang, sendMessage }) {
  const behavior = options['translate.conflict.behavior'];
  const langIndex = conf.langs.indexOf(lang);
  const saveLangConf = { ...conf, options, connector, behavior, sendMessage };

  await saveAndRecordLang({ saveLangConf, lang, langIndex });
}

/**
 * Copies source-language content to each copy-action language.
 * @param {string} org The org.
 * @param {string} site The site.
 * @param {string} title The project title.
 * @param {Object} options The project options.
 * @param {Object[]} langs The copy languages.
 * @param {Object[]} urls The project urls.
 * @param {Object[]} langsWithUrls The languages with their fetched urls.
 * @param {string[]} [projectLocations] Project source locations; derived if omitted.
 * @returns {Promise<void>}
 */
export async function copySourceLangs(
  org,
  site,
  title,
  options,
  langs,
  urls,
  langsWithUrls,
  projectLocations,
) {
  const behavior = options['copy.conflict.behavior'];
  const sourceLocation = options['source.language']?.location || '/';
  const sourceLocations = getProjectSourceLocations({
    sourceLocations: projectLocations,
    options,
    langs,
  });

  const copyUrl = async (url) => {
    const destination = `/${org}/${site}${url.daDestPath}`;

    // If has an ext (sheet), force overwrite
    const overwrite = behavior === 'overwrite' || url.hasExt;

    const copyFn = overwrite ? copy.overwriteCopy : copy.mergeCopy;
    const resp = await copyFn({ sourceContent: url.content, destination }, title);
    url.saved = !!resp?.ok;
  };

  for (const [idx, lang] of langs.entries()) {
    const queue = new Queue(copyUrl, MAX_CONCURRENT_WRITES);

    // Find the URLs from the lang that has the URLs (custom source URLs)
    const langUrls = langsWithUrls[idx].urls.map((url) => {
      const conf = {
        path: url.suppliedPath,
        sourcePrefix: findSourceLocation({ path: url.suppliedPath, locations: sourceLocations })
          || sourceLocation,
        destPrefix: lang.location,
      };
      const converted = convertPath(conf);
      return {
        ...url,
        ...converted,
        code: lang.code,
      };
    });

    await Promise.allSettled(langUrls.map((url) => queue.push(url)));
    const success = langUrls.filter((url) => url.saved).length;
    lang.copy = {
      saved: success,
      status: success === langUrls.length ? 'complete' : 'error',
    };
  }
}

export function removeWaitingLanguagesFromConf(conf) {
  return {
    ...conf,
    langs: conf.langs.filter((lang) => !lang.waitingFor),
  };
}

export async function sendAllForTranslation(conf, connector) {
  // Use langsWithUrls as our basis for checking for errors
  const langErrors = conf.langsWithUrls.reduce((acc, lang) => {
    const errors = lang.urls.filter((url) => url.error);
    if (errors.length) acc.push(...errors);
    return acc;
  }, []);
  if (langErrors.length) return { errors: langErrors };

  // Use langs here as this is what will persist to DA
  conf.langs.filter((lang) => lang.waitingFor).forEach((lang) => {
    if (!lang.translation) {
      lang.translation = {};
    }
    lang.translation.status = 'waiting';
  });
  return connector.sendAllLanguages(removeWaitingLanguagesFromConf(conf));
}

/**
 * Submits a single dependent (`waitingFor`) language for translation, once
 * its source language has been fully saved. Fetches the source language's
 * now-translated content as this job's source, then sends it as its own
 * job with `options['source.language']` overridden to the dependent
 * language, so the connector reports the correct source language code
 * (e.g. fr-FR for fr-CA) instead of the project's default source.
 * @param {Object} conf - The translation conf; `conf.options`/`conf.langs`
 *  are not mutated (this function builds its own `options` override).
 * @param {Object} connector - The active loc connector.
 * @param {Object} lang - The dependent language to submit; mutated in
 *  place (`translation.status`, and `waitingFor` is deleted) only when sent.
 *  Both are restored if the connector reports an error or throws and leaves
 *  the language `not started` or `error` without setting `submissionFailed`.
 * @param {Object[]} originalUrls - The project's full supplied urls.
 * @param {string} [sourceLocation] - The project's default source
 *  location, the fallback prefix when a url is under no configured source.
 *  Each url is de-prefixed by its own source location (`conf.sourceLocations`)
 *  before re-prefixing with the dependent language's own source location.
 * @returns {Promise<{ errors: Object[] }|undefined>} `{ errors }` (urls with
 *  `.error`) when any source page can't be used, leaving the language waiting.
 */
async function sendLanguageForTranslation(conf, connector, lang, originalUrls, sourceLocation) {
  const { waitingFor } = lang;
  const newSourceLocation = waitingFor.location;
  const sourceLocations = getProjectSourceLocations(conf);

  const baseUrls = originalUrls.map((url) => {
    const { suppliedPath: path } = url;
    const prefix = findSourceLocation({ path, locations: sourceLocations }) || sourceLocation;
    // A root '/' has no prefix to strip - convertPath treats it the same way.
    if (!prefix || prefix === '/') return url;
    return { ...url, suppliedPath: path.startsWith(prefix) ? path.slice(prefix.length) : path };
  });
  const { org, site, snapshot } = conf;
  const { urls } = await getUrls(
    org,
    site,
    { connector },
    newSourceLocation,
    newSourceLocation,
    baseUrls,
    true,
    snapshot,
  );
  const errors = urls.filter((url) => url.error);
  if (errors.length) return { errors };
  const { sendMessage, saveState } = conf.actions;
  lang.translation.status = 'not started';
  delete lang.waitingFor;

  let failed = false;

  // Connectors persist the options they are given; keep the project's own source language.
  const originalSource = conf.options['source.language'];
  const actions = {
    ...conf.actions,
    sendMessage: (message) => {
      if (message?.type === 'error') failed = true;
      sendMessage(message);
    },
    saveState: (props, saveOptions) => {
      if (!props?.options) return saveState(props, saveOptions);
      const options = { ...props.options };
      if (originalSource) options['source.language'] = originalSource;
      else delete options['source.language'];
      return saveState({ ...props, options }, saveOptions);
    },
  };

  // Source is now the dependent language's own source, not the project default.
  const options = { ...conf.options, 'source.language': waitingFor };

  try {
    await connector.sendAllLanguages({
      ...conf,
      options,
      langs: [lang],
      urls,
      actions,
    });
  } catch (error) {
    actions.sendMessage({ text: `Unable to submit ${lang.name}: ${error.message}`, type: 'error' });
  }

  // Retry a failed submission on the next status check, unless the connector marked it terminal.
  const { status, submissionFailed } = lang.translation;
  if (failed && ['not started', 'error'].includes(status) && !submissionFailed) {
    lang.translation.status = 'waiting';
    lang.waitingFor = waitingFor;
  }
  return undefined;
}

export async function checkWaitingLanguages(conf, connector, originalUrls, originalSourceLocation) {
  const waitingLangs = conf.langs.filter((lang) => (lang.waitingFor && lang.translation?.status === 'waiting'));

  const readyLangs = [];
  for (const waitingLang of waitingLangs) {
    const sourceLang = conf.langs.find((lang) => lang.code === waitingLang.waitingFor.code);
    if (sourceLang && (sourceLang.translation?.saved ?? 0) === conf.urls.length) {
      readyLangs.push(waitingLang);
    }
  }

  const errors = [];
  for (const lang of readyLangs) {
    const { name, waitingFor } = lang;
    const result = await sendLanguageForTranslation(
      conf,
      connector,
      lang,
      originalUrls,
      originalSourceLocation,
    );
    result?.errors?.forEach(({ error }) => {
      errors.push({ error: `${name} is waiting on ${waitingFor.name}: ${error}` });
    });
  }
  return { errors };
}
