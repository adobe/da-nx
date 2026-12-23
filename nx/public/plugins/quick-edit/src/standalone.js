import { MESSAGE_TYPES } from '../../../../utils/message-types.js';

export function isStandaloneShell(href) {
  const url = new URL(href);
  return url.origin.endsWith('.aem.page')
    && url.searchParams.get('controller') !== 'parent';
}

export function getQuickEditPortalSrc(href, { bootstrap = false } = {}) {
  const url = new URL(href);
  let ref = url.searchParams.get('quick-edit');
  // The da.live portal does not accept localhost, so local pages use the main branch portal.
  if ((!ref || ref === 'on') && url.hostname === 'localhost') ref = 'main';
  const portalUrl = new URL(!ref || ref === 'on'
    ? 'https://da.live/plugins/quick-edit'
    : 'https://main--da-live--adobe.aem.live/plugins/quick-edit');
  if (ref && ref !== 'on') portalUrl.searchParams.set('nx', ref);
  if (bootstrap) portalUrl.searchParams.set('controller', 'bootstrap');
  return portalUrl.href;
}

export function getQuickEditPreviewSrc(href) {
  const url = new URL(href);
  url.hostname = url.hostname.replace(/\.aem\.page$/, '.preview.da.live');
  if (!url.searchParams.has('quick-edit')) url.searchParams.set('quick-edit', 'on');
  url.searchParams.set('controller', 'parent');
  return url.href;
}

const NAME = '[a-z0-9]+(?:-[a-z0-9]+)*';
const PAGE_HOST = new RegExp(`^${NAME}--(${NAME})--(${NAME})\\.(?:aem\\.page|preview\\.da\\.live)$`);

export function withPageDefaults({ detail, href }) {
  if (detail.config?.mountpoint) return detail;
  const url = new URL(href);
  const [, site, org] = url.hostname.match(PAGE_HOST) ?? [];
  if (!site) return detail;
  return {
    ...detail,
    config: { ...detail.config, mountpoint: `https://content.da.live/${org}/${site}/` },
    location: detail.location ?? { pathname: url.pathname },
  };
}

export function getStandaloneConfig(config) {
  return {
    ...config,
    canWrite: config?.canWrite ?? true,
  };
}

function flushControllerQueue(ctx) {
  if (!ctx.initialized || !ctx.port) return;
  ctx.queue.splice(0).forEach((data) => ctx.port.postMessage(data));
}

export function relayControllerMessage({ data, source, target }) {
  if (data?.type === MESSAGE_TYPES.READY) source.initialized = true;

  if (target.initialized && target.port) {
    target.port.postMessage(data);
  } else {
    target.queue.push(data);
  }

  flushControllerQueue(source);
}
