import { addDnt, removeDnt } from '../../dnt/dnt.js';
import downloadQueue from '../../utils/downloadQueue.js';
import fetchWithRetry from '../../utils/fetchWithRetry.js';
import {
  BASE_OPTS, resolveOrigin, getToken, onUnauthorized, isConnected, connect as establishConnection,
} from './auth.js';

export const requiredKeys = ['origin', 'projectId'];

export const requiredCredentialKeys = ['userIdentifier', 'userSecret'];

export const dnt = { addDnt };

export { isConnected };

/**
 * Authenticates with Smartling via da-etc, surfacing an error message if it
 * fails.
 * @param {Object} service - The service configuration.
 * @param {Function} [sendMessage] - Callback to surface an error message
 *  to the user if authentication fails.
 * @returns {Promise<boolean>} Whether authentication succeeded.
 */
export async function connect(service, sendMessage) {
  const connected = await establishConnection(service);
  if (!connected) sendMessage?.({ text: 'Connection to Smartling failed.', type: 'error' });
  return connected;
}

/**
 * Looks up the Smartling account that owns a project. Used only as a
 * fallback for connectors still configured with a `projectId` but no
 * `accountUid` (see {@link resolveAccountUid}), since Smartling has no
 * "list projects for the current user" endpoint - enumerating every
 * project requires an `accountUid`, which this discovers via the
 * single-project endpoint for whichever `projectId` is configured.
 * @param {string} endpoint - The resolved Smartling API origin.
 * @param {string} projectId - The Smartling project id to look up.
 * @param {Object} opts - Fetch options, including the Authorization header.
 * @returns {Promise<string|null>} The owning `accountUid`, or null if the
 *  project is missing, inaccessible, or the request otherwise fails.
 */
async function fetchAccountUid(endpoint, projectId, opts) {
  const url = `${endpoint}/projects-api/v2/projects/${projectId}`;
  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) return null;
  const { response } = await resp.json();
  return response?.data?.accountUid || null;
}

/**
 * Resolves the Smartling `accountUid` to use for account-scoped lookups
 * (listing projects, listing workflows). Prefers the `accountUid` config
 * value directly. `projectId` is deprecated for this purpose (it requires
 * an extra lookup to discover the owning account) but is still supported
 * as a fallback so existing connector instances that only have `projectId`
 * configured keep working until they're migrated to `accountUid`.
 * @param {Object} service - The flattened per-environment service config.
 * @param {string} endpoint - The resolved Smartling API origin.
 * @returns {Promise<string|null>} The `accountUid`, or null if neither
 *  `accountUid` nor `projectId` is configured, or if `projectId` can't be
 *  looked up (e.g. it's since been deleted or the account no longer has
 *  access to it).
 */
async function resolveAccountUid(service, endpoint) {
  const {
    org, site, env, accountUid, projectId,
  } = service;
  if (accountUid) return accountUid;
  if (!projectId) return null;

  const opts = { headers: { Authorization: `Bearer ${await getToken(org, site, env)}` } };
  return fetchAccountUid(endpoint, projectId, opts);
}

const PROJECTS_PAGE_SIZE = 500;
const PROJECTS_MAX_PAGES = 20;
const WORKFLOWS_LIMIT = 500;

/**
 * Walks offset-paginated project pages until `totalCount` is reached.
 * @param {Object} params
 * @param {(offset: number) => Promise<{items?: Object[], totalCount?: number,
 *  error?: number}>} params.fetchPage - Fetches one page at the given offset.
 * @param {number} [params.page] - Zero-based page index.
 * @param {Object[]} [params.collected] - Items gathered from prior pages.
 * @returns {Promise<{items: Object[], incomplete: boolean}>} All items gathered, and
 *  whether a page failed or the page cap was hit before the end was reached.
 */
async function collectProjectPages({ fetchPage, page = 0, collected = [] }) {
  const result = await fetchPage(collected.length);
  if (result.error) return { items: collected, incomplete: true };

  const items = [...collected, ...result.items];
  const done = !result.items.length || (Number.isFinite(result.totalCount)
    ? items.length >= result.totalCount
    : result.items.length < PROJECTS_PAGE_SIZE);
  if (done) return { items, incomplete: false };
  if (page + 1 >= PROJECTS_MAX_PAGES) return { items, incomplete: true };
  return collectProjectPages({ fetchPage, page: page + 1, collected: items });
}

/**
 * Lists every non-archived Smartling project available to the configured
 * account, for populating the `projectId` {@link serviceOptions} entry
 * instead of requiring it to be hand-typed into the site's config sheet.
 * Pages through the full account listing.
 * @param {Object} service - The flattened per-environment service config.
 * @returns {Promise<{items: {projectId: string, projectName: string}[],
 *  incomplete: boolean}>} Enabled projects, flagged `incomplete` if a page failed
 *  or the page cap was hit. `items` is empty if the account can't be resolved
 *  (see {@link resolveAccountUid}).
 */
export async function listProjects(service) {
  const { org, site, env, origin } = service;
  const endpoint = resolveOrigin(origin, org, site);

  const accountUid = await resolveAccountUid(service, endpoint);
  if (!accountUid) return { items: [], incomplete: false };

  const baseUrl = `${endpoint}/accounts-api/v2/accounts/${accountUid}/projects`;
  const opts = { headers: { Authorization: `Bearer ${await getToken(org, site, env)}` } };
  const fetchPage = async (offset) => {
    const url = `${baseUrl}?offset=${offset}&limit=${PROJECTS_PAGE_SIZE}`;
    const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
    if (!resp.ok) return { error: resp.status };
    const { response } = await resp.json();
    return { items: response?.data?.items || [], totalCount: response?.data?.totalCount };
  };

  const { items, incomplete } = await collectProjectPages({ fetchPage });
  const projects = items
    .filter((project) => !project.archived)
    .map((project) => ({ projectId: project.projectId, projectName: project.projectName }));
  return { items: projects, incomplete };
}

/**
 * Runs one workflow search against the account-scoped workflows endpoint.
 * @param {Object} params
 * @param {Object} params.service - The flattened per-environment service config.
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.accountUid - The account to search.
 * @param {Object} params.filter - A `UserWorkflowFilterCommand` request body.
 * @returns {Promise<{items: Object[], incomplete: boolean}|{error: string}>} The
 *  matching workflows, flagged `incomplete` when the result was truncated.
 */
async function searchWorkflows({
  service, endpoint, accountUid, filter,
}) {
  const { org, site, env } = service;
  const limit = filter.limit ?? WORKFLOWS_LIMIT;
  const url = `${endpoint}/workflows-api/v3/accounts/${accountUid}/workflows`;
  const opts = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken(org, site, env)}` },
    body: JSON.stringify({ ...filter, limit }),
  };
  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) return { error: `The workflow lookup failed (${resp.status}).` };

  const { response } = await resp.json();
  const items = response?.data?.items || [];
  const incomplete = items.length >= limit || response?.data?.totalCount > items.length;
  return { items, incomplete };
}

/**
 * Lists the Smartling workflows that can authorize a job in the selected
 * project, for populating the `workflowUid` {@link serviceOptions} entry.
 * A single search returns at most 500 workflows, so this merges a
 * project-scoped search with account-wide CUSTOM and LOCKED searches.
 * Workflows scoped to another project, or with no locale pairs (which can't
 * authorize a job), are excluded.
 * @param {Object} service - The flattened per-environment service config.
 * @returns {Promise<{items: {workflowUid: string, workflowName: string}[],
 *  incomplete: boolean}>} Usable workflows, flagged `incomplete` if any search
 *  failed or was truncated. `items` is empty if the account can't be resolved
 *  (see {@link resolveAccountUid}).
 */
export async function listWorkflows(service) {
  const { org, site, origin, projectId } = service;
  const endpoint = resolveOrigin(origin, org, site);

  const accountUid = await resolveAccountUid(service, endpoint);
  if (!accountUid) return { items: [], incomplete: false };

  const filters = [
    ...(projectId ? [{ projectId }] : []),
    { localePairManagementType: 'CUSTOM' },
    { localePairManagementType: 'LOCKED' },
  ];
  const results = await Promise.all(filters.map((filter) => searchWorkflows({
    service, endpoint, accountUid, filter,
  })));

  const byUid = new Map(results
    .flatMap((result) => result.items || [])
    .filter((workflow) => !workflow.projectId || workflow.projectId === projectId)
    .filter((workflow) => workflow.localePairs?.length)
    .map((workflow) => [workflow.workflowUid, {
      workflowUid: workflow.workflowUid,
      workflowName: workflow.workflowName,
    }]));
  const incomplete = results.some((result) => result.error || result.incomplete);
  return { items: [...byUid.values()], incomplete };
}

/**
 * Confirms a workflow covers every target locale before a job is created, so
 * auto-authorize can't leave locales the workflow doesn't handle unauthorized.
 * @param {Object} params
 * @param {Object} params.service - The flattened per-environment service config.
 * @param {string} params.workflowUid - The workflow selected for auto-authorize.
 * @param {{code: string}[]} params.langs - The languages being sent.
 * @returns {Promise<{error?: string}>} An `error` explaining why the workflow
 *  can't be used, or an empty object when it covers every locale.
 */
export async function checkWorkflowCoverage({ service, workflowUid, langs }) {
  const { org, site, origin } = service;
  const endpoint = resolveOrigin(origin, org, site);

  const accountUid = await resolveAccountUid(service, endpoint);
  if (!accountUid) return { error: 'Could not verify the Smartling workflow. The Smartling account could not be resolved.' };

  const filter = { workflowUids: [workflowUid], limit: 1 };
  const result = await searchWorkflows({
    service, endpoint, accountUid, filter,
  });
  if (result.error) return { error: `Could not verify the Smartling workflow. ${result.error}` };

  const workflow = result.items.find((item) => item.workflowUid === workflowUid);
  if (!workflow) return { error: `Smartling workflow ${workflowUid} was not found.` };

  const name = workflow.workflowName || workflowUid;
  if (!workflow.localePairs?.length) {
    return { error: `Smartling workflow "${name}" has no locale pairs and can't authorize jobs.` };
  }

  const covered = new Set(workflow.localePairs.flatMap((pair) => pair.targetLocaleIds || []));
  const missing = langs.map((lang) => lang.code).filter((code) => !covered.has(code));
  if (missing.length) {
    return { error: `Smartling workflow "${name}" doesn't cover: ${missing.join(', ')}.` };
  }
  return {};
}

/**
 * Service options the Options UI (`loc/views/options/options.js`) should render as a
 * live-populated select rather than a hand-typed value, sourced from this connector's
 * own API. Read generically - Options.js has no Smartling-specific knowledge; it just
 * looks for this optional export on whichever connector is active, calls `connect`, and
 * (once connected) each option's `fetch` to get its choices. A connector that needs no
 * dynamic service options simply omits this export.
 * @type {import('../../views/options/utils/utils.js').ServiceOption[]}
 */
export const serviceOptions = [
  {
    key: 'projectId',
    label: 'Project',
    fetch: async (service) => {
      const { items, incomplete } = await listProjects(service);
      return {
        items: items.map((project) => ({ value: project.projectId, label: project.projectName })),
        incomplete,
      };
    },
  },
  {
    key: 'autoAuthorize',
    label: 'Auto-authorize',
    fetch: async () => ([
      { value: 'no', label: 'Disabled' },
      { value: 'yes', label: 'Enabled' },
    ]),
  },
  {
    key: 'workflowUid',
    label: 'Workflow',
    dependsOn: ['projectId'],
    enabledWhen: (envConfig) => envConfig?.autoAuthorize === 'yes',
    fetch: async (service) => {
      const { items, incomplete } = await listWorkflows(service);
      return {
        items: [
          { value: '', label: 'Project default' },
          ...items.map((workflow) => ({
            value: workflow.workflowUid,
            label: workflow.workflowName,
          })),
        ],
        incomplete,
      };
    },
  },
];

/**
 * Extracts a human-readable message from Smartling's documented error
 * envelope. Per their Error Handling docs, every 4xx/5xx response on every
 * endpoint returns `{ response: { code, errors: [{ key, message,
 * details }] } }` - this reads the `errors` array rather than just the
 * top-level `code`, since `code` alone (e.g. `VALIDATION_ERROR`) doesn't
 * say what's actually wrong (e.g. an invalid target locale).
 * @param {Object} json - The parsed error response body.
 * @returns {string} The joined `message` from each reported error, or the
 *  response `code` if no `errors` array is present.
 */
function extractErrorMessage(json) {
  const errors = json?.response?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    return errors.map((error) => error.message).join('; ');
  }
  return json?.response?.code || 'Unknown error';
}

/**
 * Uploads every url to a Smartling batch, reporting an error message per
 * file that Smartling rejects (e.g. a locale mismatch) instead of only
 * counting it as not-accepted.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.env - The environment key (e.g. 'prod').
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.projectId - The Smartling project id.
 * @param {string} params.batchUid - The batch to upload files into.
 * @param {Object[]} params.langs - Target languages to authorize each file for.
 * @param {Object[]} params.urls - The urls to upload.
 * @param {Function} params.sendMessage - Callback to surface a status/error
 *  message to the user.
 * @returns {Promise<string[]>} Each file's Smartling response `code`
 *  (`'ACCEPTED'` on success).
 */
async function uploadFiles({
  org,
  site,
  env,
  endpoint,
  projectId,
  batchUid,
  langs,
  urls,
  sendMessage,
}) {
  const uploadUrl = `${endpoint}/job-batches-api/v2/projects/${projectId}/batches/${batchUid}/file`;

  const results = [];

  for (const url of urls) {
    const body = new FormData();
    const file = new Blob([url.content], { type: 'text/html' });

    body.append('file', file);
    body.append('fileUri', url.daBasePath);
    body.append('fileType', 'html');
    langs.forEach((lang) => {
      body.append('localeIdsToAuthorize[]', lang.code);
    });

    const opts = { method: 'POST', body, headers: { Authorization: `Bearer ${getToken(org, site, env)}` } };

    const resp = await fetchWithRetry(uploadUrl, opts, { onUnauthorized: onUnauthorized(opts) });
    const json = await resp.json();
    if (!resp.ok) {
      sendMessage({ text: `Upload failed for ${url.daBasePath}: ${extractErrorMessage(json)}`, type: 'error' });
    }
    results.push(json.response.code);
  }

  return results;
}

/**
 * Creates a Smartling translation job for the given target languages.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.env - The environment key (e.g. 'prod').
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.projectId - The Smartling project id.
 * @param {string} params.title - The project title, used to build the job name.
 * @param {Object[]} params.langs - Target languages; each `code` becomes a
 *  `targetLocaleId`.
 * @param {Function} params.sendMessage - Callback to surface a status/error
 *  message to the user.
 * @returns {Promise<string|null>} The new job's id, or null on failure.
 */
async function createJob({
  org, site, env, endpoint, projectId, title, langs, sendMessage,
}) {
  const timestamp = Date.now();
  const jobName = `${title}-${timestamp}`;
  const targetLocaleIds = langs.map((lang) => lang.code);

  const body = JSON.stringify({ jobName, targetLocaleIds });
  const opts = { ...BASE_OPTS, body };
  opts.headers = { ...BASE_OPTS.headers, Authorization: `Bearer ${getToken(org, site, env)}` };

  const url = `${endpoint}/jobs-api/v3/projects/${projectId}/jobs`;
  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) {
    const json = await resp.json();
    sendMessage({ text: `Job creation failed: ${extractErrorMessage(json)}`, type: 'error' });
    return null;
  }
  const json = await resp.json();
  const { translationJobUid: jobUid } = json.response.data;
  return jobUid;
}

/**
 * Creates a job batch for the uploaded files.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.env - The environment key (e.g. 'prod').
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.projectId - The Smartling project id.
 * @param {string} params.jobUid - The job to attach the batch to.
 * @param {Object[]} params.langs - Target languages; only read for their
 *  `code` when `autoAuthorize` and `workflowUid` are both set, to assign
 *  every target locale to that workflow.
 * @param {Object[]} params.urls - The urls that will be uploaded to this batch.
 * @param {boolean} params.autoAuthorize - Whether Smartling should immediately
 *  authorize the job for translation once the batch finishes processing,
 *  instead of requiring manual authorization in Smartling's dashboard.
 * @param {string} [params.workflowUid] - The workflow to authorize every
 *  target locale into. Ignored unless `autoAuthorize` is true; if omitted,
 *  Smartling authorizes into each locale's default workflow.
 * @param {Function} params.sendMessage - Callback to surface a status/error
 *  message to the user.
 * @returns {Promise<string|null>} The new batch's id, or null on failure.
 */
async function createBatch({
  org, site, env, endpoint, projectId, jobUid, langs, urls, autoAuthorize, workflowUid, sendMessage,
}) {
  const localeWorkflows = autoAuthorize && workflowUid
    ? langs.map((lang) => ({ targetLocaleId: lang.code, workflowUid }))
    : undefined;

  const body = JSON.stringify({
    authorize: autoAuthorize,
    translationJobUid: jobUid,
    fileUris: urls.map((url) => url.daBasePath),
    ...(localeWorkflows ? { localeWorkflows } : {}),
  });

  const opts = { ...BASE_OPTS, body };
  opts.headers = { ...BASE_OPTS.headers, Authorization: `Bearer ${getToken(org, site, env)}` };

  const url = `${endpoint}/job-batches-api/v2/projects/${projectId}/batches`;

  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) {
    const json = await resp.json();
    sendMessage({ text: `Batch creation failed: ${extractErrorMessage(json)}`, type: 'error' });
    return null;
  }
  const json = await resp.json();
  const { batchUid } = json.response.data;
  return batchUid;
}

/**
 * Downloads a single locale's translated file content.
 * @param {Object} opts - Fetch options, including the `Authorization`
 *  header.
 * @param {string} origin - The resolved Smartling API origin.
 * @param {string} projectId - The Smartling project id.
 * @param {Object} lang - The target language; reads `lang.code`.
 * @param {Object} url - The url to download; reads `url.daBasePath`.
 * @returns {Promise<string|null>} The file's translated content, or null
 *  on failure.
 */
async function downloadFile(opts, origin, projectId, lang, url) {
  const reqUrl = new URL(`${origin}/files-api/v2/projects/${projectId}/locales/${lang.code}/file`);
  reqUrl.searchParams.append('fileUri', url.daBasePath);

  const resp = await fetchWithRetry(reqUrl, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) return null;
  return resp.text();
}

/**
 * Downloads and saves every url's translated content for one target
 * language, reporting an error message per file that fails to download
 * instead of saving empty/incorrect content.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {Object} params.service - The service configuration.
 * @param {Object} params.lang - The target language being saved.
 * @param {Object[]} params.urls - The urls to download; mutated in place
 *  with `sourceContent` and `status` (`'error'` on a failed download,
 *  otherwise set by `saveFn`).
 * @param {Function} params.saveFn - Callback to persist a downloaded
 *  url's content.
 * @param {Function} params.sendMessage - Callback to surface a status/
 *  error message to the user.
 * @returns {Promise<Object[]>} The urls, each mutated in place.
 */
export async function saveItems({
  org,
  site,
  service,
  lang,
  urls,
  saveFn,
  sendMessage,
}) {
  const { origin, projectId, env } = service;
  const endpoint = resolveOrigin(origin, org, site);

  const downloadCallback = async (url) => {
    // Built per-download (not hoisted) so a background token refresh mid-batch
    // is picked up instead of every download reusing whatever token was
    // current when saveItems started.
    const opts = {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${getToken(org, site, env)}`,
        'Content-Type': 'application/json',
      },
    };

    const text = await downloadFile(opts, endpoint, projectId, lang, url);

    if (text === null) {
      sendMessage({ text: `Download failed for ${url.daBasePath}.`, type: 'error' });
      url.status = 'error';
      return;
    }

    url.sourceContent = await removeDnt({ org, site, html: text, ext: url.ext });

    try {
      await saveFn(url);
    } catch {
      url.status = 'error';
    }
  };

  return downloadQueue(urls, downloadCallback);
}

/**
 * Sends a translation project's urls to Smartling for every target
 * language: creates a job, creates a batch (optionally auto-authorized),
 * then uploads all urls to it.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.title - The project title.
 * @param {Object} params.options - Project options; reads/mutates
 *  `options.service`.
 * @param {Object[]} params.langs - Target languages; mutated in place with
 *  `translation` status.
 * @param {Object[]} params.urls - The urls to translate.
 * @param {Object} params.actions - `{ sendMessage, saveState }` callbacks.
 * @returns {Promise<void>}
 */
export async function sendAllLanguages({
  org, site, title, options, langs, urls, actions,
}) {
  const { sendMessage, saveState } = actions;

  const { origin, projectId, autoAuthorize, workflowUid, env } = options.service;
  const endpoint = resolveOrigin(origin, org, site);

  if (autoAuthorize === 'yes' && workflowUid) {
    const service = { ...options.service, org, site };
    const { error } = await checkWorkflowCoverage({ service, workflowUid, langs });
    if (error) {
      sendMessage({ text: error, type: 'error' });
      return;
    }
  }

  sendMessage({ text: `Creating job in Smartling for: ${title}.` });
  const jobUid = await createJob({
    org, site, env, endpoint, projectId, title, langs, sendMessage,
  });
  if (!jobUid) {
    sendMessage({ text: `Job creation failed for: ${title}.`, type: 'error' });
    return;
  }

  // Presist to the state for future reference
  options.service.jobUid = { value: jobUid };

  // // Persist into the immediate config object - janktown, but ok for now
  // config[`${env}.jobUid`] = jobUid;

  sendMessage({ text: `Creating a batch in Smartling for: ${title}.` });
  const batchUid = await createBatch({
    org,
    site,
    env,
    endpoint,
    projectId,
    jobUid,
    langs,
    urls,
    autoAuthorize: autoAuthorize === 'yes',
    workflowUid,
    sendMessage,
  });
  if (!batchUid) {
    sendMessage({ text: `Batch creation failed for: ${title}.`, type: 'error' });
    return;
  }

  // Persist to the state for future reference
  options.service.batchUid = { value: batchUid };

  // // Persist into the immediate config object - janktown, but ok for now
  // config[`${env}.batchUid`] = batchUid;

  sendMessage({ text: `Uploading ${urls.length} items to Smartling for job: ${title}.` });
  const results = await uploadFiles({
    org,
    site,
    env,
    endpoint,
    projectId,
    batchUid,
    langs,
    urls,
    sendMessage,
  });
  const accepted = results.filter((result) => result === 'ACCEPTED').length;

  langs.forEach((lang) => {
    lang.translation ??= {};
    lang.translation.sent = accepted;
    lang.translation.status = accepted === urls.length ? 'created' : 'error';
    // Accepted files are already in the job; retrying would duplicate them in a new job.
    if (accepted > 0 && accepted < urls.length) lang.translation.submissionFailed = true;
  });

  await saveState({ options });
}

const PROCESS_POLL_INTERVAL_MS = 2000;
const MAX_PROCESS_POLL_ATTEMPTS = 30; // ~60s before giving up on an async process

function wait(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/**
 * Polls Smartling's job async-process endpoint until a submitted operation
 * reports a terminal `processState`. Used for the 202 case of
 * `removeLocaleFromJob`, whose removal isn't guaranteed complete until this
 * reports `COMPLETED`.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.env - The environment key (e.g. 'prod').
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.projectId - The Smartling project id.
 * @param {string} params.jobUid - The job the process belongs to.
 * @param {string} params.processUid - The process to poll.
 * @returns {Promise<string>} 'COMPLETED' or 'FAILED' as reported by
 *  Smartling, 'ERROR' if a poll request itself failed, or 'TIMEOUT' if the
 *  process didn't finish within `MAX_PROCESS_POLL_ATTEMPTS`.
 */
async function pollJobProcess({
  org, site, env, endpoint, projectId, jobUid, processUid,
}) {
  const url = `${endpoint}/jobs-api/v3/projects/${projectId}/jobs/${jobUid}/processes/${processUid}`;

  for (let attempt = 0; attempt < MAX_PROCESS_POLL_ATTEMPTS; attempt += 1) {
    const opts = { headers: { Authorization: `Bearer ${await getToken(org, site, env)}` } };
    // eslint-disable-next-line no-await-in-loop
    const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
    if (!resp.ok) return 'ERROR';
    // eslint-disable-next-line no-await-in-loop
    const json = await resp.json();
    const { processState } = json?.response?.data || {};
    if (processState === 'COMPLETED' || processState === 'FAILED') return processState;
    // eslint-disable-next-line no-await-in-loop
    await wait(PROCESS_POLL_INTERVAL_MS);
  }

  return 'TIMEOUT';
}

/**
 * Cancels a single target language by removing its locale from the shared
 * translation job (`removeLocaleFromJob`) - not Smartling's job-level
 * `cancelJob` endpoint, which would cancel every other language still
 * sharing that job, since `sendAllLanguages` sends every target language
 * as one job. Polls the returned process to completion when Smartling
 * responds 202 (async removal).
 * @param {Object} params
 * @param {Object} params.service - The service configuration; reads
 *  `org`/`site`/`env`/`origin`/`projectId`/`jobUid`.
 * @param {Object} params.lang - The language to cancel; mutated in place
 *  with `translation.status = 'cancelled'` on success.
 * @param {Function} params.sendMessage - Callback to surface a
 *  status/error message to the user.
 * @returns {Promise<{ok: boolean, skipped?: boolean}>} Whether the
 *  cancellation succeeded (or was skipped as a no-op).
 */
export async function cancelTranslation({ service, lang, sendMessage }) {
  if (!lang.translation || !service.jobUid?.value) {
    sendMessage({ text: `Skipping ${lang.name}. No translation information.` });
    return { ok: true, skipped: true };
  }

  const {
    org, site, env, origin, projectId, jobUid,
  } = service;
  const endpoint = resolveOrigin(origin, org, site);
  const translationJobUid = jobUid.value;

  sendMessage({ text: `Canceling ${lang.name}.` });

  const url = `${endpoint}/jobs-api/v3/projects/${projectId}/jobs/${translationJobUid}/locales/${lang.code}`;
  const opts = { method: 'DELETE', headers: { Authorization: `Bearer ${await getToken(org, site, env)}` } };

  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) {
    const json = await resp.json();
    sendMessage({ text: `Canceling ${lang.name} failed: ${extractErrorMessage(json)}`, type: 'error' });
    return { ok: false };
  }

  if (resp.status === 202) {
    const json = await resp.json();
    const { processUid } = json?.response?.data || {};

    if (!processUid) {
      lang.translation.cancelPending = true;
      sendMessage({ text: `Canceling ${lang.name}: Smartling accepted the request but returned no process id to track it. Status will update on the next check.`, type: 'warning' });
      return { ok: false };
    }

    const processState = await pollJobProcess({
      org, site, env, endpoint, projectId, jobUid: translationJobUid, processUid,
    });

    if (processState === 'FAILED') {
      sendMessage({ text: `Canceling ${lang.name} failed: Smartling reported the removal process failed.`, type: 'error' });
      return { ok: false };
    }

    if (processState !== 'COMPLETED') {
      lang.translation.cancelPending = true;
      const reason = processState === 'ERROR'
        ? 'could not check the cancellation progress'
        : 'did not finish in time';
      sendMessage({ text: `Canceling ${lang.name} ${reason}. Status will update on the next check.`, type: 'warning' });
      return { ok: false };
    }
  }

  delete lang.translation.cancelPending;
  lang.translation.status = 'cancelled';
  return { ok: true };
}

/**
 * Fetches Smartling's per-locale progress for a job.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {string} params.env - The environment key (e.g. 'prod').
 * @param {string} params.endpoint - The resolved Smartling API origin.
 * @param {string} params.projectId - The Smartling project id.
 * @param {string} params.jobUid - The job to check progress for.
 * @returns {Promise<Object[]|null>} Each locale's `{ targetLocaleId,
 *  percentComplete }`, or null on failure. `percentComplete` is reported
 *  as 100 when Smartling has no content at all for that locale in this
 *  job (its own `progress` field is `null`, not a 0% in-progress state) -
 *  matching the "No content for translation" status Smartling's dashboard
 *  shows for it.
 */
async function fetchJobProgress({
  org, site, env, endpoint, projectId, jobUid,
}) {
  const url = `${endpoint}/jobs-api/v3/projects/${projectId}/jobs/${jobUid}/progress`;
  const opts = { headers: { Authorization: `Bearer ${getToken(org, site, env)}` } };

  const resp = await fetchWithRetry(url, opts, { onUnauthorized: onUnauthorized(opts) });
  if (!resp.ok) return null;
  const { response } = await resp.json();
  const { contentProgressReport = [] } = response?.data || {};
  return contentProgressReport.map(({ targetLocaleId, progress }) => ({
    targetLocaleId,
    percentComplete: progress === null ? 100 : (progress?.percentComplete ?? 0),
  }));
}

/**
 * Refreshes translation status for every target language of a job via
 * Smartling's getJobProgress endpoint.
 * @param {Object} params
 * @param {string} params.org - The DA org.
 * @param {string} params.site - The DA site.
 * @param {Object} params.service - The service configuration; reads
 *  `jobUid.value` (set by `sendAllLanguages`).
 * @param {Object[]} params.langs - Target languages; mutated in place with
 *  `translation.status` ('translated' once Smartling reports 100% for
 *  that locale, otherwise Smartling's real progress percentage, e.g.
 *  '62% translated') and `translation.translated` (`urls.length` once
 *  translated, otherwise `0` - this endpoint reports one job-wide
 *  percentage per locale, not a per-file breakdown). A lang already at
 *  `'complete'` or `'cancelled'` is left untouched - both are terminal,
 *  and Smartling keeps reporting 100% indefinitely, which would otherwise
 *  look "newly finished" on every subsequent check. A lang with
 *  `translation.submissionFailed` is also left untouched: its job holds
 *  only some of the urls, so 100% progress must not mark it translated.
 *  If every lang is skipped, skips the API call entirely.
 * @param {Object[]} params.urls - The urls in the project.
 * @param {Object} params.actions - `{ saveState, sendMessage }` callbacks;
 *  `sendMessage` surfaces an error if no job has been created yet, or if
 *  the progress request itself fails.
 * @returns {Promise<void>}
 */
export async function getStatusAll({
  org, site, service, langs, urls, actions,
}) {
  const { saveState, sendMessage } = actions;
  const {
    origin, projectId, jobUid, env,
  } = service;
  const endpoint = resolveOrigin(origin, org, site);

  if (!jobUid?.value) {
    sendMessage({ text: 'Cannot check status: no Smartling job has been created yet.', type: 'error' });
    return;
  }

  // 'complete'/'cancelled' are terminal - Smartling keeps reporting 100%
  // translated forever once done, so without this guard every subsequent
  // status check would revert 'complete' back to 'translated' (triggering
  // a re-save) or 'cancelled' back to 'translated' (undoing the cancel).
  // A partial submission stays failed: progress only covers its accepted files.
  const activeLangs = langs.filter((l) => !l.translation.submissionFailed
    && !['complete', 'cancelled'].includes(l.translation.status));
  if (!activeLangs.length) return;

  const progressByLocale = await fetchJobProgress({
    org, site, env, endpoint, projectId, jobUid: jobUid.value,
  });
  if (!progressByLocale) {
    sendMessage({ text: 'Checking status failed: could not reach Smartling.', type: 'error' });
    return;
  }

  for (const lang of activeLangs) {
    const entry = progressByLocale.find((p) => p.targetLocaleId === lang.code);

    if (lang.translation.cancelPending && !entry) {
      delete lang.translation.cancelPending;
      lang.translation.translated = 0;
      lang.translation.status = 'cancelled';
      continue; // eslint-disable-line no-continue
    }

    const percentComplete = entry?.percentComplete ?? 0;

    if (percentComplete === 100) {
      lang.translation.translated = urls.length;
      lang.translation.status = 'translated';
    } else {
      lang.translation.translated = 0;
      lang.translation.status = `${percentComplete}% translated`;
    }
  }

  await saveState();
}
