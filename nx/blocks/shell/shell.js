/**
 * Shell module for handling iframe-based content loading and communication
 * @module shell
 */

import { IMS_ORIGIN, loadIms } from '../../../nx2/utils/ims.js';
import { getOrgId } from '../../../nx2/utils/ims-org.js';
import { getConfig, loadStyle } from '../../../nx2/scripts/nx.js';
import { DA_ORIGIN } from '../../public/utils/constants.js';
import { getLivePreviewUrl, livePreviewLogin } from '../../utils/utils.js';
import { getSiteOrigin, isValidSiteIdentifier } from '../../../nx2/utils/site-origin.js';

const IMS_DETAILS = await loadIms();

const TRUSTED_ORGS = ['adobe'];
// Trusted apps keyed by `org/repo`.
const TRUSTED_APPS = ['adobe-commerce/storefront-tools', 'adobe-rnd/aem-apps'];

/**
 * Parses the current URL to extract view, organization, repository, reference,
 * path, search, and hash information
 * @returns {Object} Object containing parsed URL components
 * @property {string} view - The view type (defaults to 'fullscreen')
 * @property {string} org - Organization name from URL
 * @property {string} repo - Repository name from URL
 * @property {string} ref - Reference/branch name (defaults to 'main')
 * @property {string} path - Path components joined with '/'
 * @property {string} search - Original search query string
 * @property {string} hash - Original hash fragment from the URL
 */
function getParts() {
  // Get path parts
  const view = 'fullscreen';
  const { pathname, search, hash } = window.location;
  const pathSplit = pathname.split('/');
  pathSplit.splice(0, 2);
  const [org, repo, ...path] = pathSplit;
  const ref = new URLSearchParams(search).get('ref') || 'main';
  return {
    view,
    org,
    repo,
    ref,
    path: path.join('/'),
    search,
    hash,
    daOrigin: DA_ORIGIN,
    imsOrigin: IMS_ORIGIN,
  };
}

/**
 * Constructs the appropriate URL based on the reference type, forwarding parent
 * search params to the iframe
 * @param {boolean} [usePreview] - Load from preview.da.live (authenticated) instead
 * of the public aem.live host
 * @returns {string} The constructed URL for the iframe
 */
function getUrl(usePreview) {
  const {
    org, repo, ref, path, search, hash,
  } = getParts();
  if (ref === 'local') return `http://localhost:3000/${path}.html${search}${hash}`;
  if (usePreview) return `${getLivePreviewUrl(org, repo, ref)}/${path}.html${search}${hash}`;
  return `${getSiteOrigin({
    org, site: repo, ref, domain: 'aem.live',
  })}/${path}.html${search}${hash}`;
}

/**
 * Handles iframe load event and sets up message channel communication
 * @param {Object} event - Load event object
 * @param {HTMLIFrameElement} event.target - The loaded iframe element
 * @param {string} appOrigin - Origin the iframe was loaded from; the token is only sent there
 */
function handleLoad({ target }, panels, appOrigin) {
  const channel = new MessageChannel();
  const { port1, port2 } = channel;
  const connection = panels?.connect(port1);
  let disconnected = false;

  port1.onmessage = (e) => {
    if (e.data.action === 'setTitle') {
      document.title = e.data.details;
    }
    if (e.data.action === 'setHash') {
      window.location.hash = e.data.details;
    }
    connection?.onMessage(e.data);
  };

  const timer = setTimeout(async () => {
    try {
      await panels?.ready();
      if (disconnected || !target.isConnected) return;
      const imsOrg = getOrgId(IMS_DETAILS.projectedProductContext);
      target.contentWindow.postMessage({
        ready: true,
        token: IMS_DETAILS.accessToken?.token,
        email: IMS_DETAILS.email,
        ...(imsOrg && { imsOrg }),
        context: getParts(),
        ...(panels && { capabilities: panels.capabilities }),
      }, appOrigin, [port2]);
    } catch (error) {
      getConfig().log(error);
    }
  }, 750);
  return () => {
    disconnected = true;
    clearTimeout(timer);
    connection?.destroy();
    port1.close();
    port2.close();
  };
}

async function createIframe(el, panels) {
  if (!document.querySelector('header')) document.body.classList.add('no-shell');
  const { org, repo, ref } = getParts();
  // Prefer authenticated preview.da.live; fall back to public aem.live when the
  // user is anonymous or the login handshake fails.
  const usePreview = ref !== 'local' && await livePreviewLogin(org, repo, ref, IMS_DETAILS);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('allow', 'clipboard-write *');
  const src = getUrl(usePreview);
  const appOrigin = new URL(src).origin;
  let disconnect;
  iframe.addEventListener('load', (event) => {
    disconnect?.();
    disconnect = handleLoad(event, panels, appOrigin);
  });
  iframe.src = src;
  el.append(iframe);
}

function isAppTrusted(org, repo, ref) {
  if (TRUSTED_ORGS.includes(org)) return true;
  if (TRUSTED_APPS.includes(`${org}/${repo}`)) return true;

  const trustedApps = JSON.parse(localStorage.getItem('trustedApps') || '{}');
  const appKey = `${org}/${repo}/${ref}`;
  return trustedApps[appKey] === true;
}

function trustApp(org, repo, ref) {
  const trustedApps = JSON.parse(localStorage.getItem('trustedApps') || '{}');
  const appKey = `${org}/${repo}/${ref}`;
  trustedApps[appKey] = true;
  localStorage.setItem('trustedApps', JSON.stringify(trustedApps));
}

async function showDisclaimer(el, panels) {
  if (getConfig().nxBase) {
    await import('../../../nx2/public/sl/components.js');
  } else {
    await import('../../public/sl/components.js');
  }
  const { org, repo, ref, path } = getParts();
  const appName = path.split('/').pop();
  const disclaimer = document.createElement('div');
  disclaimer.classList.add('disclaimer');
  disclaimer.innerHTML = `
    <sl-dialog>
      <div class="nx-dialog">
        <h2>Warning</h2>
        <div>
        </div>
        <p>You are about to access an app named <b data-app-name></b> hosted by <b data-app-host></b>.<br>
        Make sure you trust the host <b data-app-host></b>. Their app may take any action on your behalf, including <b>deleting content</b> you have access to.</p>
        <p class="development-warning"><b>Note:</b> You are accessing a development version of the app on branch <b data-app-ref></b>.</p>
        <p><b>Are you sure you want to continue?</b></p>
        <div class="nx-button-group">
          <sl-button class="negative outline" name="continue">Continue</sl-button>
          <sl-button name="cancel">Cancel</sl-button>
        </div>
      </div>
    </sl-dialog>
  `;
  disclaimer.querySelector('[data-app-name]').textContent = appName;
  disclaimer.querySelectorAll('[data-app-host]').forEach((host) => {
    host.textContent = `${org}/${repo}`;
  });
  if (ref === 'main') {
    disclaimer.querySelector('.development-warning').remove();
  } else {
    disclaimer.querySelector('[data-app-ref]').textContent = ref;
  }
  document.body.appendChild(disclaimer);
  disclaimer.querySelector('sl-button[name="continue"]').addEventListener('click', () => {
    trustApp(org, repo, ref);
    createIframe(el, panels);
    disclaimer.remove();
  });
  disclaimer.querySelector('sl-button[name="cancel"]').addEventListener('click', () => {
    disclaimer.remove();
    window.location = '/';
  });
  disclaimer.querySelector('sl-dialog').showModal();
  setTimeout(() => {
    disclaimer.querySelector('sl-button[name="cancel"]').focus();
  }, 400);
}

/**
 * Initializes the shell by showing a disclaimer, and if approved, creating an iframe
 * @param {HTMLElement} el - The container element for the iframe
 */
export default async function init(el) {
  const { org, repo, ref } = getParts();
  // These become host labels; anything else could send the app and the token elsewhere.
  if (![org, repo, ref].every(isValidSiteIdentifier)) {
    el.textContent = 'Invalid app URL.';
    return;
  }
  let panels;
  if (getConfig().nxBase) {
    const style = await loadStyle(import.meta.url);
    if (!document.adoptedStyleSheets.includes(style)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
    }
    const { setupPanels } = await import('./panels.js');
    panels = await setupPanels({ org, repo });
  }

  if (isAppTrusted(org, repo, ref)) {
    await createIframe(el, panels);
  } else {
    await showDisclaimer(el, panels);
  }
}
