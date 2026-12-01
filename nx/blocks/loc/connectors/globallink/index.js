import { addDnt, removeDnt } from '../../dnt/dnt.js';
import { DA_TRANSLATE } from '../../../../../nx2/utils/utils.js';
import { zipSync, strToU8 } from '../../../../../nx2/deps/fflate/dist/index.js';
import authReady, {
  getAccessToken as getCachedAccessToken, hasImsSession, imsAccessToken, imsAuthHeader,
} from '../../utils/auth.js';
import fetchWithRetry from '../../utils/fetchWithRetry.js';
import downloadQueue from '../../utils/downloadQueue.js';

export const requiredKeys = ['endpoint', 'fileFormatName'];

export const requiredCredentialKeys = ['clientId', 'clientSecret', 'username', 'password'];

export const dnt = { addDnt };

const INTEGRATION_NAME = 'globallink';

const DEFAULT_DUE_DATE_DAYS = 7;
const PROCESS_POLL_MS = 2000;
const PROCESS_POLL_MAX = 60;
const DOWNLOAD_POLL_MS = 5000;
const DOWNLOAD_POLL_MAX = 60;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const ORIGIN_HEADER = 'x-globallink-origin';
// Carries GlobalLink's own bearer token. The Authorization header itself is reserved for
// the IMS token DA_TRANSLATE requires to gate access to the proxy (see imsAuthHeader) -
// GlobalLink's credential can't travel there too without colliding with it.
const CREDENTIAL_HEADER = 'x-globallink-authorization';

/**
 * Builds the DA_TRANSLATE proxy origin GlobalLink requests are routed through, so the
 * browser never calls GlobalLink's API directly (avoids CORS and keeps a single,
 * DA-controlled network path for the connector).
 * @param {object} service - The flattened per-environment service config.
 * @param {string} service.org - The DA org.
 * @param {string} service.site - The DA site.
 * @returns {string|null} The proxy origin, or `null` if org/site are missing.
 */
function resolveOrigin(service) {
  const { org, site } = service;
  if (!org || !site) return null;
  return `${DA_TRANSLATE}/translate/globallink/${org}/${site}`;
}

/**
 * Builds the header that tells the DA_TRANSLATE proxy which real GlobalLink deployment
 * to forward the request to. The proxy validates this against its own allowlist before
 * forwarding, so the real endpoint stays driven by org/site config rather than hardcoded
 * in the proxy itself.
 * @param {object} service - The flattened per-environment service config.
 * @param {string} service.endpoint - The real GlobalLink API base endpoint, as configured
 * in the site's `.da/translate.json`.
 * @returns {{[ORIGIN_HEADER]: string}} The header to merge into every proxied request.
 */
function originHeader(service) {
  return { [ORIGIN_HEADER]: service.endpoint };
}

/**
 * Builds the GlobalLink credential header for a request routed through the DA_TRANSLATE
 * proxy. The access token is obtained via da-etc (see `loc/utils/auth.js`), never built
 * from credentials here. Kept out of Authorization since that header carries the IMS
 * token instead (see {@link imsAuthHeader}).
 * @param {string} token - The GlobalLink access token.
 * @returns {{[CREDENTIAL_HEADER]: string}} The header to merge into the request.
 */
function credentialHeader(token) {
  return { [CREDENTIAL_HEADER]: `Bearer ${token}` };
}

/**
 * Builds the IMS-auth + GlobalLink-credential + JSON + proxy-origin headers used for
 * authenticated GlobalLink API calls routed through the DA_TRANSLATE proxy.
 * @param {object} service - The flattened per-environment service config.
 * @param {string} service.endpoint - The real GlobalLink API base endpoint.
 * @returns {Promise<object>} The request headers.
 */
async function authHeaders(service) {
  const token = await getCachedAccessToken(INTEGRATION_NAME, service);
  return {
    ...(await imsAuthHeader()),
    ...credentialHeader(token),
    ...originHeader(service),
    ...JSON_HEADERS,
  };
}

/**
 * Builds a `fetchWithRetry` `onUnauthorized` callback: forces a fresh GlobalLink login
 * (bypassing the cached token, which da-etc can reject - e.g. revoked, or clock skew -
 * even though the client's own expiry check still considered it valid) and rebuilds
 * `opts` with the new bearer token, so a 401 triggers exactly one retry with a valid
 * token instead of failing the request outright. A 401 caused by a stale IMS token
 * instead of a stale GlobalLink one isn't recoverable here - `loadIms()` is expected to
 * always hand back a live token, same as it does for `daFetch` elsewhere.
 * @param {object} service - The flattened per-environment service config.
 * @param {object} opts - The fetch options to rebuild on success.
 * @returns {() => Promise<object|null>} Callback for `fetchWithRetry`'s `onUnauthorized`.
 */
function onUnauthorized(service, opts) {
  return async () => {
    const token = await getCachedAccessToken(INTEGRATION_NAME, service, { force: true });
    if (!token) return null;
    return { ...opts, headers: { ...opts.headers, ...credentialHeader(token) } };
  };
}

/**
 * Builds the `fetchWithRetry` config for a GlobalLink request: default rate-limit/
 * transient-failure backoff, plus a per-request `onUnauthorized` callback.
 * @param {object} service - The flattened per-environment service config.
 * @param {object} opts - The fetch options to rebuild on a 401.
 * @returns {object} The `fetchWithRetry` config.
 */
function retryConfig(service, opts) {
  return { onUnauthorized: onUnauthorized(service, opts) };
}

/**
 * Derives a GlobalLink-safe upload file name from a DA base path, flattening any nested
 * folders and ensuring an extension is present. Literal underscores are doubled before
 * folder separators are collapsed to a single underscore, so distinct paths can't collide
 * on the flattened name (e.g. "/blog/post-1" and "/blog_post-1" no longer both flatten to
 * the same file name) — a real collision would silently drop one file from the upload zip.
 * `.json` paths also get `.html`: addDnt converts sheets to HTML before upload.
 * @param {string} daBasePath - The DA-formatted base path (e.g. "/blog/post-1").
 * @returns {string} The flattened file name (e.g. "blog_post-1.html").
 */
function toFileName(daBasePath) {
  const trimmed = (daBasePath || '/document').replace(/^\//, '');
  const escaped = trimmed.split(/[\\/]/).map((segment) => segment.replace(/_/g, '__')).join('_');
  const safe = escaped || 'document';
  const hasExt = /\.[a-z0-9]+$/i.test(safe) && !/\.json$/i.test(safe);
  return hasExt ? safe : `${safe}.html`;
}

/**
 * Computes a submission due date, N days from now, in epoch milliseconds.
 * @param {number} days - The number of days until the submission is due.
 * @returns {number} The due date as epoch milliseconds.
 */
function dueDateMs(days) {
  return Date.now() + (days * 24 * 60 * 60 * 1000);
}

/**
 * Extracts a GlobalLink target's source document id, tolerating the different field
 * names seen across GlobalLink API versions.
 * @param {object} target - A GlobalLink target/document record.
 * @returns {string|undefined} The document id, if present.
 */
function documentIdOf(target) {
  const id = target.documentId ?? target.docId ?? target.document_id;
  return id == null ? undefined : String(id);
}

/**
 * Builds a `documentId -> url` index for O(1) lookups of the DA url entry corresponding
 * to a GlobalLink target, replacing an O(urls) `Array#find` scan per target (see
 * {@link getStatusAll}). `clientIdentifier` isn't usable here — it identifies the
 * submission, not individual documents — and file-name matching is fuzzy, since two
 * documents' flattened names can overlap, so neither is used as a fallback.
 * @param {object[]} urls - The DA url entries to index.
 * @param {object} documentsByPath - The `daBasePath -> {documentId, submissionId}` map from
 * upload time (see {@link getDocumentsByPath}).
 * @returns {Map<string, object>} The `documentId -> url` map.
 */
function indexUrlsByDocumentId(urls, documentsByPath) {
  const map = new Map();
  urls.forEach((url) => {
    const docId = documentsByPath[url.daBasePath]?.documentId;
    if (docId) map.set(docId, url);
  });
  return map;
}

/**
 * Builds a `documentId -> target` index for O(1) lookups of the GlobalLink target
 * corresponding to a DA url, replacing an O(targets) `Array#find` scan per url (see
 * {@link saveItems}).
 * @param {object[]} targets - The GlobalLink targets to index.
 * @returns {Map<string, object>} The `documentId -> target` map.
 */
function indexTargetsByDocumentId(targets) {
  const map = new Map();
  targets.forEach((target) => {
    const docId = documentIdOf(target);
    if (docId) map.set(docId, target);
  });
  return map;
}

/**
 * Reads the `daBasePath -> {documentId, submissionId}` map persisted by
 * {@link sendAllLanguages}, used to precisely match GlobalLink targets back to DA urls
 * (see {@link indexUrlsByDocumentId} and {@link indexTargetsByDocumentId}) instead of
 * relying solely on fuzzy file-name matching, and to know which submission a given
 * document actually landed in (see {@link uploadSourceFiles} on why a project can span
 * more than one submission).
 * @param {object} service - The flattened per-environment service config, including the
 * previously persisted `documentIds`.
 * @returns {object} The map, or an empty object if absent/unparsable (e.g. a submission
 * created before this map existed).
 */
function getDocumentsByPath(service) {
  try {
    return JSON.parse(service.documentIds?.value || '{}');
  } catch {
    return {};
  }
}

/**
 * Reads every submission id a project's translation spans: the one {@link createSubmission}
 * created, plus any additional submission(s) GlobalLink silently created when the upload
 * exceeded its per-submission file limit (see {@link uploadSourceFiles}). Every
 * submission-scoped call (status, targets, downloads, cancel) needs to be made once per id
 * here and the results combined, rather than assuming a project only ever spans one.
 * @param {object} service - The flattened per-environment service config, including the
 * previously persisted `submissionIds`.
 * @returns {string[]} Every known submission id for this project, or an empty array if
 * none have been persisted yet.
 */
function getAllSubmissionIds(service) {
  try {
    return JSON.parse(service.submissionIds?.value || '[]');
  } catch {
    return [];
  }
}

/**
 * Reads GlobalLink's explanation from a failed response body, when it supplies one.
 * @param {object|null} json - The parsed response body, if any.
 * @returns {string} The first message, or an empty string.
 */
function errorDetail(json) {
  return [json?.messages, json?.message]
    .flat()
    .find((msg) => typeof msg === 'string' && msg) || '';
}

/**
 * Appends GlobalLink's explanation, if any, to a failure message.
 * @param {string} text - The failure message.
 * @param {string} [detail] - GlobalLink's explanation.
 * @returns {string} The message with the detail appended.
 */
function withDetail(text, detail) {
  return detail ? `${text} ${detail}` : text;
}

/**
 * Polls a submission's status until GlobalLink finishes processing the uploaded
 * source files (or a maximum number of attempts is reached).
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission to poll.
 * @returns {Promise<{ready: boolean, detail?: string}>} `ready: false` if the submission
 * reported an error/failure status (with GlobalLink's explanation as `detail`, when given), or
 * if the IMS session is lost mid-poll (stops polling immediately rather than repeatedly
 * re-triggering IMS sign-in every attempt); `ready: true` otherwise (including the ambiguous/
 * timeout case, since GlobalLink often finishes processing during save).
 */
async function waitForSubmissionReady(service, submissionId) {
  for (let i = 0; i < PROCESS_POLL_MAX; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await hasImsSession())) return { ready: false };

    const url = `${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/status`;
    // eslint-disable-next-line no-await-in-loop
    const opts = { headers: await authHeaders(service) };
    // eslint-disable-next-line no-await-in-loop
    const resp = await fetchWithRetry(url, opts, retryConfig(service, opts));
    if (resp.ok) {
      // eslint-disable-next-line no-await-in-loop
      const json = await resp.json();
      const status = (json.status || json.submissionStatus || json.processStatus || '').toString().toUpperCase();
      if (status.includes('ERROR') || status.includes('FAIL')) {
        return { ready: false, detail: errorDetail(json) };
      }
      if (status.includes('READY')
        || status.includes('CREATED')
        || status.includes('IDLE')
        || status.includes('COMPLETE')
        || status.includes('PROCESSED')
        || status === 'OK') {
        return { ready: true };
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, PROCESS_POLL_MS); });
  }
  // Proceed to save even if status stays ambiguous — PD often finishes during save.
  return { ready: true };
}

/**
 * Waits for every submission a project spans (see {@link uploadSourceFiles}) to finish
 * processing its uploads, polling each concurrently rather than one after another.
 * @param {object} service - The flattened per-environment service config.
 * @param {string[]} submissionIds - Every submission id to wait on.
 * @returns {Promise<{ready: boolean, detail: string}>} Whether every submission reported
 * ready (see {@link waitForSubmissionReady}), plus any explanation GlobalLink gave.
 */
async function waitForAllSubmissionsReady(service, submissionIds) {
  const results = await Promise.all(
    submissionIds.map((submissionId) => waitForSubmissionReady(service, submissionId)),
  );
  return {
    ready: results.every((result) => result.ready),
    detail: results.map((result) => result.detail).find(Boolean) || '',
  };
}

/**
 * Extracts custom attribute values from the project options, mirroring the
 * `translation.service.custom.<type>.<name>` fields Trados/Lionbridge use for their
 * own custom fields. GlobalLink projects can require mandatory custom attributes
 * (e.g. `Custom_Mandatory`) that must be present at submission-create time, or
 * `/save`/`/start` will fail even though the create call itself succeeds.
 * @param {object} options - The full localization project options.
 * @returns {{name: string, value: string}[]} The custom attributes to send with the submission.
 */
function extractCustomAttributes(options) {
  const prefix = 'translation.service.custom.';
  return Object.entries(options || {}).reduce((acc, [key, value]) => {
    if (!key.startsWith(prefix) || value === undefined || value === null || value === '') return acc;
    // e.g. 'translation.service.custom.textarea.Custom_Mandatory' -> 'Custom_Mandatory'
    const name = key.split('.').slice(4).join('.');
    if (name) acc.push({ name, value });
    return acc;
  }, []);
}

/**
 * Generates a name for a submission's batch, derived from the title and a timestamp.
 * GlobalLink batch names must be unique within the submission and no more than 64
 * UTF-8 characters.
 * @param {string} title - The localization project title.
 * @returns {string} A batch name, truncated to 64 characters.
 */
function generateBatchName(title) {
  return `${title}-batch-${Date.now()}`.slice(0, 64);
}

/**
 * Creates a new GlobalLink submission (with one batch targeting all requested languages).
 * @param {object} conf - The submission-create configuration.
 * @param {object} conf.service - The flattened per-environment service config.
 * @param {string|number} conf.service.projectId - The GlobalLink project id.
 * @param {string} conf.title - The localization project title, used to build the
 * submission name.
 * @param {object[]} conf.langs - The target languages, each with a `code` (BCP-47 locale).
 * @param {string} conf.sourceLanguage - The source language code.
 * @param {number} conf.dueDateDays - The number of days until the submission is due.
 * @param {{name: string, value: string}[]} conf.customAttributes - Any project-required
 * custom attributes (e.g. a mandatory field), from {@link extractCustomAttributes}.
 * @param {string} conf.batchName - The name of the batch to create within the submission.
 * Must be unique within the submission and no more than 64 UTF-8 characters.
 * @returns {Promise<{submissionId?: string|number, error?: string}>} The created submission
 * id, or GlobalLink's explanation (possibly empty) as `error` on failure.
 */
async function createSubmission({
  service, title, langs, sourceLanguage, dueDateDays, customAttributes, batchName,
}) {
  const body = JSON.stringify({
    name: `${title}-${Date.now()}`,
    dueDate: dueDateMs(dueDateDays),
    projectId: Number(service.projectId) || service.projectId,
    sourceLanguage,
    instructions: `Experience Workspace localization project: ${title}`,
    ...(customAttributes.length ? { customAttributes } : {}),
    batchInfos: [{
      targetLanguageInfos: langs.map((lang) => ({ targetLanguage: lang.code })),
      targetFormat: 'TXLF',
      name: batchName,
    }],
    claimScope: 'LANGUAGE',
  });

  const url = `${resolveOrigin(service)}/rest/v0/submissions/create`;
  const opts = { method: 'POST', headers: await authHeaders(service), body };
  const resp = await fetchWithRetry(url, opts, retryConfig(service, opts));
  const json = await resp.json().catch(() => null);
  if (!resp.ok) return { error: errorDetail(json) };
  const submissionId = json?.submissionId ?? json?.id;
  return submissionId == null ? { error: errorDetail(json) } : { submissionId };
}

/**
 * Uploads every source document for a submission's batch as a single zip archive, with
 * `extractArchive=true` so GlobalLink unpacks it into individual documents — per GlobalLink's
 * "upload files zipped in a single call" guidance, instead of one call per file. If the
 * submission has hit GlobalLink's per-submission file limit, GlobalLink silently places
 * overflow documents in a new, separate submission instead — the response's
 * `documentIds[].submissionId` reveals this when it doesn't match `submissionId`, and is
 * recorded per document (rather than discarded) so every later status/download/cancel call
 * can be made against the right submission (see {@link getAllSubmissionIds}).
 * @param {object} service - The flattened per-environment service config.
 * @param {string} service.fileFormatName - The GlobalLink file format to upload as.
 * @param {string|number} submissionId - The target submission id.
 * @param {object[]} urls - The DA url entries to upload.
 * @param {string} batchName - The name of the batch these documents belong to, matching the
 * one passed to {@link createSubmission}.
 * @returns {Promise<{uploadedFileNames: Set<string>, submissionIds: string[],
 * documentsByPath: object, error?: string}>} The file names GlobalLink confirmed receiving, every
 * submission id the upload actually spans (the requested one plus any it was split
 * across), and a `daBasePath -> {documentId, submissionId}` map for precise
 * status/download matching later (see {@link indexUrlsByDocumentId}). `error` carries
 * GlobalLink's explanation when the upload request itself failed.
 */
async function uploadSourceFiles(service, submissionId, urls, batchName) {
  const files = {};
  const pathByFileName = new Map();
  // Yield every 10 files so strToU8 encoding this batch doesn't freeze the tab for a
  // user-visible stretch on large sites (hundreds of pages). zipSync itself still runs
  // synchronously once every file is added, but that's cheap relative to encoding.
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i];
    const fileName = toFileName(url.daBasePath);
    files[fileName] = strToU8(url.content);
    pathByFileName.set(fileName, url.daBasePath);

    if ((i + 1) % 10 === 0) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
  }
  const zipped = zipSync(files);

  const body = new FormData();
  body.append('file', new Blob([zipped], { type: 'application/zip' }), `${batchName}.zip`);
  body.append('batchName', batchName);
  body.append('fileFormatName', service.fileFormatName);
  body.append('extractArchive', 'true');

  const token = await getCachedAccessToken(INTEGRATION_NAME, service);
  const reqUrl = `${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/upload/source`;
  const opts = {
    method: 'POST',
    headers: { ...(await imsAuthHeader()), ...credentialHeader(token), ...originHeader(service) },
    body,
  };
  const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
  if (!resp.ok) {
    const failure = await resp.json().catch(() => null);
    return {
      uploadedFileNames: new Set(),
      submissionIds: [String(submissionId)],
      documentsByPath: {},
      error: errorDetail(failure),
    };
  }

  // processId is returned asynchronously; submission-level status is polled after all uploads.
  const json = await resp.json().catch(() => null);
  const documentIds = json?.documentIds || [];
  const uploadedFileNames = new Set(documentIds.map((doc) => doc.name));
  const submissionIds = [...new Set([
    String(submissionId),
    ...documentIds.map((doc) => String(doc.submissionId ?? submissionId)),
  ].filter(Boolean))];

  const documentsByPath = documentIds.reduce((acc, doc) => {
    const daBasePath = pathByFileName.get(doc.name);
    const documentId = doc.documentId ?? doc.id;
    if (daBasePath && documentId != null) {
      acc[daBasePath] = {
        documentId: String(documentId),
        submissionId: String(doc.submissionId ?? submissionId),
      };
    }
    return acc;
  }, {});

  return { uploadedFileNames, submissionIds, documentsByPath };
}

/**
 * Saves a submission and requests that GlobalLink auto-start processing it. GlobalLink
 * responds 200 even when the submission didn't actually start (e.g. a missing mandatory
 * custom attribute), so success is read from `startedSubmissionIds` in the body, not
 * just the HTTP status. A failed 401 re-login is treated as the 401 it recovers from, so
 * only a request that threw without a response is reported as `unanswered`.
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission to save/start.
 * @returns {Promise<{started: boolean, unanswered?: boolean, messages: string[]|null}>}
 * Whether the submission actually started, whether the request got no response (so it may
 * have), plus any messages GlobalLink returned (e.g. explaining why it didn't).
 * @throws If auth headers can't be built, before any request is sent.
 */
async function saveAndAutostart(service, submissionId) {
  const url = `${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/save`;
  const opts = {
    method: 'POST',
    headers: await authHeaders(service),
    body: JSON.stringify({ autoStart: true }),
  };
  const config = { onUnauthorized: () => onUnauthorized(service, opts)().catch(() => null) };
  const resp = await fetchWithRetry(url, opts, config).catch((error) => ({ error }));
  if (resp.error) {
    const { message } = resp.error;
    return { started: false, unanswered: true, messages: message ? [message] : null };
  }
  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    const detail = errorDetail(json);
    return { started: false, messages: detail ? [detail] : null };
  }

  const started = Array.isArray(json?.startedSubmissionIds)
    && json.startedSubmissionIds.some((id) => String(id) === String(submissionId));
  return { started, messages: json?.messages ?? null };
}

/**
 * Saves and auto-starts every submission a project spans (see {@link uploadSourceFiles}).
 * `/save` is submission-scoped, so this issues one call per id (concurrently) rather than
 * assuming a project only ever created a single submission.
 * @param {object} service - The flattened per-environment service config.
 * @param {string[]} submissionIds - Every submission id to save/start.
 * @returns {Promise<{started: boolean, startedIds: string[], failedIds: string[],
 * unansweredIds: string[], messages: string[]|null}>} Whether every submission started,
 * which ids didn't start (GlobalLink said so, or the request was never sent), and which
 * requests got no response (so whether they started is unknown), plus every message.
 */
async function saveAndAutostartAll(service, submissionIds) {
  const results = await Promise.all(submissionIds.map((submissionId) => (
    saveAndAutostart(service, submissionId)
      .catch((e) => ({ started: false, messages: e?.message ? [e.message] : null }))
  )));
  const idsWhere = (predicate) => submissionIds.filter((_, i) => predicate(results[i]));
  const messages = results.flatMap((result) => result.messages || []);
  return {
    started: results.every((result) => result.started),
    startedIds: idsWhere((result) => result.started),
    failedIds: idsWhere((result) => !result.started && !result.unanswered),
    unansweredIds: idsWhere((result) => result.unanswered),
    messages: messages.length ? messages : null,
  };
}

const TARGETS_PAGE_SIZE = 200;
const TARGETS_PAGE_MAX = 50;

/**
 * Fetches a single page of one or more submissions' targets. `submissionIds` accepts a
 * comma-delimited list, so a project spanning multiple submissions (see
 * {@link uploadSourceFiles}) can be queried in one paginated sweep instead of one per
 * submission. Status/language filtering is done client-side (see {@link listTargets}'s
 * callers) rather than via query params — GlobalLink's `targetStatus`/`targetLanguage`
 * request params aren't confirmed valid for this endpoint, and a status filter would also
 * need to cover both `PROCESSED` and `DELIVERED`.
 * @param {object} service - The flattened per-environment service config.
 * @param {(string|number)[]} submissionIds - The submission(s) whose targets to list.
 * @param {number} pageNumber - The 0-based page number to fetch.
 * @returns {Promise<object[]|null>} The page's targets, or `null` on failure.
 */
async function listTargetsPage(service, submissionIds, pageNumber) {
  const reqUrl = new URL(`${resolveOrigin(service)}/rest/v0/targets`);
  reqUrl.searchParams.set('submissionIds', submissionIds.join(','));
  // 200 is the API's maximum page size — a larger value is rejected outright.
  reqUrl.searchParams.set('pageSize', String(TARGETS_PAGE_SIZE));
  reqUrl.searchParams.set('pageNumber', String(pageNumber));

  const opts = { headers: await authHeaders(service) };
  const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
  if (!resp.ok) return null;
  const json = await resp.json();
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.targets)) return json.targets;
  if (Array.isArray(json?.items)) return json.items;
  return [];
}

/**
 * Lists all targets (per-document, per-language translation records) across one or more
 * submissions. Pages through the full combined result set, stopping once a page comes
 * back short of `TARGETS_PAGE_SIZE` (or after `TARGETS_PAGE_MAX` pages, as a safety net
 * against an unexpected always-full-page response). Callers filter the result themselves
 * (by status, language, etc.) — see {@link isProcessed}, {@link isCancelled},
 * {@link targetLanguageOf}.
 * @param {object} service - The flattened per-environment service config.
 * @param {(string|number)[]} submissionIds - The submission(s) whose targets to list.
 * @returns {Promise<object[]>} Every submission's targets combined, or an empty array if
 * there are no submissions or the request fails.
 */
async function listTargets(service, submissionIds) {
  if (!submissionIds.length) return [];
  const targets = [];
  for (let pageNumber = 0; pageNumber < TARGETS_PAGE_MAX; pageNumber += 1) {
    // eslint-disable-next-line no-await-in-loop
    const page = await listTargetsPage(service, submissionIds, pageNumber);
    if (!page) return pageNumber === 0 ? [] : targets;
    targets.push(...page);
    if (page.length < TARGETS_PAGE_SIZE) break;
  }
  return targets;
}

/**
 * Marks targets as delivered once their deliverables have been downloaded and successfully
 * saved back to DA, so GlobalLink stops re-surfacing them as pending on later status checks.
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission whose targets to mark delivered.
 * @param {(string|number)[]} targetIds - The target ids to mark delivered.
 * @returns {Promise<boolean>} Whether the request succeeded.
 */
async function markTargetsDelivered(service, submissionId, targetIds) {
  if (!targetIds.length) return true;
  const url = `${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/targets/delivered`;
  const opts = {
    method: 'POST',
    headers: await authHeaders(service),
    body: JSON.stringify({ targetIds }),
  };
  const resp = await fetchWithRetry(url, opts, retryConfig(service, opts));
  return resp.ok;
}

/**
 * Requests that GlobalLink prepare a downloadable package of a submission's completed
 * deliverables for a language. This is only used as a readiness signal — the actual files
 * are still fetched individually via the per-target deliverable endpoint.
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission to request a download for.
 * @param {string} langCode - The target language code to scope the request to.
 * @returns {Promise<{downloadId: string|null, processingFinished: boolean}>} The download
 * job id (`null` on failure), and whether it's already finished.
 */
async function requestDownload(service, submissionId, langCode) {
  const reqUrl = new URL(`${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/download`);
  reqUrl.searchParams.set('deliverableLanguages', langCode);
  reqUrl.searchParams.set('includeManifest', 'true');

  const opts = { headers: await authHeaders(service) };
  const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
  if (!resp.ok) return { downloadId: null, processingFinished: false };
  const json = await resp.json().catch(() => null);
  return { downloadId: json?.downloadId ?? null, processingFinished: !!json?.processingFinished };
}

/**
 * Checks whether a previously requested download package has finished processing.
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission the download belongs to.
 * @param {string} downloadId - The download job id from {@link requestDownload}.
 * @returns {Promise<boolean>} Whether the package is ready.
 */
async function isDownloadReady(service, submissionId, downloadId) {
  const reqUrl = new URL(`${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/download`);
  reqUrl.searchParams.set('downloadId', downloadId);

  const opts = { headers: await authHeaders(service) };
  const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
  if (!resp.ok) return false;
  const json = await resp.json().catch(() => null);
  return !!json?.processingFinished;
}

/**
 * Waits for GlobalLink to finish preparing a language's completed deliverables, polling
 * every 5 seconds per GlobalLink's guidance (up to `DOWNLOAD_POLL_MAX` attempts) before any
 * individual targets are downloaded. Stops polling immediately (rather than repeatedly
 * re-triggering IMS sign-in every attempt) if the IMS session is lost mid-poll.
 * @param {object} service - The flattened per-environment service config.
 * @param {string|number} submissionId - The submission to wait on.
 * @param {string} langCode - The target language code to scope the wait to.
 * @returns {Promise<boolean>} Whether the deliverables are ready.
 */
async function waitForDeliverablesReady(service, submissionId, langCode) {
  const { downloadId, processingFinished } = await requestDownload(service, submissionId, langCode);
  if (!downloadId || processingFinished) return processingFinished;

  for (let i = 0; i < DOWNLOAD_POLL_MAX; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await hasImsSession())) return false;

    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, DOWNLOAD_POLL_MS); });
    // eslint-disable-next-line no-await-in-loop
    if (await isDownloadReady(service, submissionId, downloadId)) return true;
  }
  return false;
}

/**
 * Extracts the target language code from a GlobalLink target record, tolerating
 * the different field names seen across GlobalLink API versions.
 * @param {object} target - A GlobalLink target/document record.
 * @returns {string|undefined} The target language code, if present.
 */
function targetLanguageOf(target) {
  return target.targetLanguage || target.language || target.locale || target.targetLocale;
}

/**
 * Determines whether a GlobalLink target has finished translation and is ready to download.
 * @param {object} target - A GlobalLink target/document record.
 * @returns {boolean} Whether the target's status indicates it is processed/complete.
 */
function isProcessed(target) {
  const status = (target.targetStatus || target.status || '').toString().toUpperCase();
  return status === 'PROCESSED' || status === 'COMPLETED' || status === 'DELIVERED';
}

/**
 * Determines whether a GlobalLink target was cancelled.
 * @param {object} target - A GlobalLink target/document record.
 * @returns {boolean} Whether the target's status indicates it was cancelled.
 */
function isCancelled(target) {
  const status = (target.targetStatus || target.status || '').toString().toUpperCase();
  return status.includes('CANCEL');
}

/**
 * Checks whether there is a currently valid GlobalLink session (fetching an access token
 * via da-etc if needed) and a valid IMS session (DA_TRANSLATE requires both - every call
 * routes through its proxy). The client secret and GlobalLink password never reach the
 * browser — see `loc/utils/auth.js`.
 * @param {object} service - The flattened per-environment service config.
 * @returns {Promise<boolean>} Whether the connector is authenticated and ready to use.
 */
export async function isConnected(service) {
  const [glReady, imsToken] = await Promise.all([
    authReady(INTEGRATION_NAME, service),
    imsAccessToken(),
  ]);
  return glReady && !!imsToken;
}

/**
 * Authenticates with GlobalLink. Identical to {@link isConnected} — both simply ensure
 * a usable GlobalLink access token (obtained server-side by da-etc) and IMS session are
 * available.
 * @param {object} service - The flattened per-environment service config.
 * @returns {Promise<boolean>} Whether authentication succeeded.
 */
export function connect(service) {
  return isConnected(service);
}

/**
 * Lists every enabled GlobalLink project available to this account, for populating the
 * `projectId` {@link serviceOptions} entry instead of requiring it to be hand-typed into
 * the site's config sheet.
 * @param {object} service - The flattened per-environment service config.
 * @returns {Promise<{projectId: string, name: string}[]>} Enabled projects, or an empty
 * array if the request fails.
 */
export async function listProjects(service) {
  const reqUrl = `${resolveOrigin(service)}/rest/v0/projects`;
  const opts = { headers: await authHeaders(service) };
  const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
  if (!resp.ok) return [];
  const json = await resp.json().catch(() => null);
  const projects = Array.isArray(json) ? json : (json?.projects || []);
  return projects
    .filter((project) => project.enabled !== false)
    .map((project) => ({ projectId: String(project.projectId), name: project.name }));
}

/**
 * Service options the Options UI (`loc/views/options/options.js`) should render as a
 * live-populated select rather than a hand-typed value, sourced from this connector's
 * own API. Read generically - Options.js has no GlobalLink-specific knowledge; it just
 * looks for this optional export on whichever connector is active, calls `connect`, and
 * (once connected) each option's `fetch` to get its `{value, label}` choices. A connector
 * that needs no dynamic service options simply omits this export.
 * @type {{key: string, label: string, fetch: (service: object) =>
 * Promise<{value: string, label: string}[]>}[]}
 */
export const serviceOptions = [
  {
    key: 'projectId',
    label: 'Project',
    fetch: async (service) => {
      const projects = await listProjects(service);
      return projects.map((project) => ({ value: project.projectId, label: project.name }));
    },
  },
];

/**
 * Persists the created submission IDs and document map on the project options so the
 * GlobalLink project can be found (status, cancel, cleanup) after a send.
 * @param {object} conf - The persistence configuration.
 * @param {object} conf.options - The localization project options (mutated in place).
 * @param {string[]} conf.submissionIds - Every GlobalLink submission ID the send created.
 * @param {object} conf.documentsByPath - The daBasePath-to-documentId map.
 * @returns {void}
 */
function persistSubmission({ options, submissionIds, documentsByPath }) {
  if (Object.keys(documentsByPath).length) {
    options.service.documentIds = { value: JSON.stringify(documentsByPath) };
  }
  // GlobalLink may silently split the upload across additional submission(s) beyond the
  // requested one - persist all of them so status/downloads/cancel can be checked against
  // every submission the project actually spans (see getAllSubmissionIds).
  options.service.submissionIds = { value: JSON.stringify(submissionIds) };
}

/**
 * Records a send that failed after the submission was created: persists the submission IDs
 * and marks every language `error` with `submissionFailed`, so it cannot be retried within
 * this project and status checks leave it alone.
 * @param {object} conf - The failure configuration.
 * @param {object} conf.options - The localization project options (mutated in place).
 * @param {object[]} conf.langs - The target languages to mark `error` (mutated in place).
 * @param {string[]} conf.submissionIds - Every GlobalLink submission ID the send created.
 * @param {object} conf.documentsByPath - The daBasePath-to-documentId map.
 * @param {Function} conf.saveState - Persists the project state.
 * @returns {Promise<void>}
 */
async function recordFailedSubmission({
  options, langs, submissionIds, documentsByPath, saveState,
}) {
  persistSubmission({ options, submissionIds, documentsByPath });
  langs.forEach((lang) => {
    lang.translation ??= {};
    lang.translation.status = 'error';
    lang.translation.submissionFailed = true;
  });
  await saveState({ options });
}

/**
 * Creates a GlobalLink submission for a set of languages, uploads the source
 * documents, and starts the submission for translation.
 * @param {object} conf - The translation-send configuration.
 * @param {string} conf.title - The localization project title.
 * @param {object} conf.service - The flattened per-environment service config (mutated
 * in place with the created `submissionIds` — every submission GlobalLink used to hold
 * the project, including any it silently split the upload across — and the `documentIds`
 * daBasePath map).
 * @param {object} conf.options - The full localization project options, including any
 * `translation.service.custom.*` fields required as GlobalLink submission custom attributes.
 * @param {object[]} conf.langs - The target languages to send (mutated in place with
 * `translation.sent`/`translation.status` `created` once the submission has started). A
 * failure after the submission was created persists its IDs and marks them `error`;
 * GlobalLink's explanation is reported via `sendMessage`.
 * @param {object[]} conf.urls - The DA url entries (with content) to upload.
 * @param {object} conf.actions - UI callback actions.
 * @param {Function} conf.actions.sendMessage - Reports progress/status text to the UI.
 * @param {Function} conf.actions.saveState - Persists the project state.
 * @returns {Promise<void>}
 */
export async function sendAllLanguages({
  title, service, options, langs, urls, actions,
}) {
  const { sendMessage, saveState } = actions;

  const connected = await isConnected(service);
  if (!connected) {
    sendMessage({ text: 'Not connected to GlobalLink.', type: 'error' });
    return;
  }

  if (!service.projectId || !service.fileFormatName) {
    sendMessage({ text: 'GlobalLink projectId and fileFormatName are required.', type: 'error' });
    return;
  }

  const sourceLanguage = options?.['source.language']?.code || service.sourceLanguage || 'en-US';
  const dueDateDays = Number(service.dueDateDays) || DEFAULT_DUE_DATE_DAYS;
  const customAttributes = extractCustomAttributes(options);
  const batchName = generateBatchName(title);

  sendMessage({ text: `Creating GlobalLink submission for: ${title}.` });
  const { submissionId, error: createError } = await createSubmission({
    service, title, langs, sourceLanguage, dueDateDays, customAttributes, batchName,
  });
  if (submissionId == null) {
    sendMessage({ text: withDetail('Failed to create GlobalLink submission.', createError), type: 'error' });
    return;
  }

  const known = { submissionIds: [String(submissionId)], documentsByPath: {} };
  const failSubmission = () => recordFailedSubmission({
    options, langs, ...known, saveState,
  });

  /**
   * Uploads, waits for processing and starts the created submission.
   * @returns {Promise<{ accepted: number }|undefined>} The accepted count, or undefined
   * after a reported failure.
   */
  const startSubmission = async () => {
    sendMessage({ text: `Uploading ${urls.length} items to GlobalLink.` });
    const {
      uploadedFileNames, submissionIds, documentsByPath, error: uploadError,
    } = await uploadSourceFiles(service, submissionId, urls, batchName);
    known.submissionIds = submissionIds;
    known.documentsByPath = documentsByPath;
    const accepted = urls.filter((url) => uploadedFileNames.has(toFileName(url.daBasePath))).length;

    if (accepted !== urls.length) {
      await failSubmission();
      sendMessage({
        text: withDetail(`Uploaded ${accepted}/${urls.length} items — aborting save.`, uploadError),
        type: 'error',
      });
      return undefined;
    }

    sendMessage({ text: 'Waiting for GlobalLink to finish processing uploads.' });
    const { ready, detail: processDetail } = await waitForAllSubmissionsReady(
      service,
      submissionIds,
    );
    if (!ready) {
      await failSubmission();
      sendMessage({
        text: withDetail('Failed to process GlobalLink submission uploads.', processDetail),
        type: 'error',
      });
      return undefined;
    }

    sendMessage({ text: 'Starting GlobalLink submission.' });
    const {
      started, startedIds, failedIds, unansweredIds, messages,
    } = await saveAndAutostartAll(service, submissionIds);
    if (!started) {
      await failSubmission();
      const partial = startedIds.length || unansweredIds.length
        ? [['Started', startedIds], ['Failed', failedIds], ['No response', unansweredIds]]
          .filter(([, ids]) => ids.length)
          .map(([label, ids]) => ` ${label}: ${ids.join(', ')}.`)
          .join('')
        : '';
      const detail = messages?.join(' ');
      const sentence = partial && detail && !/[.!?]$/.test(detail) ? `${detail}.` : detail;
      sendMessage({
        text: `${withDetail('Failed to save/start GlobalLink submission.', sentence)}${partial}`,
        type: 'error',
      });
      return undefined;
    }

    return { accepted };
  };

  const result = await startSubmission().catch(async (e) => {
    await failSubmission();
    sendMessage({ text: withDetail('Failed to send to GlobalLink.', e.message), type: 'error' });
    return undefined;
  });
  if (!result) return;

  persistSubmission({ options, ...known });

  langs.forEach((lang) => {
    lang.translation ??= {};
    lang.translation.sent = result.accepted;
    lang.translation.status = 'created';
  });

  sendMessage();
  await saveState({ options });
}

/**
 * Refreshes translation progress for a submission, marking languages as
 * `translated` once every document has a processed target. Languages already `complete` or
 * `cancelled`, or whose send failed (`submissionFailed`), are skipped: GlobalLink keeps
 * reporting delivered targets as processed indefinitely, and a failed send must stay failed.
 * Other `error` languages (e.g. a failed save to DA) are re-checked so they can be retried.
 * @param {object} conf - The status-check configuration.
 * @param {object} conf.service - The flattened per-environment service config, including
 * the previously persisted `submissionIds` (see {@link getAllSubmissionIds}).
 * @param {object[]} conf.langs - The target languages to check (mutated in place with
 * `translation.translated`/`translation.status`).
 * @param {object[]} conf.urls - The DA url entries being translated, used to match targets.
 * @param {object} conf.actions - UI callback actions.
 * @param {Function} conf.actions.sendMessage - Reports progress/status text to the UI.
 * @param {Function} conf.actions.saveState - Persists the project state.
 * @returns {Promise<void>}
 */
export async function getStatusAll({ service, langs, urls, actions }) {
  const { sendMessage, saveState } = actions;
  const submissionIds = getAllSubmissionIds(service);

  if (!submissionIds.length) {
    sendMessage({ text: 'No GlobalLink submissionId found for this project.', type: 'error' });
    return;
  }

  // 'complete'/'cancelled' and failed sends are terminal - GlobalLink keeps reporting a delivered
  // target as processed forever, so without this guard a status check would revert them to
  // 'translated'.
  const activeLangs = langs.filter((lang) => !lang.translation?.submissionFailed
    && !['complete', 'cancelled'].includes(lang.translation?.status));
  if (!activeLangs.length) return;

  const connected = await isConnected(service);
  if (!connected) {
    sendMessage({ text: 'Not connected to GlobalLink.', type: 'error' });
    return;
  }

  sendMessage({ text: `Checking GlobalLink status for submission ${submissionIds.join(', ')}.` });

  const targets = await listTargets(service, submissionIds);
  const documentsByPath = getDocumentsByPath(service);
  const urlsByDocumentId = indexUrlsByDocumentId(urls, documentsByPath);
  activeLangs.forEach((lang) => {
    lang.translation ??= {};
    lang.translation.translated = 0;
  });

  const targetCountByLang = {};
  const cancelledCountByLang = {};
  const processedByLang = {};
  targets.forEach((target) => {
    const matched = urlsByDocumentId.get(documentIdOf(target));
    if (!matched) return;
    const langCode = targetLanguageOf(target);
    if (!langCode) return;

    targetCountByLang[langCode] = (targetCountByLang[langCode] || 0) + 1;
    if (isCancelled(target)) {
      cancelledCountByLang[langCode] = (cancelledCountByLang[langCode] || 0) + 1;
    } else if (isProcessed(target)) {
      processedByLang[langCode] = (processedByLang[langCode] || 0) + 1;
    }
  });

  activeLangs.forEach((lang) => {
    const targetCount = targetCountByLang[lang.code] || 0;
    const cancelledCount = cancelledCountByLang[lang.code] || 0;
    if (targetCount > 0 && cancelledCount === targetCount) {
      lang.translation.status = 'cancelled';
      return;
    }

    lang.translation.translated = processedByLang[lang.code] || 0;
    if (lang.translation.translated === urls.length) {
      lang.translation.status = 'translated';
    }
  });

  sendMessage();
  await saveState();
}

/**
 * Downloads the processed translation deliverables for a language and hands each
 * one to `saveFn` for writing back to DA, removing DNT markers first. Targets that save
 * successfully are marked delivered on GlobalLink so they aren't re-surfaced later.
 * Waits for GlobalLink to report the language's deliverables as fully prepared, on every
 * submission the project spans (see {@link getAllSubmissionIds}), before downloading any
 * individual target (see {@link waitForDeliverablesReady}).
 * @param {object} conf - The save configuration.
 * @param {string} conf.org - The DA org.
 * @param {string} conf.site - The DA site.
 * @param {object} conf.service - The flattened per-environment service config, including
 * the previously persisted `submissionIds`.
 * @param {object} conf.lang - The language being saved, with a `code` (BCP-47 locale).
 * @param {object[]} conf.urls - The DA url entries to download and save.
 * @param {Function} conf.saveFn - Callback invoked with each downloaded url entry
 * (with `sourceContent` populated) to persist it to DA.
 * @param {Function} conf.sendMessage - Reports progress/status text to the UI.
 * @returns {Promise<object[]>} The url entries, each annotated with a `status` (e.g.
 * `'success'`/`'error'`) once processing completes.
 */
export async function saveItems({
  org, site, service, lang, urls, saveFn, sendMessage,
}) {
  const submissionIds = getAllSubmissionIds(service);
  if (!submissionIds.length) return urls;

  const connected = await isConnected(service);
  if (!connected) return urls;

  sendMessage({ text: `Waiting for GlobalLink to finish preparing ${lang.name} deliverables.` });
  const readiness = await Promise.all(
    submissionIds.map((submissionId) => waitForDeliverablesReady(service, submissionId, lang.code)),
  );
  if (readiness.some((ready) => !ready)) {
    sendMessage({ text: `GlobalLink deliverables for ${lang.name} are not ready yet.`, type: 'error' });
    return urls;
  }

  const allTargets = await listTargets(service, submissionIds);
  const targets = allTargets.filter(
    (entry) => isProcessed(entry) && targetLanguageOf(entry) === lang.code,
  );
  const documentsByPath = getDocumentsByPath(service);
  const targetsByDocumentId = indexTargetsByDocumentId(targets);

  const downloadCallback = async (url) => {
    const { documentId, submissionId } = documentsByPath[url.daBasePath] || {};
    const target = documentId ? targetsByDocumentId.get(documentId) : undefined;

    const targetId = target?.targetId || target?.id;
    if (!targetId || !submissionId) {
      url.status = 'error';
      return;
    }

    try {
      // Built per-download (not hoisted) so a background token refresh mid-batch
      // is picked up instead of every download reusing whatever token was
      // current when saveItems started.
      const token = await getCachedAccessToken(INTEGRATION_NAME, service);
      const reqUrl = `${resolveOrigin(service)}/rest/v0/submissions/${submissionId}/targets/${targetId}/download/deliverable`;
      const headers = {
        ...(await imsAuthHeader()),
        ...credentialHeader(token),
        ...originHeader(service),
      };
      const opts = { headers };
      const resp = await fetchWithRetry(reqUrl, opts, retryConfig(service, opts));
      if (!resp.ok) throw new Error(resp.status);

      const text = await resp.text();
      url.sourceContent = await removeDnt({ org, site, html: text, ext: url.ext });

      await saveFn(url);
      // Marked per-item (not batched) so an interrupted run only leaves not-yet-processed
      // targets unmarked - already-saved ones won't be redundantly re-surfaced next time.
      if (url.status === 'success') {
        const delivered = await markTargetsDelivered(service, submissionId, [targetId]);
        if (!delivered) {
          url.status = 'error';
          sendMessage({
            text: `Saved ${url.daBasePath}, but failed to mark it delivered on GlobalLink.`,
            type: 'error',
          });
        }
      }
    } catch {
      url.status = 'error';
    }
  };

  await downloadQueue(urls, downloadCallback);
  return urls;
}

/**
 * Cancels GlobalLink translation for a single language, scoped to just that language's
 * targets via `targetIds` (the submission itself, and every other language in it, is left
 * untouched). Only works while those targets haven't started processing yet. Cancels
 * against every submission the project spans (see {@link getAllSubmissionIds}) - the
 * cancel endpoint is submission-scoped, so this issues one call per submission that
 * actually has matching targets, rather than assuming a project only ever created one.
 * @param {object} conf - The cancel configuration.
 * @param {object} conf.service - The flattened per-environment service config, including
 * the previously persisted `submissionIds`.
 * @param {object} conf.lang - The language to cancel, with a `code` (BCP-47 locale).
 * @param {Function} conf.sendMessage - Reports progress/status text to the UI.
 * @returns {Promise<{ok: boolean, skipped?: boolean}>} Whether the cancel succeeded.
 */
export async function cancelTranslation({ service, lang, sendMessage }) {
  const submissionIds = getAllSubmissionIds(service);
  if (!submissionIds.length) {
    sendMessage({ text: `Skipping ${lang.name}. No GlobalLink submission to cancel.` });
    return { ok: true, skipped: true };
  }

  const connected = await isConnected(service);
  if (!connected) {
    sendMessage({ text: 'Not connected to GlobalLink.', type: 'error' });
    return { ok: false };
  }

  // Targets are listed per-submission (rather than in one combined call) so each result
  // set is known to belong to exactly that submission, without needing to trust a
  // per-target submission field the API may or may not return.
  const perSubmission = await Promise.all(submissionIds.map(async (submissionId) => {
    const targets = await listTargets(service, [submissionId]);
    const targetIds = targets
      .filter((target) => targetLanguageOf(target) === lang.code)
      .map((target) => target.targetId ?? target.id)
      .filter((id) => id != null);
    return { submissionId, targetIds };
  }));

  const withTargets = perSubmission.filter((entry) => entry.targetIds.length);
  if (!withTargets.length) {
    sendMessage({ text: `Skipping ${lang.name}. No GlobalLink targets found to cancel.` });
    return { ok: true, skipped: true };
  }

  sendMessage({ text: `Cancelling GlobalLink translation for ${lang.name}.` });

  const results = await Promise.all(withTargets.map(async ({ submissionId, targetIds }) => {
    const url = `${resolveOrigin(service)}/rest/v0/submissions/cancel/${submissionId}`;
    const opts = {
      method: 'POST',
      headers: await authHeaders(service),
      body: JSON.stringify({ targetIds }),
    };
    const resp = await fetchWithRetry(url, opts, retryConfig(service, opts));
    if (resp.ok) return { ok: true };
    const json = await resp.json().catch(() => null);
    return { ok: false, detail: errorDetail(json) };
  }));

  const failed = results.filter((result) => !result.ok);
  if (failed.length) {
    const detail = failed.map((result) => result.detail).find(Boolean);
    sendMessage({
      text: withDetail(`Failed to cancel GlobalLink translation for ${lang.name}.`, detail),
      type: 'error',
    });
    return { ok: false };
  }

  return { ok: true };
}
