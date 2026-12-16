import { getExt } from '../../../nx2/public/utils/getExt.js';
import { Queue } from '../../../nx2/public/utils/tree.js';
import {
  daFetch, isHlx6, AEM_API, aem, versions,
} from '../../../nx2/utils/api.js';
import { DA_ORIGIN } from '../../../nx2/public/utils/constants.js';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';

function isBulkDa(action) {
  return action === 'versionsource';
}

// Above 100 paths a preview job needs edit:list.
function getJobSize({ action, hasDelete }) {
  if (action === 'preview') return hasDelete ? 200 : 100;
  if (action === 'live') return 200;
  if (action === 'index' && !hasDelete) return 200;
  return 0;
}

// The source bus lists an index page as its folder, so a job reports /folder/index as 404.
const toJobPath = (pathname) => pathname.replace(/\/index$/, '/');

export function formatUrls(urls, action, hasDelete) {
  return [...new Set(urls.split('\n'))].reduce((acc, href) => {
    try {
      const url = new URL(href);
      const [ref, repo, org] = url.hostname.split('.').shift().split('--');
      let { pathname } = url;
      if (pathname.endsWith('/')) pathname = `${pathname}index`;
      if (ref && org && repo && pathname) {
        acc.push({
          href, ref, org, repo, pathname, action, hasDelete,
        });
      }
    } catch {
      // eslint-disable-next-line no-console
      console.log('Could not make url.');
    }
    return acc;
  }, []);
}

async function sendHlx6({
  action, org, repo, path, method, label,
}) {
  if (isBulkDa(action)) return versions.create({ org, site: repo, path, comment: label });
  return daFetch({ url: `${AEM_API}/${org}/sites/${repo}/${action}${path}`, opts: { method } });
}

export async function sendAction(url, label) {
  const {
    action, org, repo, ref, pathname, hasDelete, href,
  } = url;
  let resp;
  try {
    const method = hasDelete ? 'DELETE' : 'POST';
    const opts = { method };
    const isDa = isBulkDa(action);
    const hlx6 = await isHlx6(org, repo).catch(() => false);
    const path = isDa && !getExt(pathname) ? `${pathname}.html` : pathname;
    if (hlx6) {
      resp = await sendHlx6({
        action, org, repo, path, method, label,
      });
    } else {
      if (label && isDa) opts.body = JSON.stringify({ label });
      const legacyHref = isDa ? `${DA_ORIGIN}/${action}/${org}/${repo}${path}` : `${HLX_ADMIN}/${action}/${org}/${repo}/${ref}${path}`;
      resp = await daFetch({ url: legacyHref, opts });
    }
  } catch {
    // eslint-disable-next-line no-console
    console.log(`Error sending ${action} for ${href}`);
  }
  url.ok = resp?.ok ?? false;
  url.status = resp?.status ?? 0;
  return url;
}

function requestJob({
  action, hasDelete, org, repo, paths,
}) {
  if (action === 'index') {
    const opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    };
    return daFetch({ url: `${AEM_API}/${org}/sites/${repo}/index/`, opts });
  }
  const send = {
    preview: hasDelete ? aem.unPreview : aem.preview,
    live: hasDelete ? aem.unPublish : aem.publish,
  }[action];
  return send({ org, site: repo, path: paths });
}

const setResult = (url, status) => Object.assign(url, { ok: status > 0 && status < 400, status });

// Sends one bulk job for the rows and returns the rows it gave no result for.
async function sendJob(rows) {
  const [{ action, hasDelete, org, repo }] = rows;
  const paths = [...new Set(rows.map(({ pathname }) => toJobPath(pathname)))];
  if (paths.length < 2) return rows;

  const resp = await requestJob({
    action, hasDelete, org, repo, paths,
  }).catch(() => undefined);
  if (resp?.status === 400) return rows;
  if (!resp?.ok) {
    rows.forEach((url) => setResult(url, resp?.status ?? 0));
    return [];
  }

  const { job } = await resp.json().catch(() => ({}));
  if (action === 'index') {
    if (job?.error) return rows;
    rows.forEach((url) => setResult(url, resp.status));
    return [];
  }

  const results = new Map((job?.data?.resources ?? [])
    .map(({ path, webPath, status }) => [path ?? webPath, status]));
  return rows.filter((url) => {
    const status = results.get(toJobPath(url.pathname));
    if (!status) return true;
    setResult(url, status);
    return false;
  });
}

// Sends Helix 6 rows as bulk jobs and returns the rows that need a per-URL request.
export async function sendBatches({ urls, isCanceled = () => false, onUpdate = () => {} }) {
  const size = urls.length ? getJobSize(urls[0]) : 0;
  if (!size) return urls;

  const sites = Object.values(urls.reduce((acc, url) => {
    (acc[`${url.org}/${url.repo}`] ??= []).push(url);
    return acc;
  }, {}));

  const singles = [];
  const jobs = [];
  await Promise.all(sites.map(async (rows) => {
    const [{ org, repo }] = rows;
    if (!await isHlx6(org, repo).catch(() => false)) {
      singles.push(...rows);
      return;
    }
    for (let i = 0; i < rows.length; i += size) jobs.push(rows.slice(i, i + size));
  }));

  for (const rows of jobs) {
    if (isCanceled()) break;
    singles.push(...await sendJob(rows));
    onUpdate();
  }
  return singles;
}

export async function runBulk({
  urls, label, isCanceled = () => false, onUpdate = () => {},
}) {
  const singles = await sendBatches({ urls, isCanceled, onUpdate });
  const queue = new Queue(async (url) => {
    if (isCanceled()) return;
    await sendAction(url, label);
    onUpdate();
  }, 5, null, 150);
  await Promise.all(singles.map((url) => queue.push(url)));
}
