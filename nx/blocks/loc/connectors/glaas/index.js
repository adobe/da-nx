import {
  checkSession, createTask, addAssets, updateStatus, getTask, downloadAsset,
  prepareTargetPreview, getGlaasFilename, shouldLogGLaaSRequests,
} from './api.js';
import downloadQueue from '../../utils/downloadQueue.js';
import {
  createMultimodalTask,
  uploadMultimodalPageAssets,
  countMultimodalTranslatedPages,
  getMultimodalV2TaskStatus,
  prepareMultimodalPageForSave,
  logMultimodalRequest,
  normalizeImages,
  preserveTranslatedImagesForOverwrite,
} from './multimodalApi.js';
import { getGlaasToken, connectToGlaas } from './auth.js';
import { addDnt, removeDnt } from './dnt.js';
import { groupUrlsByWorkflow, normalizeSource } from './locPageRules.js';
import { fetchConfig } from '../../utils/utils.js';
import { addTranslationMetadata, buildBriefForCampaign } from './translationMetadata.js';
import { createVideoResolver } from './videoAssets.js';
import { buildMultimodalVideoAssets } from './videoPayload.js';
import deliverVideos, { hasPendingVideoCaptions } from './videoDelivery.js';

async function buildTaskWithCampaignBrief(suppliedTask, targetLocales, { org, site } = {}) {
  const campaignBrief = await buildBriefForCampaign(
    org,
    site,
    suppliedTask.campaign,
    targetLocales,
  );
  return { ...suppliedTask, targetLocales, campaignBrief };
}

// Each language's own `source` urls may hold different content than the default urls.
function groupLangsWithUrlsBySource(langsWithUrls = []) {
  const bySource = new Map();
  langsWithUrls.forEach((lang) => {
    const key = normalizeSource(lang.source);
    if (!bySource.has(key)) bySource.set(key, { source: key, langs: [], urls: lang.urls });
    bySource.get(key).langs.push(lang);
  });
  return bySource;
}

// Paces asset downloads to stay under GLaaS rate limits (downloads aren't retried on 429).
const GLAAS_DOWNLOAD_INTERVAL_MS = 250;

function determineStatus(translation) {
  if (translation.error > 0) return 'failed';
  // Respect existing final statuses
  const finalStatuses = ['complete', 'cancelled', 'error'];
  if (finalStatuses.includes(translation.status)) {
    return translation.status;
  }
  if (translation.workflowTasks) {
    const workflowTasks = Object.values(translation.workflowTasks);
    const taskStatuses = workflowTasks.map((task) => task.status.status);
    const statuses = ['not started', 'draft', 'uploading', 'failed', 'uploaded', 'created', 'translated', 'complete', 'cancelled'];
    for (const stage of statuses) {
      if (taskStatuses.every((status) => status === stage)) {
        return stage;
      } if (taskStatuses.some((status) => status === stage)) {
        return stage;
      }
    }
  }
  return 'not started';
}

function normalizeLegacyStructure(lang, urls = []) {
  if (lang.translation && lang.translation.name && !lang.translation.workflowTasks) {
    lang.translation.workflowTasks = {
      [lang.translation.name]: {
        workflow: lang.workflow,
        name: lang.translation.name,
        urls: urls.map((url) => url.suppliedPath),
        status: {
          sent: lang.translation.sent || 0,
          error: lang.translation.error || 0,
          translated: lang.translation.translated || 0,
          status: lang.translation.status || 'not started',
        },
      },
    };
    delete lang.translation.name;
  }
}

function normalizeAllLanguages(langs, urls = []) {
  langs.forEach((lang) => normalizeLegacyStructure(lang, urls));
}

function langs2Tasks(langs) {
  const taskGroups = {};

  langs.forEach((lang) => {
    if (lang.translation?.workflowTasks) {
      Object.entries(lang.translation.workflowTasks).forEach(([name, workflowTask]) => {
        // Create composite key to handle same task name with different workflows
        const compositeKey = `${workflowTask.workflow}::${name}`;
        if (!taskGroups[compositeKey]) {
          taskGroups[compositeKey] = {
            workflow: workflowTask.workflow,
            workflowName: workflowTask.workflowName,
            name,
            langs: [],
            urlPaths: workflowTask.urls || [],
            source: workflowTask.source,
          };
        }
        taskGroups[compositeKey].langs.push(lang);
      });
    }
  });

  return taskGroups;
}

let token;

export const requiredKeys = ['origin', 'clientid'];

export const dnt = { addDnt };
export const saveLangConcurrency = 3;
export const supportsManagedStatus = true;
export { getGlaasFilename } from './api.js';

export async function isConnected(service) {
  token = await getGlaasToken(service);
  if (token) {
    const sessionConf = { ...service, token };
    const status = await checkSession(sessionConf);
    if (status === 200) return true;
  }
  return false;
}

export async function connect(service) {
  localStorage.setItem('currentProject', window.location.hash);
  connectToGlaas(service.origin, service.clientid);
}

function simpleHash(data) {
  // Simple hash function for browser compatibility
  let hash = 0;
  for (let i = 0; i < data.length; i += 1) {
    const char = data.charCodeAt(i);
    hash = ((hash * 32) - hash + char) % 0x100000000;
  }
  return Math.abs(hash).toString(16).padStart(8, '0');
}

function workflowGroups2tasks(title, workflowGroups, langs, timestamp) {
  const tasks = {};

  Object.entries(workflowGroups).forEach(([workflowKey, groups]) => {
    const lastSlashIndex = workflowKey.lastIndexOf('/');
    const workflow = workflowKey.substring(0, lastSlashIndex);
    const workflowName = workflowKey.substring(lastSlashIndex + 1);

    // Create a task for each group within the workflow
    groups.forEach((group, index) => {
      // Find the language objects that match this group's languages
      const groupLangs = langs.filter((lang) => group.languages.includes(lang.code));

      if (groupLangs.length > 0) {
        const taskName = `${title.toLowerCase()}-${simpleHash(workflowKey)}-${index}-${timestamp}`;
        tasks[taskName] = {
          status: groupLangs[0]?.translation?.status || 'not started',
          name: taskName,
          timestamp,
          workflowName,
          workflow,
          langs: groupLangs,
          urlPaths: group.urlPaths,
          source: group.source,
        };
      }
    });
  });

  return tasks;
}

function sumTaskStatus(workflowTasks, statusKey) {
  return workflowTasks.reduce((sum, task) => sum + (task.status[statusKey] || 0), 0);
}

function pageAssetsFromTaskLangs(task) {
  for (const lang of task.langs) {
    const pageAssets = lang.translation?.workflowTasks?.[task.name]?.pageAssets;
    if (pageAssets && Object.keys(pageAssets).length > 0) {
      return pageAssets;
    }
  }
  return undefined;
}

function aggregateWorkflowStatus(lang) {
  const workflowTasks = Object.values(lang.translation.workflowTasks);

  lang.translation.sent = sumTaskStatus(workflowTasks, 'sent');
  lang.translation.error = sumTaskStatus(workflowTasks, 'error');
  lang.translation.translated = sumTaskStatus(workflowTasks, 'translated');
  lang.translation.status = determineStatus(lang.translation);
}

function updateLangTask(task, langs) {
  langs.forEach((lang) => {
    // Workflow task structure is now pre-populated, just update the status
    const workflowTask = lang.translation.workflowTasks[task.name];
    workflowTask.status.sent = task.sent || 0;
    workflowTask.status.error = task.error || 0;
    workflowTask.status.translated = task.translated || 0;
    workflowTask.status.status = task.status || 'not started';
    if (task.pageAssets) {
      workflowTask.pageAssets = task.pageAssets;
    }
    // Aggregate the overall status
    aggregateWorkflowStatus(lang);
  });
}

function addTaskAssets(service, task, items, actions) {
  const conf = { ...service, token, task, items };
  const assetActions = { ...actions, updateLangTask };
  return addAssets(conf, assetActions);
}

async function createNewTask(service, task) {
  const { origin, clientid } = service;
  const result = await createTask({ origin, clientid, token, task, service });
  return { ...result, ...task, status: 'draft' };
}

async function sendMultimodalTask(service, suppliedTask, urls, actions, { org, site } = {}) {
  const { sendMessage, saveState } = actions;
  const { origin, clientid } = service;
  const targetLocales = suppliedTask.langs.map((lang) => lang.code);
  const localesString = targetLocales.join(', ');
  const taskUrls = suppliedTask.urlPaths
    ? urls.filter((url) => suppliedTask.urlPaths.includes(url.suppliedPath))
    : urls;
  const task = await buildTaskWithCampaignBrief(suppliedTask, targetLocales, { org, site });

  if (task.status === 'not started' || task.status === 'draft' || task.status === 'uploading') {
    sendMessage({ text: `Sending multimodal task: ${localesString}.` });
    task.status = 'uploading';
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });

    const logRequest = shouldLogGLaaSRequests() ? logMultimodalRequest : undefined;
    logRequest?.('translate-all-send', {
      taskName: task.name,
      workflow: task.workflow,
      targetLocales,
      pages: taskUrls.map((u) => u.suppliedPath),
      glaasOrigin: origin,
    });

    const allAssets = [];
    const videoPages = [];
    const videoErrors = [];
    const resolveVideos = createVideoResolver();
    const pageAssets = {};
    const urlsWithContent = taskUrls.filter((url) => url.content);
    for (const url of urlsWithContent) {
      const uploaded = await uploadMultimodalPageAssets({
        origin,
        clientid,
        token,
        htmlAssetName: getGlaasFilename(url.daBasePath),
        htmlContent: url.content,
        targetLocales,
        logRequest,
        aemHref: url.aemHref,
        translationMetadata: url.translationMetadata,
        languageContext: url.languageContext,
        imageSelections: url.imageSelections,
        resolveVideos,
        org,
        site,
      });
      if (uploaded.error) {
        sendMessage({ text: `Multimodal upload failed: ${uploaded.error}`, type: 'error' });
        task.error = (task.error || 0) + 1;
        updateLangTask(task, task.langs);
        await saveState(undefined, { waitForSave: true });
        return videoErrors;
      }
      allAssets.push(...uploaded.assets);
      videoPages.push(uploaded.videoPage);
      videoErrors.push(...uploaded.videoErrors);
      pageAssets[url.suppliedPath] = {
        daBasePath: url.daBasePath,
        ...uploaded.pageAsset,
      };
    }
    task.pageAssets = pageAssets;
    const videoPayload = buildMultimodalVideoAssets({ pages: videoPages, targetLocales });
    const videoMapping = videoPayload.mapping;
    Object.values(pageAssets).forEach((page) => {
      page.videos = videoPayload.assets
        .filter((asset) => asset.parentAsset === page.htmlGlaasName)
        .map((asset) => ({ glaasName: asset.name, ...videoMapping[asset.name] }));
    });

    const created = await createMultimodalTask({
      origin,
      clientid,
      token,
      task: {
        ...task,
        targetLocales,
        assets: [...allAssets, ...videoPayload.assets],
      },
      service,
      logRequest,
    });
    if (created.error) {
      sendMessage({ text: `Error creating multimodal task for: ${localesString}.`, type: 'error' });
      task.error = (task.error || 0) + 1;
      updateLangTask(task, task.langs);
      await saveState(undefined, { waitForSave: true });
      return videoErrors;
    }

    task.sent = taskUrls.length;
    task.status = 'created';
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });
    await prepareTargetPreview(task, taskUrls, service);
    sendMessage();
    return videoErrors;
  } else if (task.status === 'uploaded') {
    task.status = 'created';
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });
    sendMessage();
  }
  return [];
}

async function sendTask(service, suppliedTask, urls, actions, { org, site } = {}) {
  if (suppliedTask.workflowName === 'MULTIMODAL') {
    return sendMultimodalTask(service, suppliedTask, urls, actions, { org, site });
  }

  const { sendMessage, saveState } = actions;

  const targetLocales = suppliedTask.langs.map((lang) => lang.code);
  const localesString = targetLocales.join(', ');

  // Filter content from original urls array using task.urlPaths
  const taskUrls = suppliedTask.urlPaths
    ? urls.filter((url) => suppliedTask.urlPaths.includes(url.suppliedPath))
    : urls;

  let task = await buildTaskWithCampaignBrief(suppliedTask, targetLocales, { org, site });

  // Only create a task if it has not been started
  if (task.status === 'not started') {
    sendMessage({ text: `Creating task for: ${localesString}.` });
    task = await createNewTask(service, task);
    if (task.error) {
      const text = `Error creating task for: ${localesString}.`;
      sendMessage({ text, type: 'error' });
      return [];
    }
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });
  }

  // Only add assets if task is not uploaded
  if (task.status === 'draft' || task.status === 'uploading') {
    sendMessage({ text: `Uploading items for: ${localesString}.` });
    task.status = 'uploading';
    updateLangTask(task, task.langs);
    await addTaskAssets(service, task, taskUrls, actions);
    await prepareTargetPreview(task, taskUrls, service);
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });
  }

  // Only wrap up task if everything is uploaded
  if (task.status === 'uploaded') {
    sendMessage({ text: `Updating task for: ${localesString}.` });
    await updateStatus(service, token, task);
    updateLangTask(task, task.langs);
    await saveState(undefined, { waitForSave: true });
    sendMessage();
  }
  return [];
}

async function fetchTaskSubtasks({
  service, glaasToken, taskConfig, task, langs, pageAssets, statusOptions,
}) {
  return task.workflowName === 'MULTIMODAL'
    ? getMultimodalV2TaskStatus({
      service,
      token: glaasToken,
      task: taskConfig,
      langs,
      pageAssets,
      statusOptions,
    })
    : getTask({
      ...taskConfig, token: glaasToken, service, signal: statusOptions?.signal,
    });
}

async function recreateTaskAndFetchSubtasks({
  service,
  glaasToken,
  taskConfig,
  task,
  langs,
  urls,
  actions,
  org,
  site,
  workflowMeta,
  statusOptions,
}) {
  const taskUrls = task.urlPaths
    ? urls.filter((url) => task.urlPaths.includes(url.suppliedPath))
    : urls;

  const tempTask = {
    name: task.name,
    workflow: task.workflow,
    workflowName: task.workflowName,
    status: workflowMeta?.status?.status,
    businessUnit: workflowMeta?.businessUnit,
    reviewerResync: workflowMeta?.reviewerResync,
    campaign: workflowMeta?.campaign,
    langs: task.langs,
    urlPaths: task.urlPaths,
  };

  await sendTask(service, tempTask, taskUrls, actions, { org, site });
  return fetchTaskSubtasks({
    service,
    glaasToken,
    taskConfig,
    task,
    langs,
    pageAssets: pageAssetsFromTaskLangs(task),
    statusOptions,
  });
}

// Business unit determination logic for GLaaS Transcreation Style Guide
const getBusinessUnit = (siteName) => {
  if (siteName && siteName.includes('bacom')) {
    return 'Digital Experience';
  }
  return 'Digital Media';
};

const REVIEWER_RESYNC_OPTION_KEY = 'translation.service.custom.option.Reviewer Resync';
const CAMPAIGN_OPTION_KEY = 'translation.service.custom.option.Campaign';

function isReviewerResync(options) {
  const value = options?.[REVIEWER_RESYNC_OPTION_KEY];
  return value === true || value === 'true';
}

// Empty/unset means no campaign brief should be looked up or attached.
function getCampaignOption(options) {
  const value = options?.[CAMPAIGN_OPTION_KEY];
  return typeof value === 'string' ? value.trim() : '';
}

function initializeLanguageWorkflowTasks(tasks) {
  Object.values(tasks).forEach((task) => {
    task.langs.forEach((lang) => {
      if (!lang.translation) {
        lang.translation = {};
      }
      if (!lang.translation.workflowTasks) {
        lang.translation.workflowTasks = {};
      }

      lang.translation.workflowTasks[task.name] = {
        workflow: task.workflow,
        workflowName: task.workflowName,
        businessUnit: task.businessUnit,
        reviewerResync: task.reviewerResync,
        campaign: task.campaign,
        name: task.name,
        urls: task.urlPaths || [],
        source: task.source,
        status: {
          sent: 0,
          error: 0,
          translated: 0,
          status: 'not started',
        },
      };
    });
  });
  return tasks;
}

async function getTasks(org, site, title, langs, urls, timestamp, options) {
  const config = await fetchConfig(org, site);
  // Extract just the URL paths for grouping logic
  const urlPaths = urls.map((url) => (typeof url === 'object' ? url.suppliedPath : url));
  // groupUrlsByWorkflow works with simple path strings
  const workflowGroups = groupUrlsByWorkflow(urlPaths, langs, config);
  const tasks = workflowGroups2tasks(title, workflowGroups, langs, timestamp);
  // Mark tasks as a reviewer resync (resend) before persisting workflow task state
  const reviewerResync = isReviewerResync(options);
  const campaign = getCampaignOption(options);
  Object.values(tasks).forEach((task) => {
    task.reviewerResync = reviewerResync;
    task.campaign = campaign;
  });
  // Pre-populate workflow task structure for each language
  initializeLanguageWorkflowTasks(tasks);
  // Add business unit to each task
  const businessUnit = getBusinessUnit(site);
  Object.values(tasks).forEach((task) => {
    task.businessUnit = businessUnit;
  });

  return tasks;
}

export async function sendAllLanguages({
  org, site, title, service, langs, langsWithUrls, urls, actions, options,
}) {
  const timestamp = Date.now();
  const tasks = await getTasks(org, site, title, langs, urls, timestamp, options);
  const sourceGroups = groupLangsWithUrlsBySource(langsWithUrls);
  const metadataGroups = sourceGroups.size ? [...sourceGroups.values()] : [{ langs, urls }];
  await Promise.all(metadataGroups.map(
    (group) => addTranslationMetadata(org, site, group.langs, group.urls),
  ));
  const videoErrors = [];
  const submissionErrors = [];
  const taskActions = {
    ...actions,
    sendMessage: (message) => {
      if (message?.type === 'error') submissionErrors.push(message.text);
      actions.sendMessage(message);
    },
  };
  for (const key of Object.keys(tasks)) {
    const task = tasks[key];
    const taskUrls = sourceGroups.get(normalizeSource(task.source))?.urls ?? urls;
    const errors = await sendTask(service, task, taskUrls, taskActions, { org, site });
    videoErrors.push(...errors);
  }
  if (videoErrors.length) {
    const failures = [...new Map(videoErrors.map((error) => [error.url, error])).values()];
    const warningText = `Could not resolve ${failures.length} selected video(s); they were skipped. ${
      failures.map(({ url, error }) => `${url}: ${error}`).join('; ')
    }`;
    actions.sendMessage({
      text: `${submissionErrors.length ? `${submissionErrors.join(' ')} ` : ''}${warningText}`,
      type: submissionErrors.length ? 'error' : 'warning',
    });
    const { showToast } = await import('../../../../../nx2/blocks/shared/toast/toast.js');
    showToast({ text: warningText, variant: 'warning', timeout: null, maxWidth: '42rem' });
  }
}

export async function getStatusAll({
  org, site, service, langs, langsWithUrls, urls, actions, signal: callerSignal,
}) {
  const baseConf = { ...service, token };
  const { sendMessage, saveState } = actions;
  const sourceGroups = groupLangsWithUrlsBySource(langsWithUrls);

  normalizeAllLanguages(langs, urls);
  const incompleteLangs = langs.filter((lang) => {
    const langStatus = lang?.translation?.status;
    const hasVideos = Object.values(lang.translation?.workflowTasks ?? {}).some((task) => (
      Object.values(task.pageAssets ?? {}).some((page) => page.videos?.length)
    ));
    return !['translated', 'complete', 'cancelled'].includes(langStatus)
      || (langStatus === 'translated' && hasVideos);
  });
  const statusTasks = Object.values(langs2Tasks(incompleteLangs));
  let videoMessage;
  let videoError;
  try {
    videoMessage = await deliverVideos({
      service,
      token: baseConf.token,
      langs,
      signal: callerSignal,
      onProgress: sendMessage,
      saveState: () => saveState(undefined, { waitForSave: true }),
    });
  } catch (error) {
    callerSignal?.throwIfAborted();
    videoError = error;
  }
  const incompleteTasks = statusTasks.map((task) => ({
    ...task,
    langs: task.langs.filter((lang) => {
      const workflowTask = lang.translation.workflowTasks[task.name];
      if (!hasPendingVideoCaptions(workflowTask, lang.code)) return true;
      if (workflowTask.status.status !== 'complete') {
        workflowTask.status.translated = 0;
        if (workflowTask.status.status === 'translated') workflowTask.status.status = 'created';
        aggregateWorkflowStatus(lang);
      }
      return false;
    }),
  })).filter((task) => task.langs.length);
  if (incompleteTasks.length === 0) {
    if (langs.some((lang) => Object.values(lang.translation?.workflowTasks ?? {}).some((task) => (
      Object.values(task.pageAssets ?? {}).some((page) => page.videos?.length)
    )))) await saveState(undefined, { waitForSave: true });
    if (videoError) return { message: { type: 'error', text: videoError.message } };
    sendMessage(videoMessage || { text: 'All languages translated, complete or canceled.' });
    return videoMessage ? { message: videoMessage } : undefined;
  }

  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(callerSignal.reason);
  callerSignal?.addEventListener('abort', cancel, { once: true });
  if (callerSignal?.aborted) cancel();
  let rateLimitedUntil;
  const errors = new Map();
  const progress = new Map();
  const reportProgress = (task, update) => {
    signal.throwIfAborted();
    progress.set(task, { ...update, pausedUntil: Date.now() + update.waitMs });
    const counts = [...progress.values()];
    const done = counts.reduce((sum, item) => sum + item.done, 0);
    const total = counts.reduce((sum, item) => sum + item.total, 0);
    const waitMs = Math.max(0, ...counts.map((item) => item.pausedUntil - Date.now()));
    const pause = waitMs > 0 ? `GLaaS rate limited; retrying in ${Math.ceil(waitMs / 1000)}s. ` : '';
    sendMessage({ text: `${pause}Checking GLaaS assets: ${done}/${total}.` });
  };
  const onRateLimit = ({ waitMs }) => {
    signal.throwIfAborted();
    rateLimitedUntil = Date.now() + waitMs;
    controller.abort();
  };
  const errorKey = (task, code) => JSON.stringify([task.workflow, task.name, code]);
  const applySubtask = (task, subtask) => {
    signal.throwIfAborted();
    const key = errorKey(task, subtask.targetLocale);
    const subtaskLang = task.langs.find((lang) => lang.code === subtask.targetLocale);
    if (subtask.error) {
      errors.set(key, {
        text: `Could not check GLaaS status for ${subtask.targetLocale}: ${subtask.error}`,
      });
    } else if (subtaskLang?.translation?.workflowTasks?.[task.name]) {
      errors.delete(key);
      const workflowTask = subtaskLang.translation.workflowTasks[task.name];
      const workflowStatus = workflowTask.status;
      if (subtask.status === 'FAILED') {
        workflowStatus.status = 'failed';
      } else if (subtask.status === 'CANCEL_REQUESTED' || subtask.status === 'CANCELLED') {
        workflowStatus.status = 'cancelled';
      } else {
        const completed = subtask.assets.filter((asset) => asset.status === 'COMPLETED');
        const translated = workflowTask.workflowName === 'MULTIMODAL'
          ? countMultimodalTranslatedPages(workflowTask.pageAssets, subtask.assets, workflowTask)
          : completed.length;
        workflowStatus.translated = translated;
        if (translated < workflowStatus.sent && workflowStatus.status === 'translated') {
          workflowStatus.status = 'created';
        }
        if (workflowStatus.sent !== 0 && workflowStatus.status !== 'complete'
          && translated === workflowStatus.sent) {
          workflowStatus.status = 'translated';
          if (subtaskLang.translation.status === 'error') {
            subtaskLang.translation.status = 'translated';
          }
        }
      }
      aggregateWorkflowStatus(subtaskLang);
    }
  };
  const getStatusOptions = (task) => ({
    onProgress: (update) => reportProgress(task, update),
    onRateLimit,
    onLanguage: (subtask) => applySubtask(task, subtask),
    signal,
  });
  const fetchStatuses = async (tasks) => {
    const settled = await Promise.allSettled(tasks.map((task) => getMultimodalV2TaskStatus({
      service,
      token: baseConf.token,
      task,
      langs: task.langs,
      pageAssets: pageAssetsFromTaskLangs(task),
      statusOptions: getStatusOptions(task),
    })));
    const failed = settled.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    return new Map(tasks.map((task, index) => [task, settled[index].value]));
  };
  const checkTask = async (task, prefetched) => {
    signal.throwIfAborted();
    const targetLocales = task.langs.map((lang) => lang.code);
    const localesString = targetLocales.join(', ');
    if (task.workflowName !== 'MULTIMODAL') {
      sendMessage({ text: `Getting status for ${localesString}` });
    }
    const statusOptions = getStatusOptions(task);

    const taskConfig = {
      ...baseConf,
      name: task.name,
      workflow: task.workflow,
      targetLocales,
    };

    const workflowMeta = task.langs[0]?.translation?.workflowTasks?.[task.name];
    const taskPageAssets = pageAssetsFromTaskLangs(task);
    let subtasks = prefetched.get(task) || await fetchTaskSubtasks({
      service,
      glaasToken: baseConf.token,
      taskConfig,
      task,
      langs: task.langs,
      pageAssets: taskPageAssets,
      statusOptions,
    });
    if (subtasks.status === 404) {
      const taskUrls = sourceGroups.get(normalizeSource(task.source))?.urls ?? urls;
      subtasks = await recreateTaskAndFetchSubtasks({
        service,
        glaasToken: baseConf.token,
        taskConfig,
        task,
        langs: task.langs,
        urls: taskUrls,
        actions,
        org,
        site,
        workflowMeta,
        statusOptions,
      });
    }

    if (subtasks.error || !Array.isArray(subtasks.json)) {
      errors.set(errorKey(task, localesString), {
        text: `Could not check GLaaS status for ${localesString}: ${subtasks.error || `HTTP ${subtasks.status}`}.`,
      });
      return;
    }
    for (const subtask of subtasks.json) {
      applySubtask(task, subtask);
    }
  };
  try {
    const multimodalTasks = incompleteTasks.filter((task) => task.workflowName === 'MULTIMODAL');
    const prefetched = await fetchStatuses(multimodalTasks);
    for (const task of incompleteTasks) {
      await checkTask(task, prefetched);
    }
    signal.throwIfAborted();
    if (incompleteLangs.some((lang) => lang.translation?.workflowTasks)) {
      await saveState(undefined, { waitForSave: true });
    }
    if (errors.size) throw new Error([videoError?.message, ...[...errors.values()].map(({ text }) => text)].filter(Boolean).join(' '));
    if (videoError) return { message: { type: 'error', text: videoError.message } };
    sendMessage();
    return videoMessage ? { message: videoMessage } : undefined;
  } catch (error) {
    if (rateLimitedUntil !== undefined && !callerSignal?.aborted) {
      await saveState(undefined, { waitForSave: true });
      callerSignal?.throwIfAborted();
      if (errors.size) throw new Error([videoError?.message, ...[...errors.values()].map(({ text }) => text)].filter(Boolean).join(' '));
      if (videoError) {
        return {
          message: {
            type: 'error',
            text: `${videoError.message} GLaaS rate limit (HTTP 429). Use Get Status again after ${new Date(rateLimitedUntil).toLocaleString()}.`,
          },
        };
      }
      return {
        message: {
          type: 'warning',
          text: `GLaaS rate limit (HTTP 429). Use Get Status again after ${new Date(rateLimitedUntil).toLocaleString()}.`,
        },
      };
    }
    throw error;
  } finally {
    callerSignal?.removeEventListener('abort', cancel);
  }
}

export async function saveItems({
  org,
  site,
  service,
  lang,
  urls,
  behavior,
  saveFn,
  sendMessage,
}) {
  normalizeLegacyStructure(lang, urls);

  const { translation, code } = lang;

  // Create a map of URL path to task for efficient lookup
  const urlToTaskMap = new Map();
  Object.values(translation.workflowTasks).forEach((workflowTask) => {
    workflowTask.urls.forEach((urlPath) => {
      urlToTaskMap.set(urlPath, {
        name: workflowTask.name,
        workflow: workflowTask.workflow,
        workflowName: workflowTask.workflowName,
        pageAssets: workflowTask.pageAssets,
      });
    });
  });

  // Verify all URLs have matching tasks
  const missingUrls = urls.filter((url) => !urlToTaskMap.has(url.suppliedPath));
  if (missingUrls.length > 0) {
    throw new Error(`No matching tasks found for URLs: ${missingUrls.map((u) => u.suppliedPath).join(', ')}`);
  }

  const logRequest = shouldLogGLaaSRequests() ? logMultimodalRequest : undefined;
  const multimodal = urls.some((url) => urlToTaskMap.get(url.suppliedPath).workflowName === 'MULTIMODAL');
  const totalAssets = urls.reduce((total, url) => {
    const task = urlToTaskMap.get(url.suppliedPath);
    const images = task.workflowName === 'MULTIMODAL'
      ? task.pageAssets?.[url.suppliedPath]?.images?.length || 0 : 0;
    return total + images + 1;
  }, 0);
  let processedAssets = 0;
  const reportProgress = () => {
    if (multimodal) {
      sendMessage?.({
        text: `Saving assets for ${lang.name || code}: ${processedAssets}/${totalAssets}.`,
      });
    }
  };
  const advanceProgress = () => {
    processedAssets += 1;
    reportProgress();
  };

  const downloadAndSave = async (url) => {
    const task = urlToTaskMap.get(url.suppliedPath);
    const glaasPath = getGlaasFilename(url.daBasePath);
    let text;

    if (task.workflowName === 'MULTIMODAL') {
      const pageAsset = task.pageAssets?.[url.suppliedPath];
      if (!pageAsset) {
        throw new Error(
          `Multimodal pageAssets missing for ${url.suppliedPath}. Re-send the translation task.`,
        );
      }
      const prepared = await prepareMultimodalPageForSave({
        service,
        token,
        task: { ...task, code },
        org,
        site,
        langCode: code,
        pageAsset,
        htmlAssetName: glaasPath,
        logRequest,
        onWarning: sendMessage,
        onImageProcessed: advanceProgress,
      });
      if (prepared.error) {
        const status = prepared.status ? ` (HTTP ${prepared.status})` : '';
        const asset = prepared.assetName || glaasPath;
        throw new Error(`${prepared.error}${status}\nAsset: ${asset}\nGLaaS task: ${task.name}\n`);
      }
      text = prepared.text;
    } else {
      text = await downloadAsset(service, token, { ...task, code }, glaasPath);
    }

    if (text?.error) throw new Error(text.error);

    // Use the path to determine if this should be treated as a JSON file.
    const fileType = url.daBasePath.includes('.json') ? 'json' : undefined;

    url.sourceContent = await removeDnt(text, org, site, { fileType, stripLocSelections: true });
    url.normalizeImages = normalizeImages; // read by mergeCopy - GLaaS-only

    const overwrite = behavior === 'overwrite' || url.hasExt;
    if (overwrite && url.ext === 'html' && fileType !== 'json') {
      const preserved = await preserveTranslatedImagesForOverwrite({
        html: url.sourceContent,
        destination: url.destination,
      });
      if (preserved.error) {
        delete url.sourceContent;
        url.status = 'error';
        url.error = preserved.error;
        sendMessage?.({ text: preserved.error, type: 'error' });
        return;
      }
      url.sourceContent = preserved.text;
    }

    await saveFn(url);
    if (url.status === 'success') advanceProgress();
  };

  const downloadCallback = async (url) => {
    try {
      await downloadAndSave(url);
    } catch (error) {
      delete url.sourceContent;
      url.status = 'error';
      url.error = error?.message || String(error);
      sendMessage?.({
        text: `Error saving ${lang.name || code} (${url.suppliedPath}): ${url.error}`,
        type: 'error',
      });
    }
  };

  reportProgress();
  return downloadQueue(urls, downloadCallback, 5, { minIntervalMs: GLAAS_DOWNLOAD_INTERVAL_MS });
}

async function canCancelLang({ lang }) {
  // Only allow cancel if there is a translation object made
  return !!lang.translation;
}

export async function cancelTranslation({ service, lang, sendMessage }) {
  normalizeLegacyStructure(lang);

  if (!canCancelLang({ lang })) {
    sendMessage({ text: `Skipping ${lang.name}. No translation information.` });
    return { ok: true, skipped: true };
  }

  const { code } = lang;
  // As a service provider, you need to say what will be canceled
  if (lang.translation?.workflowTasks) {
    const cancelResults = await Promise.all(
      Object.values(lang.translation.workflowTasks)
        .map(async (workflowTask) => {
          const taskName = workflowTask.name;
          const taskWorkflow = workflowTask.workflow;
          sendMessage({ text: `Canceling task ${taskName} for ${lang.name}.` });
          return updateStatus(
            service,
            token,
            { name: taskName, workflow: taskWorkflow, targetLocales: [code] },
            'CANCELLED',
          );
        }),
    );
    const ok = cancelResults.every((result) => result?.ok);
    if (!ok) {
      sendMessage({
        text: `GLaaS did not accept cancel for ${lang.name} (task may not be in a cancelable state).`,
        type: 'error',
      });
    }
    return { ok };
  }
  sendMessage({ text: `No tasks found to cancel for ${lang.name}.` });
  return { ok: true };
}
