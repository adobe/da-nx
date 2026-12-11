import {
  convertPath,
  createSnapshotPrefix,
  findSourceLocation,
  getProjectSourceLocations,
} from '../../utils/utils.js';
import { getSaveDestPath } from '../translate/index.js';
import { formatLangUrls, formatRolloutUrls } from '../rollout/index.js';

const isComplete = (stage) => stage?.status === 'complete';

const toAemPath = (path) => path.replace(/\.html$/, '');

function getTranslatePages({
  org, site, urls, lang, sourceLocations, snapshotPrefix,
}) {
  return urls.map((url) => {
    const daDestPath = getSaveDestPath({ url, lang, sourceLocations, snapshotPrefix });
    return toAemPath(`/${org}/${site}${daDestPath}`);
  });
}

function getCopyPages({
  org, site, urls, lang, sourceLocations, options,
}) {
  const sourceLocation = options?.['source.language']?.location || '/';
  return urls.map((url) => {
    const { daDestPath } = convertPath({
      path: url.suppliedPath,
      sourcePrefix: findSourceLocation({ path: url.suppliedPath, locations: sourceLocations })
        || sourceLocation,
      destPrefix: lang.location,
    });
    return toAemPath(`/${org}/${site}${daDestPath}`);
  });
}

function getRolloutGroups({
  org, site, urls, lang, sourceLocations, snapshot,
}) {
  const langUrls = formatLangUrls(org, site, sourceLocations, lang, urls, snapshot);
  const rolloutUrls = formatRolloutUrls(org, site, lang, langUrls, snapshot);
  return lang.locales.map((locale) => ({
    id: `${lang.code}-rollout-${locale.code}`,
    name: lang.name,
    location: locale.code,
    action: 'rollout',
    saved: locale.saved,
    pages: rolloutUrls
      .filter(({ root }) => root === locale.code)
      .map(({ destination }) => toAemPath(destination)),
  }));
}

/**
 * List the pages a completed project wrote, grouped by language and locale.
 * Paths are derived from the project's urls and languages, not read back from storage.
 * @param {Object} project The localization project.
 * @returns {Object[]} Groups of { id, name, location, action, saved, pages }.
 */
export function getCompletedPages(project) {
  const {
    org, site, snapshot, options, urls, langs,
  } = project || {};
  if (!urls?.length || !langs?.length) return [];

  const sourceLocations = getProjectSourceLocations(project);
  const snapshotPrefix = createSnapshotPrefix(snapshot);
  const conf = {
    org, site, urls, sourceLocations, snapshot, snapshotPrefix, options,
  };

  return langs.flatMap((lang) => {
    const groups = [];
    if (lang.action === 'translate' && isComplete(lang.translation)) {
      groups.push({
        id: `${lang.code}-translate`,
        name: lang.name,
        location: lang.location,
        action: 'translate',
        saved: lang.translation.saved,
        pages: getTranslatePages({ ...conf, lang }),
      });
    }
    if (lang.action === 'copy' && isComplete(lang.copy)) {
      groups.push({
        id: `${lang.code}-copy`,
        name: lang.name,
        location: lang.location,
        action: 'copy',
        saved: lang.copy.saved,
        pages: getCopyPages({ ...conf, lang }),
      });
    }
    if (lang.locales?.length && isComplete(lang.rollout)) {
      groups.push(...getRolloutGroups({ ...conf, lang }));
    }
    return groups;
  });
}
