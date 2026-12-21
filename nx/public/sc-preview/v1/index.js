/*
 * Structured content preview SDK, website side.
 *
 *   import { connect } from 'https://da.live/nx/public/sc-preview/v1/index.js';
 *   const preview = await connect();          // null outside the editor: behave as in production
 *   preview?.onRecord('/roasts/decaf', (data) => render(data));
 *
 * `connect` only says hello to a framing parent and waits for a welcome from a trusted host.
 * Nothing is read from the URL and nothing changes when the site is not framed by the editor.
 */
import {
  TYPES, isMessage, isTrustedOrigin, message, normalizePath,
} from './protocol.js';

export { normalizePath } from './protocol.js';

export const DEFAULT_HOSTS = Object.freeze(['https://da.live']);
const CAPABILITIES = Object.freeze(['record', 'selection', 'select']);

function createConnection(port, origin) {
  const recordListeners = new Set();
  const selectionListeners = new Set();
  let record = null;
  let selection = null;
  let closed = false;

  const post = (type, fields) => { if (!closed) port.postMessage(message(type, fields)); };

  const matches = (filter, path) => !filter || filter === path;

  /**
   * Gives `current` to the listeners of its path. The host learns the record is shown only when
   * a listener took it and every one of them succeeded: no listener, or a failed render, is not
   * an edit on screen.
   */
  const show = async (current, listeners) => {
    const results = listeners
      .filter((listener) => matches(listener.path, current.path))
      .map((listener) => {
        try {
          return Promise.resolve(listener.callback(current.data, current));
        } catch (error) {
          return Promise.reject(error);
        }
      });
    if (!results.length) return;
    const settled = await Promise.allSettled(results);
    // A newer record may have arrived while this one rendered; acking it again is harmless.
    if (settled.every(({ status }) => status === 'fulfilled')) post(TYPES.ACK, { rev: current.rev });
  };

  const onRecordMessage = (current) => {
    record = current;
    show(current, [...recordListeners]);
  };

  port.addEventListener('message', ({ data }) => {
    if (closed || !isMessage(data)) return;
    if (data.type === TYPES.RECORD && Number.isInteger(data.rev)) {
      onRecordMessage({
        rev: data.rev,
        path: normalizePath(data.path),
        schema: data.schema || '',
        data: data.data ?? null,
      });
    } else if (data.type === TYPES.SELECTION) {
      selection = { path: normalizePath(data.path), pointer: data.pointer || '' };
      selectionListeners.forEach((callback) => callback(selection));
    }
  });
  port.start();

  const subscribe = (set, item) => {
    set.add(item);
    return () => set.delete(item);
  };

  return {
    /** Origin of the editor that welcomed this page. */
    origin,
    /** The latest record, or null before the first one. */
    get record() { return record; },
    get selection() { return selection; },

    /**
     * Calls `callback(data, record)` for each record of `path` (every record without a path),
     * now if one has arrived already. The host learns the record is shown once the callback,
     * or the promise it returns, resolves; throw or reject when the record could not be shown.
     * Returns an unsubscribe function.
     */
    onRecord(path, callback) {
      const listener = typeof path === 'function'
        ? { path: '', callback: path }
        : { path: normalizePath(path), callback };
      if (record) {
        Promise.resolve().then(() => recordListeners.has(listener) && show(record, [listener]));
      }
      return subscribe(recordListeners, listener);
    },

    /** Calls `callback({ path, pointer })` when the author selects a field in the editor. */
    onSelection(callback) {
      return subscribe(selectionListeners, callback);
    },

    /** Tells the editor the author clicked the element showing `pointer` of `path`. */
    select({ path, pointer }) {
      post(TYPES.SELECT, { path: normalizePath(path), pointer: pointer || '' });
    },

    /**
     * Returns `items` with the edited record merged into the item it replaces, for lists
     * the site fetched itself (an index, a search, a feed). Other items are left as they are.
     */
    overlay(items, {
      pathOf = (item) => item?.path,
      merge = (item, data) => ({ ...item, ...data }),
    } = {}) {
      if (!record?.data || !Array.isArray(items)) return items;
      return items.map((item) => (
        normalizePath(pathOf(item)) === record.path ? merge(item, record.data) : item
      ));
    },

    close() {
      closed = true;
      recordListeners.clear();
      selectionListeners.clear();
      port.close();
    },
  };
}

/**
 * Says hello to the framing parent and resolves with a connection once a trusted host
 * welcomes this page, or with null: when not framed, or after `timeout` ms without a welcome.
 *
 * @param {object} [options]
 * @param {Array<string|RegExp>} [options.hosts] Origins allowed to preview this site.
 * @param {number} [options.timeout] How long to wait for a welcome, in ms.
 * @param {Window} [options.win] The page's window (tests).
 */
export function connect({ hosts = DEFAULT_HOSTS, timeout = 3000, win = window } = {}) {
  if (!win.parent || win.parent === win) return Promise.resolve(null);

  return new Promise((resolve) => {
    let timer;
    const onMessage = (event) => {
      if (event.source !== win.parent || !isMessage(event.data, TYPES.WELCOME)) return;
      if (!isTrustedOrigin(event.origin, hosts) || !event.ports?.[0]) return;
      win.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(createConnection(event.ports[0], event.origin));
    };
    win.addEventListener('message', onMessage);
    timer = setTimeout(() => {
      win.removeEventListener('message', onMessage);
      resolve(null);
    }, timeout);
    // The hello carries no data, so it can go to any parent; only the welcome is checked.
    win.parent.postMessage(message(TYPES.HELLO, { capabilities: CAPABILITIES }), '*');
  });
}
