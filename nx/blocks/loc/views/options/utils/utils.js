import {
  findSourceLocation,
  getProjectSourceLocations,
  normalizeLocation,
  resolveSourceLang,
} from '../../../utils/utils.js';

const DEFAULT_PROPS = [
  { key: 'sync.conflict.behavior', value: 'overwrite, merge' },
  { key: 'translate.conflict.behavior', value: 'overwrite, merge' },
  { key: 'copy.conflict.behavior', value: 'overwrite, merge' },
  { key: 'rollout.conflict.behavior', value: 'overwrite, merge' },
  { key: 'translation.service.all.env', value: 'prod, stage' },
];

/**
 * Determine what view should be next based on what URLs were added.
 *
 * @param {String} source the source path prefix from where translation is sent.
 * @param {Object[]} langs the active languages on the localization project
 * @param {Object[]} urls the supplied URLs
 * @param {String} urls[].suppliedPath the originally supplied path
 * @param {Boolean} urls[].checked whether or not the URL was validated
 * @param {String[]} sourceLocations all configured source locations
 * @returns the view
 */
function calculateView(source, langs, urls, sourceLocations) {
  const needsSync = urls.some((url) => !findSourceLocation({
    path: url.suppliedPath,
    locations: sourceLocations,
  }));
  if (needsSync && source !== '/') return 'sync';

  const needsCopy = langs.some((lang) => lang.action === 'copy');
  if (needsCopy) return 'translate';

  const needsTranslate = langs.some((lang) => lang.action === 'translate');
  if (needsTranslate) return 'translate';

  const needsRollout = langs.some((lang) => lang.action === 'rollout');
  if (needsRollout) return 'rollout';

  return 'options';
}

function formatService(config) {
  const name = config['translation.service.name'];

  const service = { name, envs: {} };
  Object.keys(config).forEach((key) => {
    if (key.startsWith('translation.service.')) {
      const serviceKey = key.replace('translation.service.', '');

      const [env, prop] = serviceKey.split('.');
      if (env === 'name' || env === 'all' || env === 'key') return;
      service.envs[env] ??= {};
      service.envs[env][prop] = config[key];
    }
  });

  return service;
}

function findLanguageByName(languages, name) {
  const found = languages.find((lang) => lang.name === name);
  if (found) {
    return {
      name: found.name,
      code: found.code,
      location: found.location,
    };
  }
  return null;
}

export function getCustomOptions(config) {
  const PREFIX = 'translation.service.custom.';
  return Object.keys(config).reduce((acc, key) => {
    if (!key.startsWith(PREFIX)) return acc;
    const remainder = key.slice(PREFIX.length);
    const dotIndex = remainder.indexOf('.');
    if (dotIndex === -1) return acc;
    const type = remainder.slice(0, dotIndex);
    const name = remainder.slice(dotIndex + 1);
    acc[type] ??= [];
    const values = config[key].split('|').map((entry) => {
      const [label, val] = entry.split('=').map((s) => s.trim());
      return { label, value: val ?? label };
    });
    acc[type].push({ name, values });
    return acc;
  }, {});
}

export function formatConfig(sheets) {
  const config = sheets.config.data.reduce((acc, row) => {
    acc[row.key] = row.value;
    return acc;
  }, {});
  const service = formatService(config);

  // Setup localization project's default options
  const options = DEFAULT_PROPS.reduce((acc, prop) => {
    const strValues = config[prop.key] || prop.value;
    acc[prop.key] = strValues.split(',')[0].trim();
    return acc;
  }, {});

  // Seed custom option initial values
  const custom = getCustomOptions(config);
  Object.entries(custom).forEach(([type, items]) => {
    items.forEach(({ name, values }) => {
      options[`translation.service.custom.${type}.${name}`] = values[0].value;
    });
  });

  // If a source lang is spec'd, set it.
  if (config['source.language']) {
    const found = findLanguageByName(sheets.languages.data, config['source.language']);
    if (found) {
      options['source.language'] = found;
    }
  }

  // Add source lang if it exists

  return { options, config: { ...config, service } };
}

export function getAllActions(langs) {
  return langs.reduce((acc, lang) => {
    lang.orderedActions.forEach((action) => {
      const { value } = action;
      const hasValue = acc.some((curr) => curr.value === value);
      if (!hasValue) acc.push(action);
    });
    return acc;
  }, [])
    // Sort it to place skip at the end.
    .sort((a, b) => {
      if (a.value === 'skip') return 1;
      if (b.value === 'skip') return -1;
      return 0;
    });
}

/**
 * Get the project's detected source. Validate persists `detectedSource` (null when
 * nothing was detected); older projects without it are resolved from config.
 * @returns {{ sourceLang?: Object, detected?: boolean, error?: string }}
 */
export function getProjectSource({ project, enabled, langs, defaultSourceLang }) {
  const { detectedSource, urls } = project;
  if (detectedSource !== undefined) {
    return detectedSource
      ? { sourceLang: detectedSource, detected: true }
      : { sourceLang: defaultSourceLang, detected: false };
  }
  if (!enabled) return { sourceLang: defaultSourceLang, detected: false };
  return resolveSourceLang({ langs, urls, defaultSourceLang });
}

/**
 * Narrow each language row to the actions that start from the project's source root.
 * Rows left with only Skip are dropped. Returns new row objects.
 */
export function filterLangsBySource({ langs, sourceLocation, defaultLocation }) {
  const root = normalizeLocation(sourceLocation);
  const fallback = normalizeLocation(defaultLocation);

  return langs.reduce((acc, lang) => {
    const fromRoot = (lang.source ? normalizeLocation(lang.source) : fallback) === root;
    const startsHere = fromRoot && lang.orderedActions.some(
      ({ value }) => value === 'translate' || value === 'copy',
    );

    const orderedActions = lang.orderedActions.filter(({ value }) => {
      if (value === 'translate' || value === 'copy') return fromRoot;
      if (value === 'rollout') return startsHere || normalizeLocation(lang.location) === root;
      return true;
    });

    if (orderedActions.some(({ value }) => value !== 'skip')) {
      acc.push({ ...lang, orderedActions, activeAction: orderedActions[0] });
    }
    return acc;
  }, []);
}

export function formatLangs(langs, config) {
  return langs.map((lang) => {
    // Format language actions
    const split = lang.actions.split(',').map((action) => {
      const value = action.trim().toLowerCase();
      const name = `${String(value).charAt(0).toUpperCase()}${String(value).slice(1)}`;
      return { value, name };
    });

    // Add skip if it doesn't exist
    const hasSkip = split.some((action) => action.value === 'skip');
    if (!hasSkip) split.push({ value: 'skip', name: 'Skip' });
    lang.orderedActions = split;
    [lang.activeAction] = split;

    if (lang.locales && typeof lang.locales === 'string') {
      const hasDefaultLocales = 'default locales' in lang;
      const defaultLocales = lang['default locales']
        ?.split(',')
        .map((value) => value.trim())
        .filter((v) => v);

      lang.locales = lang.locales.split(',').map((value) => {
        const code = value.trim();
        return { code, active: hasDefaultLocales ? defaultLocales?.includes(code) ?? false : true };
      });
    } else if (!Array.isArray(lang.locales)) {
      delete lang.locales;
    }

    if (lang['source language']) {
      const found = findLanguageByName(langs, lang['source language']);
      if (found) {
        if (config['source.language'] !== found.name) {
          lang.waitingFor = found;
        }
      }
    }

    return lang;
  });
}

export function restoreLangs({ langs, savedLangs }) {
  if (!savedLangs) return langs;
  return langs.map((lang) => {
    const saved = savedLangs.find((entry) => entry.code === lang.code);
    const activeAction = lang.orderedActions.find((action) => action.value === saved?.action)
      || lang.orderedActions.find((action) => action.value === 'skip');
    const locales = Array.isArray(saved?.locales) ? lang.locales?.map((locale) => ({
      ...locale,
      active: saved.locales.some(({ code }) => code === locale.code),
    })) : lang.locales;
    return { ...lang, activeAction, locales };
  });
}

export function restoreOptions({ options, savedOptions, config }) {
  if (!savedOptions) return options;
  const restored = DEFAULT_PROPS.reduce((acc, { key, value }) => {
    const offered = (config[key] || value).split(',').map((item) => item.trim());
    if (offered.includes(savedOptions[key])) acc[key] = savedOptions[key];
    return acc;
  }, { ...options });

  Object.entries(getCustomOptions(config)).forEach(([type, items]) => {
    items.forEach(({ name, values }) => {
      const key = `translation.service.custom.${type}.${name}`;
      const saved = savedOptions[key];
      const offered = type !== 'option' || (saved && values.some(({ value }) => value === saved));
      if (saved !== undefined && offered) restored[key] = saved;
    });
  });

  const due = savedOptions['project.due'];
  const offersDue = config['translation.service.supports.duedate'];
  if (offersDue && new Date(due) > new Date()) restored['project.due'] = due;
  return restored;
}

export function restoreServiceOptions({ serviceOptions, savedService, name, env }) {
  if (!savedService || savedService.name !== name || savedService.env !== env) return {};
  return serviceOptions.reduce((restored, { key }) => {
    if (savedService[key] !== undefined) restored[key] = savedService[key];
    return restored;
  }, {});
}

export function finalizeOptions(
  config,
  suppliedOptions,
  suppliedLangs,
  suppliedUrls,
  suppliedLocations,
) {
  const options = { ...suppliedOptions };
  const serviceEnv = options['translation.service.all.env'];

  options.service = {
    name: config.service.name,
    env: serviceEnv,
    ...config.service.envs[serviceEnv],
  };

  const langs = suppliedLangs.reduce((acc, lang) => {
    if (lang.activeAction.value !== 'skip') {
      // fiter out empty strings
      const filteredProps = Object.keys(lang).reduce((props, key) => {
        if (lang[key]) props[key] = lang[key];
        return props;
      }, {});

      // Get the requested action and remove the props
      const action = filteredProps.activeAction.value;
      delete filteredProps.activeAction;
      delete filteredProps.orderedActions;
      delete filteredProps.actions;

      const locales = lang.locales?.filter((locale) => locale.active);
      acc.push({
        ...filteredProps,
        action,
        locales,
      });
    }
    return acc;
  }, []);

  if (langs.length === 0) {
    return {
      message: {
        text: 'Please select an action for at least one language.',
        type: 'error',
      },
    };
  }

  const sourceLocation = options['source.language']?.location || '/';

  const sourceLocations = getProjectSourceLocations({
    sourceLocations: suppliedLocations,
    options,
    langs,
  });
  const view = calculateView(sourceLocation, langs, suppliedUrls, sourceLocations);

  return { view, options, langs };
}

/**
 * A connector-defined service option, rendered as a live-populated select or, with `type`
 * and no `fetch`, as a free-text field.
 * @typedef {object} ServiceOption
 * @property {string} key - The env config key the value is stored under.
 * @property {string} label
 * @property {'text'|'textarea'} [type] - Renders a free-text field instead of a select.
 * @property {string} [placeholder] - Placeholder for a free-text field.
 * @property {(service: object) => Promise<{items: {value: string, label: string}[],
 *   incomplete?: boolean} | {value: string, label: string}[]>} [fetch] - Resolves the choices.
 *   `incomplete` means the list may be missing entries, so a saved value that isn't listed
 *   is kept instead of being replaced.
 * @property {(envConfig: object) => boolean} [enabledWhen] - Renders the option as not
 *   applicable when false.
 * @property {string[]} [dependsOn] - Keys whose change clears this option's value and
 *   refetches its choices.
 * @property {boolean} [required] - Blocks Next while the option is enabled but has no value.
 */

/**
 * @param {{items: object[], incomplete?: boolean} | object[] | undefined} result
 * @returns {{items: object[], incomplete: boolean}}
 */
export function normalizeFetchResult(result) {
  if (Array.isArray(result)) return { items: result, incomplete: false };
  return { items: result?.items ?? [], incomplete: !!result?.incomplete };
}

/**
 * Deletes the env values of every option that depends on `key`, directly or transitively.
 * @param {{options: ServiceOption[], envConfig: object, key: string}} params
 * @returns {string[]} The keys that were cleared.
 */
export function clearDependents({ options, envConfig, key }) {
  return options
    .filter((option) => option.dependsOn?.includes(key))
    .flatMap((option) => {
      delete envConfig[option.key];
      return [option.key, ...clearDependents({ options, envConfig, key: option.key })];
    });
}

/**
 * Groups options into stages so each option loads after the options it depends on.
 * @param {ServiceOption[]} options
 * @returns {ServiceOption[][]}
 */
export function orderStages(options) {
  if (!options.length) return [];
  const keys = options.map(({ key }) => key);
  const ready = options.filter((option) => !option.dependsOn?.some((dep) => keys.includes(dep)));
  if (!ready.length) return [options];
  const rest = options.filter((option) => !ready.includes(option));
  return [ready, ...orderStages(rest)];
}
