import { signIn, handlePreview, getImageCookie } from './src/utils.js';
import { getInitSite, isPagePath, loadDocSource } from './src/source.js';
import createProse from './src/prose.js';
import {
  updateDocument, updateCursors, updateState, handleUndoRedo, getEditor, handleCursorMove,
} from './src/render.js';
import { handleImageReplace } from './src/images.js';
import { getOriginScope, isPreviewHost, isSiteInScope } from './src/origin.js';
import { MESSAGE_TYPES } from '../../utils/message-types.js';

function onMessage(e, ctx) {
  const { type, payload = {} } = e.data ?? {};

  if (type === MESSAGE_TYPES.CURSOR_MOVE) {
    handleCursorMove(payload, ctx);
  } else if (type === MESSAGE_TYPES.RELOAD) {
    updateDocument(ctx);
  } else if (type === MESSAGE_TYPES.IMAGE_REPLACE) {
    handleImageReplace(payload, ctx);
  } else if (type === MESSAGE_TYPES.GET_EDITOR) {
    getEditor(payload, ctx);
  } else if (type === MESSAGE_TYPES.NODE_UPDATE) {
    updateState(payload, ctx);
  } else if (type === MESSAGE_TYPES.HISTORY) {
    handleUndoRedo(payload, ctx);
  } else if (type === MESSAGE_TYPES.PREVIEW) {
    handlePreview(ctx);
  }
}

async function initProse(owner, repo, path, el, ctx) {
  const { sourceUrl, permissions } = await loadDocSource({
    org: owner, site: repo, pathname: path,
  });
  if (!sourceUrl) return;

  const { proseEl, wsProvider, view } = createProse({
    path: sourceUrl,
    permissions,
    rerenderPage: () => updateDocument(ctx),
    updateCursors: () => updateCursors(ctx),
    getEditor: (data) => getEditor(data, ctx),
  });

  el.append(proseEl);

  ctx.view = view;
  ctx.wsProvider = wsProvider;
}

export default async function decorate(el) {
  el.innerHTML = 'Waiting for connection...';
  const bootstrapMode = new URLSearchParams(window.location.search)
    .get('controller') === 'bootstrap';

  const ctx = {
    owner: null,
    repo: null,
    path: null,
    port: null,
    suppressRerender: false,
  };
  let bootstrapPromise;
  let bootstrapComplete = false;
  let editorPromise;
  let editorPort;

  await signIn();

  async function initPort(e) {
    const isInit = e.data?.type === MESSAGE_TYPES.INIT;
    if (isInit) {
      const [port] = e.ports;

      const { config, location } = e.data.payload ?? {};
      const path = location?.pathname;
      if (!isPagePath(path)) return;

      const { org: owner, site: repo } = await getInitSite(config);

      if (!owner || !repo) {
        return;
      }

      const scope = getOriginScope(e.origin);
      const isAllowed = scope
        ? isSiteInScope(scope, owner, repo)
        : await isPreviewHost({ origin: e.origin, org: owner, site: repo });
      if (!isAllowed) return;

      const isOtherDoc = ctx.path
        && (ctx.owner !== owner || ctx.repo !== repo || ctx.path !== path);
      if (isOtherDoc) return;

      ctx.owner = owner;
      ctx.repo = repo;
      ctx.path = path;

      if (bootstrapMode && !bootstrapComplete) {
        bootstrapPromise ||= getImageCookie(owner, repo);
        let cookieResp;
        try {
          cookieResp = await bootstrapPromise;
        } catch (error) {
          bootstrapPromise = undefined;
          // eslint-disable-next-line no-console
          console.error('Failed to initialize authenticated quick-edit preview', error);
          return;
        }
        if (!cookieResp?.ok) {
          bootstrapPromise = undefined;
          // eslint-disable-next-line no-console
          console.error('Failed to initialize authenticated quick-edit preview');
          return;
        }
        bootstrapComplete = true;
        port.postMessage({ type: MESSAGE_TYPES.READY });
        return;
      }

      editorPort = port;
      editorPromise ||= (async () => {
        el.innerHTML = '';
        if (!bootstrapComplete) {
          const cookieResp = await getImageCookie(owner, repo);
          bootstrapComplete = !!cookieResp?.ok;
        }
        await initProse(owner, repo, path, el, ctx);
      })();
      try {
        await editorPromise;
      } catch (error) {
        editorPromise = undefined;
        port.close();
        // eslint-disable-next-line no-console
        console.error('Failed to open the document for quick edit', error);
        return;
      }
      if (editorPort !== port) {
        port.close();
        return;
      }

      // Going forward, all messages will be sent via the port
      ctx.port = port;
      ctx.syncedDoc = undefined;
      port.onmessage = (event) => onMessage(event, ctx);

      // Tell the other side we are ready
      port.postMessage({ type: MESSAGE_TYPES.READY });
    }
  }
  // set up message channel
  window.addEventListener('message', initPort);
}
