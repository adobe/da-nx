import { addDnt, removeDnt } from '../../dnt/dnt.js';
import fetchWithRetry from '../../utils/fetchWithRetry.js';
import downloadQueue from '../../utils/downloadQueue.js';
import { loadIms } from '../../../../../nx2/utils/api.js';
import {
  resolveOrigin, authHeaders, retryConfig, isConnected, connect as establishConnection,
} from './auth.js';

export const dnt = { addDnt };

export const requiredKeys = [];

// da-etc reads apiKey from the config or key sheet and sends it upstream server-side.
export const requiredCredentialKeys = ['apiKey'];

export { isConnected };

export const saveLangConcurrency = 2;

const TERMINAL_LANG_STATUSES = ['complete', 'cancelled'];
const MAX_REQUESTS_PER_CALL = 5000;
const STATUS_PAGE_SIZE = 1000;
const MAX_CONTENT_ID_LENGTH = 255;
const MAX_ORDER_ID_LENGTH = 255;
const MAX_ORDER_GROUP_LENGTH = 255;
const MAX_INTAKE_NAME_LENGTH = 255;
// `/orders` statuses after which the held items can't be confirmed and new ones are needed.
const ORDER_RESTART_STATUSES = [404, 409, 422];
const ORDER_RESTART_HINTS = {
  404: 'Some pages expired before the order was confirmed. Send the project again.',
  409: 'The held requests expired. Send the project again.',
  422: 'Some pages already belong to another order. Send the project again to create a new order.',
};
const MAX_ORDER_ITEM_EXTERNAL_ID_LENGTH = 255;
const TOS_APP_ORIGIN = 'https://os.translated.com';
const DEFAULT_SOURCE_LANGUAGE = 'en-US';
const ORIGIN = 'AEM-EDS';
const LANGUAGES_DOC_URL = 'https://api.translated.com/v2#tag/Symbol/operation/symbol-languages';
const MAX_TITLE_LENGTH = 100;
const CANCELLABLE_STATUSES = ['upload', 'wc raw', 'ingested', 'bucketing'];
const PROGRESS = { created: 0, 'in progress': 1, translated: 2 };
// Translated keeps idempotency keys for 4 days; stop reusing one well before it expires.
const IDEMPOTENCY_KEY_TTL_MS = 3.5 * 24 * 60 * 60 * 1000;
const TOO_EARLY = 425;

const STATUS_MAP = {
  preprocessing: 'created',
  upload: 'created',
  'wc raw': 'created',
  ingested: 'created',
  bucketing: 'in progress',
  unconfirmed: 'created',
  'machine translation': 'in progress',
  analyzing: 'in progress',
  quote: 'in progress',
  'in progress': 'in progress',
  completed: 'in progress',
  delivered: 'translated',
  invoiced: 'translated',
  failed: 'error',
  'failed delivery': 'error',
  cancelled: 'cancelled',
};

/**
 * Reads a config value that may be a plain string or a config-sheet `{ value }` object.
 * @param {*} raw - The raw config value.
 * @returns {string|undefined} The string value.
 */
function readValue(raw) {
  return typeof raw === 'object' ? raw?.value : raw;
}

/**
 * Reads a connector-persisted JSON map from the service, tolerating missing or bad data.
 * @param {Object} service - The service config.
 * @param {string} key - The persisted key (stored as `{ value: JSON-string }`).
 * @returns {Object} The parsed map, or `{}`.
 */
function readMap(service, key) {
  try {
    return JSON.parse(readValue(service?.[key]) || '{}');
  } catch {
    return {};
  }
}

/**
 * Extracts a readable message from a Translated error body (`{ error, code, message }`).
 * @param {Object} json - The parsed error body.
 * @returns {string} The message, or a fallback.
 */
function errorMessage(json) {
  return json?.message || 'Unknown error';
}

/**
 * Calls Translated through the proxy and parses JSON.
 * @param {Object} service - The service config.
 * @param {string} path - The API path, without origin.
 * @param {Object} [opts] - Fetch options; `headers` are merged with the auth headers.
 * @returns {Promise<{json?: *, error?: string, status: number}>} The parsed result.
 */
async function apiFetch(service, path, opts = {}, config = {}) {
  const { headers, ...rest } = opts;
  const reqOpts = { ...rest, headers: await authHeaders(service, headers) };
  const resp = await fetchWithRetry(
    `${resolveOrigin(service)}${path}`,
    reqOpts,
    { ...retryConfig(service, reqOpts), ...config },
  );
  const json = await resp.json().catch(() => null);
  if (!resp.ok) return { error: errorMessage(json), status: resp.status };
  return { json, status: resp.status };
}

/**
 * Posts a JSON body to Translated.
 * @param {Object} service - The service config.
 * @param {string} path - The API path, without origin.
 * @param {*} body - The JSON-serializable body.
 * @param {Object} [headers] - Extra headers, such as `x-idempotency-id`.
 * @param {Object} [config] - Extra `fetchWithRetry` config, such as `isRetryable`.
 * @returns {Promise<{json?: *, error?: string, status: number}>} The parsed result.
 */
function apiPost(service, path, body, headers = {}, config = {}) {
  return apiFetch(service, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }, config);
}

/**
 * Hashes a submission payload so a retry can tell whether it is resending the same order.
 * @param {Object[]} orders - The `/translate` payload.
 * @returns {Promise<string>} The hex SHA-256 digest.
 */
async function fingerprint(orders) {
  const bytes = new TextEncoder().encode(JSON.stringify(orders));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Builds the TranslationOS dashboard link to every request in an order group.
 * @param {Object} conf
 * @param {string} [conf.orgId] - The TranslationOS organization ID.
 * @param {string} [conf.orderGroup] - The `id_order_group`.
 * @returns {string|undefined} The link, or undefined without both values.
 */
export function orderGroupHref({ orgId, orderGroup }) {
  if (!orgId || !orderGroup) return undefined;
  const org = encodeURIComponent(orgId);
  return `${TOS_APP_ORIGIN}/orgs/${org}/request-groups/id_order_group/${encodeURIComponent(orderGroup)}`;
}

/**
 * Returns the persisted submission to retry when it matches this payload and its idempotency
 * key is still valid. Reusing the key and order items makes Translated replay the original
 * `/translate` response and accept the same `/orders` body instead of creating a duplicate order.
 * @param {Object} conf
 * @param {Object} conf.service - The service config.
 * @param {string} conf.hash - The payload fingerprint, without order item ids.
 * @param {number} conf.itemCount - The number of order items the payload needs.
 * @returns {{ key: string, fingerprint: string, createdAt: number, itemIds: string[] }|undefined}
 */
function resolveSubmission({ service, hash, itemCount }) {
  const pending = readMap(service, 'pendingSubmission');
  const reusable = pending.key && pending.fingerprint === hash
    && pending.itemIds?.length === itemCount
    && Date.now() - pending.createdAt < IDEMPOTENCY_KEY_TTL_MS;
  return reusable ? pending : undefined;
}

/**
 * Retries a 425, which means Translated is still processing a request with the same key.
 * @param {number} status - The response status.
 * @returns {boolean} Whether to retry.
 */
function isSubmitRetryable(status) {
  return status === TOO_EARLY || status === 429 || status >= 500;
}

/**
 * Fetches the language codes Translated accepts, keyed by lowercase code.
 * @param {Object} service - The service config.
 * @returns {Promise<Map<string, string>|undefined>} `lower -> canonical`, or undefined.
 */
async function fetchLanguageCodes(service) {
  const { json } = await apiFetch(service, '/v2/symbol/languages');
  const keys = Array.isArray(json) ? json.map((language) => language.key).filter(Boolean) : [];
  return keys.length ? new Map(keys.map((key) => [key.toLowerCase(), key])) : undefined;
}

/**
 * Resolves a configured code to Translated's casing; unknown codes pass through.
 * @param {Map<string, string>|undefined} accepted - From `fetchLanguageCodes`.
 * @param {string} code - The configured language code.
 * @returns {string} The canonical code.
 */
function canonicalCode(accepted, code) {
  return accepted?.get(code.toLowerCase()) ?? code;
}

/**
 * Fetches every request matching a `/status` filter, paging until exhausted.
 * @param {Object} service - The service config.
 * @param {Object} filter - The `/status` body (e.g. `{ id_order, target_language }`).
 * @returns {Promise<{requests?: Object[], error?: string}>} The requests, or an error.
 */
async function fetchRequests(service, filter) {
  const requests = [];
  for (let offset = 0; ; offset += STATUS_PAGE_SIZE) {
    // eslint-disable-next-line no-await-in-loop
    const { json, error } = await apiPost(service, '/v2/status', {
      ...filter, limit: STATUS_PAGE_SIZE, offset,
    });
    if (error) return { error };
    if (!Array.isArray(json)) return { error: 'Unexpected status response' };
    requests.push(...json);
    if (json.length < STATUS_PAGE_SIZE) return { requests };
  }
}

/**
 * Builds the vendor `id_content`: the project title plus the source path, so the same page
 * in another project is never treated as a resend (which would cancel the earlier request).
 * @param {Object} conf
 * @param {string} [conf.title] - The project title.
 * @param {string} conf.path - The source `daBasePath`.
 * @returns {string} `<title>:<path>`.
 */
function toContentId({ title, path }) {
  const prefix = (title || 'project').replace(/[:/]/g, '-').slice(0, MAX_TITLE_LENGTH);
  return `${prefix}:${path}`;
}

/**
 * Recovers the source path from an `id_content`; ids without a title prefix pass through.
 * @param {string} contentId - The vendor `id_content`.
 * @returns {string} The source `daBasePath`.
 */
function toPath(contentId) {
  const split = contentId?.indexOf(':/') ?? -1;
  return split < 0 ? contentId : contentId.slice(split + 1);
}

/**
 * Keeps the newest request (highest id) per source path, so resends supersede earlier ones.
 * @param {Object[]} requests - Requests for one target language.
 * @returns {Object} `daBasePath -> request`.
 */
function latestByContent(requests) {
  return requests.reduce((acc, request) => {
    const path = toPath(request.id_content);
    const current = acc[path];
    if (!current || request.id > current.id) acc[path] = request;
    return acc;
  }, {});
}

/**
 * Filters a project's requests down to one target language (case-insensitive).
 * @param {Object[]} requests - Requests from `/status`.
 * @param {string} code - The target language code.
 * @returns {Object[]} The matching requests.
 */
function forLang(requests, code) {
  return requests.filter((r) => r.target_language?.toLowerCase() === code.toLowerCase());
}

/**
 * Rolls per-url request states up into one language status. Any failure or partial
 * cancellation is an error; otherwise the language is as far along as its slowest url.
 * @param {Object[]} requests - The latest request per url for one language.
 * @param {number} expected - The number of urls sent.
 * @returns {{status: string, translated: number}} The language status and delivered count.
 */
function rollUpStatus(requests, expected) {
  const states = requests.map((r) => STATUS_MAP[r.status]);
  if (states.some((state) => state === 'error')) return { status: 'error', translated: 0 };
  const cancelled = states.filter((state) => state === 'cancelled').length;
  if (cancelled) {
    return { status: cancelled === expected ? 'cancelled' : 'error', translated: 0 };
  }
  const known = states.filter((state) => state in PROGRESS);
  const translated = known.filter((state) => state === 'translated').length;
  if (known.length < expected) return { status: 'created', translated };
  const lowest = Math.min(...known.map((state) => PROGRESS[state]));
  const status = Object.keys(PROGRESS).find((key) => PROGRESS[key] === lowest);
  return { status, translated };
}

/**
 * Describes why a language rolled up to `error`: one line per failed page, plus the
 * count of pages cancelled when only some were.
 * @param {Object} byPath - The latest request per `daBasePath` for one language.
 * @param {number} expected - The number of urls sent.
 * @returns {string[]} Failure descriptions.
 */
function describeFailures(byPath, expected) {
  const entries = Object.entries(byPath);
  const failed = entries
    .filter(([, request]) => STATUS_MAP[request.status] === 'error')
    .map(([path, request]) => `${path}: ${request.error_message || request.status}`);
  const cancelled = entries.filter(([, request]) => request.status === 'cancelled').length;
  if (cancelled) failed.push(`${cancelled} of ${expected} pages cancelled in TranslationOS`);
  return failed.length ? failed : ['failed with no details from TranslationOS'];
}

/**
 * Builds the status message for every failure found, listing them when there is more than one.
 * @param {string[]} failures - Failure descriptions.
 * @returns {Object|undefined} The message, or undefined when nothing failed.
 */
function failureMessage(failures) {
  if (!failures.length) return undefined;
  if (failures.length === 1) return { type: 'error', text: `Translated reported a failure: ${failures[0]}` };
  return { type: 'error', text: `Translated reported ${failures.length} failures:`, items: failures };
}

/**
 * Connects to Translated, surfacing an error message if it fails.
 * @param {Object} service - The service config.
 * @param {Function} [sendMessage] - Reports an error message.
 * @returns {Promise<boolean>} Whether the connection works.
 */
export async function connect(service, sendMessage) {
  const connected = await establishConnection(service);
  if (!connected) sendMessage?.({ text: 'Connection to Translated failed.', type: 'error' });
  return connected;
}

export const serviceOptions = [
  {
    key: 'serviceType',
    label: 'Service Type',
    fetch: async (service) => {
      const { json } = await apiFetch(service, '/v2/symbol/service-type-names');
      if (!Array.isArray(json)) return [];
      return json
        .filter((type) => type.human_enabled || type.machine_enabled)
        .map((type) => ({ value: type.name, label: type.name }));
    },
  },
  {
    key: 'orderId', label: 'Order ID', type: 'text', required: true, placeholder: 'e.g. My new standard order',
  },
  {
    key: 'orderGroup', label: 'Order group ID', type: 'text', required: true, placeholder: 'e.g. App mobile',
  },
  {
    key: 'instructions',
    label: 'Instructions text (optional)',
    type: 'textarea',
    placeholder: 'Share context, intended audience, private/public use, trigger warnings, attach references',
  },
  {
    key: 'references', label: 'Reference URL (optional)', type: 'text', placeholder: 'https://',
  },
  {
    key: 'screenshot', label: 'Screenshot URL (optional)', type: 'text', placeholder: 'https://',
  },
  {
    key: 'purchaseOrder', label: 'Purchase Order (optional)', type: 'text', placeholder: '#123456',
  },
  {
    key: 'costCenter', label: 'Cost Center (optional)', type: 'text', placeholder: 'Department XYZ',
  },
];

const CONTEXT_URL_FIELDS = { references: 'Reference URL', screenshot: 'Screenshot URL' };

const BILLING_FIELDS = [
  { key: 'purchaseOrder', field: 'purchase_order', label: 'Purchase Order' },
  { key: 'costCenter', field: 'cost_attribution_label', label: 'Cost Center' },
];
const MAX_BILLING_LENGTH = 250;
const MAX_REQUESTED_BY_LENGTH = 256;

/**
 * Builds the optional TranslationOS billing fields from the free-text service options.
 * @param {Object} service - The service config.
 * @returns {{ fields?: Object, error?: string }} `fields` holds only non-empty values.
 */
export function buildBillingFields(service) {
  const fields = {};
  for (const { key, field, label } of BILLING_FIELDS) {
    const value = readValue(service[key])?.trim();
    if (value) {
      if (value.length > MAX_BILLING_LENGTH) {
        return { error: `${label} must be ${MAX_BILLING_LENGTH} characters or fewer.` };
      }
      fields[field] = value;
    }
  }
  return { fields };
}

/**
 * Reads the signed-in user's email for `requested_by`.
 * @returns {Promise<string|undefined>} The email, or undefined if unavailable or too long.
 */
async function requestedBy() {
  try {
    const { email } = await loadIms();
    return email && email.length <= MAX_REQUESTED_BY_LENGTH ? email : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds the TranslationOS order `context` from the free-text service options.
 * @param {Object} service - The service config.
 * @returns {{ context?: Object, error?: string }} `context` is omitted when every field is empty.
 */
export function buildContext(service) {
  const context = {};
  const instructions = readValue(service.instructions)?.trim();
  if (instructions) context.instructions = instructions;

  for (const [key, label] of Object.entries(CONTEXT_URL_FIELDS)) {
    const value = readValue(service[key])?.trim();
    if (value) {
      let url;
      try {
        url = new URL(value);
      } catch {
        url = undefined;
      }
      if (url?.protocol !== 'https:') return { error: `${label} must be an https:// URL.` };
      context[key] = value;
    }
  }

  return Object.keys(context).length ? { context } : {};
}

/**
 * Validates submission settings and returns normalized values used by send flow.
 * @param {Object} conf
 * @param {Object} conf.service
 * @param {Object} conf.options
 * @param {Object[]} conf.langs
 * @param {Object[]} conf.urls
 * @param {Function} conf.sendMessage
 * @returns {Object|undefined}
 */
function validateSendConfig({
  service, options, langs, urls, sendMessage,
}) {
  const serviceType = readValue(service.serviceType);
  if (!serviceType) {
    sendMessage({ text: 'Select a Translated service type in the project options.', type: 'error' });
    return undefined;
  }

  const { context, error: contextError } = buildContext(service);
  if (contextError) {
    sendMessage({ text: contextError, type: 'error' });
    return undefined;
  }

  const { fields: billing, error: billingError } = buildBillingFields(service);
  if (billingError) {
    sendMessage({ text: billingError, type: 'error' });
    return undefined;
  }

  const orderId = readValue(service.orderId)?.trim();
  if (!orderId) {
    sendMessage({ text: 'Order ID is required in the project options.', type: 'error' });
    return undefined;
  }
  if (orderId.length > MAX_ORDER_ID_LENGTH) {
    sendMessage({ text: `Order ID must be ${MAX_ORDER_ID_LENGTH} characters or fewer.`, type: 'error' });
    return undefined;
  }

  const orderGroup = readValue(service.orderGroup)?.trim();
  if (!orderGroup) {
    sendMessage({ text: 'Order group ID is required in the project options.', type: 'error' });
    return undefined;
  }
  if (orderGroup.length > MAX_ORDER_GROUP_LENGTH) {
    sendMessage({ text: `Order group ID must be ${MAX_ORDER_GROUP_LENGTH} characters or fewer.`, type: 'error' });
    return undefined;
  }

  if (urls.length * langs.length > MAX_REQUESTS_PER_CALL) {
    sendMessage({ text: `Translated accepts at most ${MAX_REQUESTS_PER_CALL} requests per submission (pages x languages).`, type: 'error' });
    return undefined;
  }

  return {
    serviceType,
    context,
    billing,
    orderId,
    orderGroup,
    sourceLanguage: options['source.language']?.code || DEFAULT_SOURCE_LANGUAGE,
  };
}

/**
 * Ensures source and target languages are supported by the connector account.
 * @param {Object} conf
 * @param {Object} conf.service
 * @param {string} conf.sourceLanguage
 * @param {Object[]} conf.langs
 * @param {Function} conf.sendMessage
 * @returns {Promise<Map<string, string>|undefined|null>} The accepted codes from
 *  `fetchLanguageCodes` (undefined when they couldn't be loaded), or null when a code is
 *  unsupported.
 */
async function validateLanguageSupport({
  service, sourceLanguage, langs, sendMessage,
}) {
  const accepted = await fetchLanguageCodes(service);
  const unsupported = accepted
    ? [...new Set([sourceLanguage, ...langs.map((lang) => lang.code)])]
      .filter((code) => !accepted.has(code.toLowerCase()))
    : [];
  if (unsupported.length) {
    sendMessage({ text: `Translated does not support these language codes: ${unsupported.join(', ')}. See ${LANGUAGES_DOC_URL}.`, type: 'error' });
    return null;
  }
  return accepted;
}

/**
 * Builds the `/v2/translate` request body for each page.
 * @param {Object} conf
 * @param {string} conf.title
 * @param {Object[]} conf.urls
 * @param {Object[]} conf.langs
 * @param {Map<string, string>|undefined} conf.accepted - From `fetchLanguageCodes`.
 * @param {string} conf.sourceLanguage
 * @param {string} conf.serviceType
 * @param {Object|undefined} conf.context
 * @param {Object} conf.billing
 * @param {string} conf.orderId
 * @param {string} conf.orderGroup
 * @param {string|undefined} conf.requester
 * @returns {Object[]}
 */
function buildTranslatePayload({
  title,
  urls,
  langs,
  accepted,
  sourceLanguage,
  serviceType,
  context,
  billing,
  orderId,
  orderGroup,
  requester,
}) {
  return urls.map((url) => ({
    id_content: toContentId({ title, path: url.daBasePath }),
    content: url.content,
    // addDnt converts sheets to HTML; removeDnt converts them back on download.
    content_type: 'text/html',
    source_language: canonicalCode(accepted, sourceLanguage),
    target_languages: langs.map((lang) => canonicalCode(accepted, lang.code)),
    service_type: serviceType,
    origin: ORIGIN,
    ...(context && { context }),
    ...billing,
    id_order: `${orderId}:${url.daBasePath}`.slice(0, MAX_ORDER_ID_LENGTH),
    id_order_group: orderGroup,
    ...(requester && { requested_by: requester }),
  }));
}

/**
 * Creates order items and returns their ids in payload order.
 * @param {Object} conf
 * @param {Object} conf.service
 * @param {Object[]} conf.payload
 * @param {Object[]} conf.urls
 * @param {Function} conf.sendMessage
 * @returns {Promise<string[]|undefined>}
 */
async function createOrderItems({
  service, payload, urls, sendMessage,
}) {
  const orderItems = payload.map((order, i) => {
    const externalId = urls[i].daBasePath;
    return {
      name: order.id_content,
      ...(externalId?.length <= MAX_ORDER_ITEM_EXTERNAL_ID_LENGTH && { external_id: externalId }),
    };
  });

  sendMessage({ text: `Creating ${orderItems.length} order items in Translated.` });
  const { json: itemJson, error: itemError } = await apiPost(service, '/v2/order-items', orderItems);
  const itemIds = Array.isArray(itemJson) ? itemJson.map((item) => item?.id).filter(Boolean) : [];
  if (itemError || itemIds.length !== orderItems.length) {
    sendMessage({ text: `Could not create Translated order items: ${itemError || 'Unexpected response'}`, type: 'error' });
    return undefined;
  }

  return itemIds;
}

/**
 * Builds the order name shown in TranslationOS. Uses the submission time so a retry sends the
 * same name.
 * @param {Object} conf
 * @param {string} [conf.title]
 * @param {number} conf.createdAt
 * @returns {string} `<title>, <YYYY-MM-DD HH:MM> UTC`, up to 255 characters.
 */
function toOrderName({ title, createdAt }) {
  const date = `${new Date(createdAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return [title?.trim(), date].filter(Boolean).join(', ').slice(0, MAX_INTAKE_NAME_LENGTH);
}

/**
 * Confirms the intake order after translation requests are submitted.
 * @param {Object} conf
 * @param {Object} conf.service
 * @param {string} conf.orderName
 * @param {string[]} conf.itemIds
 * @param {string} conf.submissionKey
 * @param {Function} conf.sendMessage
 * @returns {Promise<{ confirmed: boolean, restart?: boolean }>} `restart` when the items can't
 *  be confirmed anymore and the next send must create new ones.
 */
async function confirmOrder({
  service,
  orderName,
  itemIds,
  submissionKey,
  sendMessage,
}) {
  const orderBody = {
    item_ids: itemIds,
    name: orderName,
    external_id: submissionKey,
  };
  sendMessage({ text: `Confirming order with ${itemIds.length} items in Translated.` });
  const {
    error: orderError,
    status: orderStatus,
  } = await apiPost(service, '/v2/orders', orderBody, {}, { isRetryable: isSubmitRetryable });
  if (orderError) {
    const hint = ORDER_RESTART_HINTS[orderStatus] ? ` ${ORDER_RESTART_HINTS[orderStatus]}` : '';
    sendMessage({ text: `Could not confirm the Translated order: ${orderError}.${hint}`, type: 'error' });
    return { confirmed: false, restart: ORDER_RESTART_STATUSES.includes(orderStatus) };
  }
  return { confirmed: true };
}

/**
 * Sends every page for every language in one `/translate` call, so the submission succeeds
 * or fails as a whole. Does not poll for completion.
 * @param {Object} conf
 * @param {string} conf.title - The project title.
 * @param {Object} conf.service - The service config; reads `serviceType`, context, billing and
 *  order fields.
 * @param {Object} conf.options - The options sheet; `options.service` persists connector state.
 *  `source.language` is optional and defaults to `en-US`.
 * @param {Object[]} conf.langs - Target languages, mutated (`.translation`) on success only.
 * @param {Object[]} conf.urls - Source urls (`daBasePath`, `content`, `ext`).
 * @param {Object} conf.actions - `{ sendMessage, saveState }`.
 * @returns {Promise<void>}
 */
export async function sendAllLanguages({
  title, service, options, langs, urls, actions,
}) {
  const { sendMessage, saveState } = actions;

  if (!(await isConnected(service))) {
    sendMessage({ text: 'Not connected to Translated.', type: 'error' });
    return;
  }

  const config = validateSendConfig({
    service, options, langs, urls, sendMessage,
  });
  if (!config) return;

  const {
    serviceType, context, billing, orderId, orderGroup, sourceLanguage,
  } = config;
  const accepted = await validateLanguageSupport({
    service, sourceLanguage, langs, sendMessage,
  });
  if (accepted === null) return;

  const requester = await requestedBy();
  const payload = buildTranslatePayload({
    title,
    urls,
    langs,
    accepted,
    sourceLanguage,
    serviceType,
    context,
    billing,
    orderId,
    orderGroup,
    requester,
  });

  const tooLong = payload.find((order) => order.id_content.length > MAX_CONTENT_ID_LENGTH);
  if (tooLong) {
    sendMessage({ text: `Translated limits page paths to ${MAX_CONTENT_ID_LENGTH} characters including the title: ${toPath(tooLong.id_content)}`, type: 'error' });
    return;
  }

  const hash = await fingerprint(payload);
  const reused = resolveSubmission({ service, hash, itemCount: payload.length });
  const itemIds = reused?.itemIds ?? await createOrderItems({
    service, payload, urls, sendMessage,
  });
  if (!itemIds) return;
  const translatePayload = payload.map((order, i) => ({ ...order, id_tos_order_item: itemIds[i] }));

  // Persist the key and items before sending so a retry after a lost response or a reload
  // resends the same requests and order instead of creating a duplicate.
  const submission = reused ?? {
    key: crypto.randomUUID(), fingerprint: hash, createdAt: Date.now(), itemIds,
  };
  options.service.pendingSubmission = { value: JSON.stringify(submission) };
  try {
    await saveState({ options }, { waitForSave: true });
  } catch (e) {
    sendMessage({ text: `Could not save the project before sending to Translated: ${e.message}`, type: 'error' });
    return;
  }

  sendMessage({ text: `Sending ${urls.length} items to Translated.` });
  const { json, error } = await apiPost(
    service,
    '/v2/translate',
    translatePayload,
    { 'x-idempotency-id': submission.key },
    { isRetryable: isSubmitRetryable },
  );
  const sentIds = Array.isArray(json)
    ? langs.map((lang) => forLang(json, lang.code).map((request) => request.id).filter(Boolean))
    : [];
  if (error || !sentIds.length || sentIds.some((ids) => !ids.length)) {
    sendMessage({ text: `Translated submission failed: ${error || 'Unexpected response'}`, type: 'error' });
    return;
  }

  const { confirmed, restart } = await confirmOrder({
    service,
    orderName: toOrderName({ title, createdAt: submission.createdAt }),
    itemIds,
    submissionKey: submission.key,
    sendMessage,
  });
  if (!confirmed) {
    if (restart) {
      delete options.service.pendingSubmission;
      await saveState({ options });
    }
    return;
  }

  const requestIds = { ...readMap(service, 'requestIds') };
  langs.forEach((lang, i) => {
    requestIds[lang.code] = sentIds[i];
    lang.translation ??= {};
    lang.translation.status = 'created';
    lang.translation.sent = urls.length;
  });
  options.service.requestIds = { value: JSON.stringify(requestIds) };
  delete options.service.pendingSubmission;
  const href = orderGroupHref({ orgId: readValue(service.orgId), orderGroup });
  if (href) options.service.link = href;

  sendMessage();
  await saveState({ options });
}

/**
 * Polls Translated for every language that is not terminal.
 * @param {Object} conf
 * @param {Object} conf.service - The service config.
 * @param {Object[]} conf.langs - Languages to poll, mutated.
 * @param {Object[]} conf.urls - Source urls (only `.length` is used).
 * @param {Object} conf.actions - `{ sendMessage, saveState }`.
 * @returns {Promise<void>}
 */
export async function getStatusAll({
  service, langs, urls, actions,
}) {
  const { sendMessage, saveState } = actions;
  const active = langs.filter((lang) => !TERMINAL_LANG_STATUSES.includes(lang.translation?.status));
  if (!active.length) return;

  if (!(await isConnected(service))) {
    sendMessage({ text: 'Not connected to Translated.', type: 'error' });
    return;
  }

  sendMessage({ text: 'Checking Translated status.' });
  const requestIds = readMap(service, 'requestIds');
  const ids = [...new Set(active.flatMap((lang) => requestIds[lang.code] || []))];

  const failuresByLang = new Map();
  const { requests, error } = ids.length ? await fetchRequests(service, { id_request: ids }) : {};
  if (error) {
    sendMessage({ text: `Could not check Translated status: ${error}`, type: 'error' });
    return;
  }
  if (requests) {
    active.filter((lang) => requestIds[lang.code]?.length).forEach((lang) => {
      const byPath = latestByContent(forLang(requests, lang.code));
      const latest = Object.values(byPath);
      if (!latest.length) return;
      const { status, translated } = rollUpStatus(latest, urls.length);
      lang.translation ??= {};
      lang.translation.status = status;
      lang.translation.translated = translated;
      if (status === 'error') failuresByLang.set(lang, describeFailures(byPath, urls.length));
    });
  }

  const failures = active.flatMap((lang) => (failuresByLang.get(lang) || [])
    .map((reason) => `${lang.name || lang.code} — ${reason}`));
  sendMessage(failureMessage(failures));
  await saveState();
}

/**
 * Downloads and saves translated content for one language.
 * @param {Object} conf
 * @param {string} conf.org - The Experience Workspace org.
 * @param {string} conf.site - The Experience Workspace site.
 * @param {Object} conf.service - The service config.
 * @param {Object} conf.lang - The language being saved.
 * @param {Object[]} conf.urls - Urls to save; each gets `.status`.
 * @param {Function} conf.saveFn - Saves a url; sets `url.status = 'success'`.
 * @returns {Promise<Object[]>} The same urls.
 */
export async function saveItems({
  org, site, service, lang, urls, saveFn,
}) {
  const ids = readMap(service, 'requestIds')[lang.code];
  if (!ids?.length) return urls;

  const { requests, error } = await fetchRequests(service, {
    id_request: ids,
    fetch_content: true,
  });
  if (error) {
    urls.forEach((url) => {
      url.status = 'error';
      url.error = `Could not fetch translations: ${error}`;
    });
    return urls;
  }
  const byContent = latestByContent(forLang(requests, lang.code));

  const download = async (url) => {
    const request = byContent[url.daBasePath];
    if (!request) {
      url.status = 'error';
      url.error = 'No translation request found.';
      return;
    }
    if (STATUS_MAP[request.status] !== 'translated' || !request.translated_content) {
      url.status = 'error';
      url.error = `Translation is not ready (status: ${request.status}).`;
      return;
    }
    try {
      url.sourceContent = await removeDnt({
        org, site, html: request.translated_content, ext: url.ext,
      });
      await saveFn(url);
    } catch (e) {
      url.status = 'error';
      url.error = e?.message || String(e);
    }
  };

  await downloadQueue(urls, download);
  return urls;
}

/**
 * Cancels one language. Translated cancels only requests that have not started
 * translating, and all-or-nothing, so a language already past that point is rejected.
 * @param {Object} conf
 * @param {Object} conf.service - The service config.
 * @param {Object} conf.lang - The language to cancel; set to `cancelled` on success.
 * @param {Function} conf.sendMessage - Reports a status or error message.
 * @returns {Promise<{ok: boolean, skipped?: boolean}>} The outcome.
 */
export async function cancelTranslation({ service, lang, sendMessage }) {
  const ids = readMap(service, 'requestIds')[lang.code];
  const terminal = TERMINAL_LANG_STATUSES.includes(lang.translation?.status);
  if (!lang.translation || !ids?.length || terminal) {
    sendMessage({ text: `Skipping ${lang.name}. Nothing to cancel.` });
    return { ok: true, skipped: true };
  }

  sendMessage({ text: `Canceling ${lang.name}.` });
  const { requests, error } = await fetchRequests(service, { id_request: ids });
  if (error) {
    sendMessage({ text: `Canceling ${lang.name} failed: ${error}`, type: 'error' });
    return { ok: false };
  }

  const latest = Object.values(latestByContent(forLang(requests, lang.code)));
  if (latest.some((request) => !CANCELLABLE_STATUSES.includes(request.status))) {
    sendMessage({ text: `Canceling ${lang.name} failed: Translated has already started translating.`, type: 'error' });
    return { ok: false };
  }

  const { error: cancelError } = await apiPost(service, '/v2/translate/cancel', {
    id: latest.map((request) => request.id),
  });
  if (cancelError) {
    sendMessage({ text: `Canceling ${lang.name} failed: ${cancelError}`, type: 'error' });
    return { ok: false };
  }

  lang.translation.status = 'cancelled';
  return { ok: true };
}
