import { DA_ORIGIN, AEM_ORIGIN } from '../public/utils/constants.js';

const SOURCE_AUTHORIZATION = 'x-content-source-authorization';
const SDK_AUTH_ORIGINS = new Set([
  'https://admin.da.live',
  'https://stage-admin.da.live',
  'https://admin.da.page',
  'https://stage-admin.da.page',
  'https://content.da.live',
  'https://stage-content.da.live',
  AEM_ORIGIN,
  'https://api.aem.live',
  'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev',
]);

let imsDetails;

export function setImsDetails(token) {
  imsDetails = { accessToken: { token } };
}

export async function initIms() {
  if (imsDetails) return imsDetails;
  const { loadIms } = await import('./ims.js');
  try {
    imsDetails = await loadIms();
    return imsDetails;
  } catch {
    return null;
  }
}

async function fetchResponse(url, opts, signInOnUnauthorized) {
  let resp;
  try {
    resp = await fetch(url, opts);
  } catch (err) {
    resp = new Response(null, { status: 500, statusText: err.message });
  }
  if (resp.status === 401 && signInOnUnauthorized) {
    const { loadIms, handleSignIn } = await import('./ims.js');
    await loadIms();
    handleSignIn();
  }
  resp.permissions = resp.headers.get('x-da-actions')?.split('=').pop().split(',');
  return resp;
}

export const daFetch = async (url, opts = {}) => {
  opts.headers ||= {};
  if (localStorage.getItem('nx-ims') || imsDetails) {
    const { accessToken } = await initIms();
    if (accessToken) {
      opts.headers.Authorization = `Bearer ${accessToken.token}`;

      if (url.startsWith(AEM_ORIGIN)) {
        opts.headers[SOURCE_AUTHORIZATION] = `Bearer ${accessToken.token}`;
      }
    }
  }
  return fetchResponse(url, opts, true);
};

export async function daSdkFetch(input, options) {
  let request;
  try {
    request = new Request(input, options);
  } catch {
    return new Response(null, { status: 500 });
  }

  const { origin, protocol } = new URL(request.url);
  const { headers } = request;
  const localAdmin = origin === 'http://localhost:8787' && origin === DA_ORIGIN
    && ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const trusted = (protocol === 'https:' && SDK_AUTH_ORIGINS.has(origin)) || localAdmin;
  const aemAdmin = trusted && origin === AEM_ORIGIN;
  if (!trusted) headers.delete('authorization');
  if (!aemAdmin) headers.delete(SOURCE_AUTHORIZATION);

  if (trusted && (imsDetails || localStorage.getItem('nx-ims'))) {
    const ims = await initIms();
    if (ims?.accessToken) {
      const auth = `Bearer ${ims.accessToken.token}`;
      headers.set('authorization', auth);
      if (aemAdmin) headers.set(SOURCE_AUTHORIZATION, auth);
    }
  }

  // Fetch strips Authorization on cross-origin redirects, but not the Helix source header.
  const opts = headers.has(SOURCE_AUTHORIZATION) && request.redirect === 'follow'
    ? { redirect: 'error' } : undefined;
  return fetchResponse(request, opts, trusted);
}

export function replaceHtml(text, fromOrg, fromRepo, options = {}) {
  const { daMetadata = {}, replaceRelative = true } = options;
  let inner = text;

  if (fromOrg && fromRepo && replaceRelative) {
    const fromOrigin = `https://main--${fromRepo}--${fromOrg}.aem.live`;
    inner = text
      .replaceAll('./media', `${fromOrigin}/media`)
      .replaceAll('href="/', `href="${fromOrigin}/`);
  }

  let metadataHTML = '';
  if (Object.keys(daMetadata).length > 0) {
    // Values may be { content, text } from getElementMetadata or plain strings.
    const daRows = Object.entries(daMetadata)
      .map(([key, value]) => {
        const textContent = value?.text ?? value ?? '';
        return `<div><div>${key}</div><div>${textContent}</div></div>`;
      })
      .join('');
    metadataHTML = `\n  <div class="da-metadata">${daRows}</div>\n`;
  }

  return `
    <body>
      <header></header>
      <main>${inner}</main>
      ${metadataHTML}<footer></footer>
    </body>
  `;
}

export async function saveToDa(text, url, options = {}) {
  const { daMetadata = {}, replaceRelative = true } = options;
  const { org, repo, pathname } = url;
  const daPath = `/${org}/${repo}${pathname}`;
  const daHref = `https://da.live/edit#${daPath}`;

  const body = replaceHtml(text, org, repo, { daMetadata, replaceRelative });

  const blob = new Blob([body], { type: 'text/html' });
  const formData = new FormData();
  formData.append('data', blob);
  const opts = { method: 'PUT', body: formData };
  try {
    const daResp = await daFetch(`${DA_ORIGIN}/source${daPath}.html`, opts);
    return { daHref, daStatus: daResp.status, daResp, ok: daResp.ok };
  } catch {
    // eslint-disable-next-line no-console
    console.log(`Couldn't save ${url.daUrl}`);
    return null;
  }
}

function getBlob(url, content) {
  const body = url.type === 'json'
    ? content : replaceHtml(content, url.fromOrg, url.fromRepo);

  const type = url.type === 'json' ? 'application/json' : 'text/html';

  return new Blob([body], { type });
}

export async function saveAllToDa(url, content) {
  const { toOrg, toRepo, destPath, editPath, type } = url;

  const route = type === 'json' ? '/sheet' : '/edit';
  url.daHref = `https://da.live${route}#/${toOrg}/${toRepo}${editPath}`;

  const blob = getBlob(url, content);
  const body = new FormData();
  body.append('data', blob);
  const opts = { method: 'PUT', body };

  try {
    const resp = await daFetch(`${DA_ORIGIN}/source/${toOrg}/${toRepo}${destPath}`, opts);
    return resp.status;
  } catch {
    // eslint-disable-next-line no-console
    console.log(`Couldn't save ${destPath}`);
    return 500;
  }
}
