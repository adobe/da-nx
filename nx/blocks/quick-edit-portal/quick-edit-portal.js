import { signIn, handlePreview, getImageCookie } from './src/utils.js';
import { getInitSite, loadDocSource } from './src/source.js';
import createProse from './src/prose.js';
import {
  updateDocument, updateCursors, updateState, handleUndoRedo, getEditor, handleCursorMove,
} from './src/render.js';
import { handleImageReplace } from './src/images.js';
import { MESSAGE_TYPES } from '../../utils/message-types.js';

// CURSOR_MOVE too: it leaves a read-only view on old text, which then replaces the shared one.
const WRITE_MESSAGES = new Set([
  MESSAGE_TYPES.NODE_UPDATE, MESSAGE_TYPES.IMAGE_REPLACE, MESSAGE_TYPES.HISTORY,
  MESSAGE_TYPES.CURSOR_MOVE,
]);

function onMessage(e, ctx) {
  const { type, payload = {} } = e.data ?? {};

  if (WRITE_MESSAGES.has(type) && !ctx.canWrite) return;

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
  ctx.canWrite = view.editable;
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
    canWrite: false,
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
      const { org: owner, site: repo } = await getInitSite(config);

      if (!owner || !repo) {
        return;
      }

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
      const ready = { type: MESSAGE_TYPES.READY };
      if (ctx.view) ready.payload = { canWrite: ctx.canWrite };
      port.postMessage(ready);
    }
  }
  // set up message channel
  window.addEventListener('message', initPort);
}
