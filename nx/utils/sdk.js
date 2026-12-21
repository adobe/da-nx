import { setImsDetails, daFetch } from './daFetch.js';

let port2;

function isComparisonPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[%\\?#\s]/.test(path)
    || [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    return false;
  }
  const parts = path.slice(1).split('/');
  return parts.length >= 3 && parts.every((part) => part && !['.', '..'].includes(part));
}

function handleSdkResponse({ port, action, details }) {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const pending = {};
    const finish = (result) => {
      clearTimeout(pending.timer);
      port.removeEventListener('message', pending.listener);
      resolve(result);
    };
    pending.listener = ({ data }) => {
      if (data?.action !== 'sdkResponse' || data.requestId !== requestId) return;
      finish(typeof data.result?.ok === 'boolean'
        ? data.result : { ok: false, error: 'invalid-response' });
    };
    pending.timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), 15000);
    try {
      port.addEventListener('message', pending.listener);
      port.start();
      port.postMessage({ action, requestId, ...(details === undefined ? {} : { details }) });
    } catch {
      finish({ ok: false, error: 'disconnected' });
    }
  });
}

export function createHostActions({ port, capabilities = {} }) {
  const documentSubscribers = new Set();
  const turnSubscribers = new Set();
  const dataSubscribers = new Set();
  let lastData;
  let lastHtml;
  let lastBlockIndex;
  let lastEditable;

  const onLiveMessage = ({ data }) => {
    if (data?.action !== 'liveDocument' && data?.action !== 'liveSelection') return;
    const { selection } = data;
    if (!selection || (selection.blockIndex !== null
      && (!Number.isInteger(selection.blockIndex) || selection.blockIndex < 0))) return;
    if (data.action === 'liveDocument') {
      if (typeof data.html !== 'string') return;
      lastHtml = data.html;
      lastEditable = typeof data.editable === 'boolean' ? data.editable : undefined;
    } else if (lastHtml === undefined) return;
    lastBlockIndex = selection.blockIndex;
    documentSubscribers.forEach(({ callback }) => {
      try {
        callback({
          html: lastHtml,
          selection: { blockIndex: lastBlockIndex },
          ...(lastEditable === undefined ? {} : { editable: lastEditable }),
        });
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Live document subscriber failed:', error);
      }
    });
  };

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  // `json` is the whole structured content document, `{ metadata, data }`, or null.
  const isLiveData = (data) => data?.action === 'liveData'
    && typeof data.path === 'string'
    && (data.json === null || (isObject(data.json) && isObject(data.json.data)));

  const notifyData = ({ callback }) => {
    try {
      callback(lastData);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Live data subscriber failed:', error);
    }
  };

  const isDataSelection = (selection) => selection === null
    || (isObject(selection) && (selection.pointer === null || typeof selection.pointer === 'string'));

  const onDataMessage = ({ data }) => {
    if (!isLiveData(data)) return;
    lastData = {
      path: data.path,
      json: data.json,
      ...(isDataSelection(data.selection) && {
        selection: data.selection && { pointer: data.selection.pointer },
      }),
      ...(data.source === 'self' && { source: 'self' }),
    };
    dataSubscribers.forEach(notifyData);
  };

  // Field actions of the structured content editor; `path`, when given, must be the open document.
  const fieldRequest = (action, pointer, details) => {
    if (typeof pointer !== 'string' || !pointer.startsWith('/data')) {
      throw new TypeError('invalid-pointer');
    }
    if (capabilities[action] !== 1) {
      return Promise.resolve({
        ok: false,
        error: 'unsupported',
        message: `${action} needs the structured content editor`,
      });
    }
    return handleSdkResponse({ port, action, details: { pointer, ...details } });
  };
  const withPath = (options) => (options?.path === undefined ? {} : { path: options.path });

  const onTurnMessage = ({ data }) => {
    if (data?.action !== 'chatTurnCompleted'
      || !['completed', 'aborted', 'error'].includes(data.detail?.status)) return;
    turnSubscribers.forEach(({ callback }) => {
      try {
        callback(data.detail);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Chat turn subscriber failed:', error);
      }
    });
  };

  return {
    subscribeChatTurnCompleted: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('callback must be a function');
      if (capabilities.chatTurnCompleted !== 1) {
        throw new Error('Chat turn notifications are not supported by this host');
      }
      const subscriber = { callback };
      if (!turnSubscribers.size) {
        port.addEventListener('message', onTurnMessage);
        try {
          port.start();
          port.postMessage({ action: 'subscribeChatTurnCompleted' });
        } catch (error) {
          port.removeEventListener('message', onTurnMessage);
          throw error;
        }
      }
      turnSubscribers.add(subscriber);
      return () => {
        if (!turnSubscribers.delete(subscriber) || turnSubscribers.size) return;
        port.removeEventListener('message', onTurnMessage);
        try {
          port.postMessage({ action: 'unsubscribeChatTurnCompleted' });
        } catch {
          // The host may already have closed the port.
        }
      };
    },
    subscribeLiveData: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('callback must be a function');
      if (capabilities.liveData !== 1) {
        throw new Error('Live data is not supported by this host');
      }
      const subscriber = { callback };
      if (!dataSubscribers.size) {
        port.addEventListener('message', onDataMessage);
        try {
          port.start();
          port.postMessage({ action: 'subscribeLiveData' });
        } catch (error) {
          port.removeEventListener('message', onDataMessage);
          throw error;
        }
      }
      dataSubscribers.add(subscriber);
      if (lastData) notifyData(subscriber);
      return () => {
        if (!dataSubscribers.delete(subscriber) || dataSubscribers.size) return;
        port.removeEventListener('message', onDataMessage);
        lastData = undefined;
        try {
          port.postMessage({ action: 'unsubscribeLiveData' });
        } catch {
          // The host may already have closed the port.
        }
      };
    },
    setSelection: (pointer, options) => fieldRequest('setSelection', pointer, {
      ...withPath(options),
      ...(options?.focus === false && { focus: false }),
    }),
    setValue: (pointer, value, options = {}) => fieldRequest('setValue', pointer, {
      value: value === undefined ? null : value,
      ...('expected' in options && { expected: options.expected === undefined ? null : options.expected }),
      ...withPath(options),
    }),
    makeDraggable: async (options) => {
      const { makeDraggable } = await import('./sdk/drag.js');
      return makeDraggable({
        ...options,
        port,
        supported: capabilities.dragDrop === 1,
        request: (action, details) => handleSdkResponse({ port, action, details }),
      });
    },
    sendHTML: (html, options = {}) => {
      if (typeof html !== 'string' || (options.replace !== undefined && typeof options.replace !== 'boolean')) {
        throw new TypeError('invalid-html');
      }
      if (!options.replace) {
        port.postMessage({ action: 'sendHTML', details: html });
        return undefined;
      }
      if (capabilities.sendHTMLReplace !== 1) {
        return Promise.resolve({ ok: false, error: 'unsupported' });
      }
      return handleSdkResponse({
        port,
        action: 'sendHTML',
        details: {
          html,
          replace: true,
          ...(options.expected === undefined ? {} : { expected: options.expected }),
        },
      }).then((result) => {
        if (result.ok && ((typeof result.html !== 'string' && result.html !== null) || !result.selection
          || (result.selection.blockIndex !== null
            && (!Number.isSafeInteger(result.selection.blockIndex)
              || result.selection.blockIndex < 0)))) {
          return { ok: false, error: 'invalid-response' };
        }
        return result;
      });
    },
    openComparison: (options = {}) => {
      const { candidate, baseline } = options ?? {};
      if ((!['document', 'preview'].includes(candidate) && !isComparisonPath(candidate))
        || (baseline !== 'live' && !isComparisonPath(baseline))) {
        throw new TypeError('invalid-comparison');
      }
      port.postMessage({ action: 'openComparison', details: { candidate, baseline } });
    },
    closeComparison: () => { port.postMessage({ action: 'closeComparison' }); },
    saveDocument: () => handleSdkResponse({ port, action: 'saveDocument' }),
    getSelection: async () => {
      const result = await handleSdkResponse({ port, action: 'getSelection' });
      if (result.ok && typeof result.html === 'string') return result.html;
      // Rejects with a string, as getSelection always has.
      const reason = !result.ok && typeof result.error === 'string' ? result.error : 'invalid-response';
      throw reason;
    },
    subscribeLiveDocument: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('callback must be a function');
      const subscriber = { callback };
      if (!documentSubscribers.size) {
        port.addEventListener('message', onLiveMessage);
        try {
          port.start();
          port.postMessage({ action: 'subscribeLiveDocument' });
        } catch (error) {
          port.removeEventListener('message', onLiveMessage);
          throw error;
        }
      }
      documentSubscribers.add(subscriber);
      const unsubscribe = () => {
        if (!documentSubscribers.delete(subscriber) || documentSubscribers.size) return;
        port.removeEventListener('message', onLiveMessage);
        lastHtml = undefined;
        lastBlockIndex = undefined;
        lastEditable = undefined;
        try {
          port.postMessage({ action: 'unsubscribeLiveDocument' });
        } catch {
          // The host may have closed the port; local subscription state is already cleared.
        }
      };
      if (lastHtml !== undefined) {
        try {
          callback({
            html: lastHtml,
            selection: { blockIndex: lastBlockIndex },
            ...(lastEditable === undefined ? {} : { editable: lastEditable }),
          });
        } catch (error) {
          unsubscribe();
          throw error;
        }
      }
      return unsubscribe;
    },
  };
}

function sendText(text) {
  port2.postMessage({ action: 'sendText', details: text });
}

function setTitle(text) {
  port2.postMessage({ action: 'setTitle', details: text });
}

function setHref(href) {
  port2.postMessage({ action: 'setHref', details: href });
}

function setHash(hash) {
  port2.postMessage({ action: 'setHash', details: hash });
}

function closeLibrary() {
  port2.postMessage({ action: 'closeLibrary' });
}

function setPrompt(text, { autoSend = false } = {}) {
  port2.postMessage({ action: 'setPrompt', details: { text, autoSend } });
}

function showPanel(name) {
  port2.postMessage({ action: 'showPanel', details: name });
}

const DA_SDK = (() => new Promise((resolve) => {
  let initialized = false;
  window.addEventListener('message', (e) => {
    if (!e.data) return;

    // The parent's init message carries a transferred MessagePort and
    // `ready: true`. Filtering on both lets us ignore stray messages from
    // browser extensions, devtools content scripts, IMS, analytics, etc.,
    // any of which can otherwise win the race in the ~750ms before the
    // parent posts and resolve the SDK with a context-less payload.
    if (!initialized && e.data.ready && e.ports?.length) {
      initialized = true;
      [port2] = e.ports;
      setTitle(document.title);

      if (e.data.token) {
        setImsDetails(e.data.token);
      }

      const actions = {
        ...createHostActions({ port: port2, capabilities: e.data.capabilities }),
        daFetch,
        sendText,
        setHref,
        setHash,
        closeLibrary,
        setPrompt,
        showPanel,
      };

      resolve({ ...e.data, actions });
      return;
    }

    // Subsequent messages (e.g., token refresh) — keep IMS details current
    // but do not re-resolve or rebind port2.
    if (initialized && e.data.token) {
      setImsDetails(e.data.token);
    }
  });
}))();

export default DA_SDK;
