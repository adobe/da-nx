/*
 * Structured content preview SDK, host side: used by the editor or an extension that frames
 * a website and streams it the record being edited.
 *
 *   const host = createPreviewHost({ frame, origin: new URL(url).origin, onStatus, onSelect });
 *   host.sendRecord({ path, schema, data });   // after every change, unsaved included
 *   host.setMode('select');                    // clicks on the page select fields
 *   host.setMode('edit');                      // ... or edit their text in place
 *   host.destroy();
 */
import {
  TYPES, isMessage, message, normalizePath,
} from './protocol.js';

/**
 * Status, as reported to `onStatus`:
 * - connecting:    waiting for the framed page to say hello, then for it to show a record
 * - live:          the page has shown the latest record
 * - lagging:       the page has not shown the latest record within `lagAfter` ms of the oldest
 *                  record it has not shown yet
 * - not-listening: no hello within `helloTimeout` ms; the page shows its own content only
 */
export const STATUS = Object.freeze({
  CONNECTING: 'connecting',
  LIVE: 'live',
  LAGGING: 'lagging',
  NOT_LISTENING: 'not-listening',
});

const CAPABILITIES = Object.freeze(['record', 'selection', 'select', 'mode', 'edit']);

/** What a click on a tagged element does: nothing special, select its field, or edit it. */
export const MODES = Object.freeze(['browse', 'select', 'edit']);

/**
 * @param {object} options
 * @param {HTMLIFrameElement} options.frame The iframe showing the website.
 * @param {string} options.origin The website's exact origin; nothing is sent anywhere else.
 * @param {(selection: {path: string, pointer: string, focus?: false}) => void} [options.onSelect]
 *   `focus` is false when the author edits the field on the page: show it, keep the focus there.
 * @param {(edit: {path: string, pointer: string, value: string}) => void} [options.onEdit]
 *   Text the author typed on the page, in edit mode; apply it as the author's input.
 * @param {(status: string) => void} [options.onStatus]
 * @param {(selectable: boolean) => void} [options.onSelectable] Whether the page has turned on
 *   click to edit; false again when it goes away (reload, navigation), until a page does so again.
 * @param {number} [options.helloTimeout]
 * @param {number} [options.lagAfter]
 * @param {Window} [options.win] The host's window (tests).
 */
export function createPreviewHost({
  frame, origin, onSelect, onEdit, onStatus, onSelectable, helloTimeout = 4000, lagAfter = 1000,
  win = window,
}) {
  let port = null;
  let status = '';
  let rev = 0;
  let record = null;
  let selection = null;
  let ackedRev = 0;
  let mode = 'browse';
  let selectable = false;
  let pageCapabilities = [];
  let helloTimer;
  let lagTimer;

  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    onStatus?.(status);
  };

  const send = (type, fields) => port?.postMessage(message(type, fields));
  const sendMode = () => send(TYPES.MODE, { select: mode !== 'browse', edit: mode === 'edit' });

  const setSelectable = (next) => {
    if (next === selectable) return;
    selectable = next;
    onSelectable?.(selectable);
  };

  const stopLagTimer = () => {
    clearTimeout(lagTimer);
    lagTimer = null;
  };

  // Measured from the oldest record not shown yet: a fast stream of edits must not keep
  // restarting it, or a page that falls behind would never be reported as lagging.
  const sendLatestRecord = () => {
    if (!record) return;
    send(TYPES.RECORD, record);
    if (lagTimer) return;
    lagTimer = setTimeout(() => {
      lagTimer = null;
      if (ackedRev < record.rev) setStatus(STATUS.LAGGING);
    }, lagAfter);
  };

  // Waits for a hello: from now, or again from when the frame has loaded a new page.
  const waitForHello = () => {
    clearTimeout(helloTimer);
    setStatus(STATUS.CONNECTING);
    helloTimer = setTimeout(() => setStatus(STATUS.NOT_LISTENING), helloTimeout);
  };

  // Only the page ends its connection: it says bye when it goes away, and hello when it is back.
  const disconnect = () => {
    port?.close();
    port = null;
    pageCapabilities = [];
    ackedRev = 0;
    stopLagTimer();
    setSelectable(false);
    waitForHello();
  };

  const onFrameLoad = () => {
    if (!port) waitForHello();
  };

  const onPortMessage = ({ data }) => {
    if (!isMessage(data)) return;
    if (data.type === TYPES.BYE) {
      disconnect();
      return;
    }
    if (data.type === TYPES.ACK && Number.isInteger(data.rev)) {
      ackedRev = Math.max(ackedRev, data.rev);
      if (!record || ackedRev >= record.rev) {
        stopLagTimer();
        setStatus(STATUS.LIVE);
      }
    } else if (data.type === TYPES.SELECT) {
      onSelect?.({
        path: normalizePath(data.path),
        pointer: data.pointer || '',
        ...(data.focus === false && { focus: false }),
      });
    } else if (data.type === TYPES.SELECTABLE) {
      setSelectable(true);
    } else if (data.type === TYPES.EDIT && mode === 'edit'
      && typeof data.pointer === 'string' && typeof data.value === 'string') {
      onEdit?.({ path: normalizePath(data.path), pointer: data.pointer, value: data.value });
    }
  };

  const onWindowMessage = (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (!isMessage(event.data, TYPES.HELLO)) return;
    // A new hello is a new document (the page reloaded or navigated): start a fresh channel.
    port?.close();
    pageCapabilities = Array.isArray(event.data.capabilities) ? event.data.capabilities : [];
    const channel = new MessageChannel();
    port = channel.port1;
    port.addEventListener('message', onPortMessage);
    port.start();
    clearTimeout(helloTimer);
    ackedRev = 0;
    setSelectable(false);
    frame.contentWindow.postMessage(
      message(TYPES.WELCOME, {
        capabilities: CAPABILITIES,
        ...(typeof event.data.id === 'string' && { id: event.data.id }),
      }),
      origin,
      [channel.port2],
    );
    stopLagTimer();
    // Live only once the page confirms it shows the record, not when it merely connects.
    if (record) setStatus(STATUS.CONNECTING);
    else setStatus(STATUS.LIVE);
    sendLatestRecord();
    if (selection) send(TYPES.SELECTION, selection);
    sendMode();
  };

  win.addEventListener('message', onWindowMessage);
  frame.addEventListener('load', onFrameLoad);
  waitForHello();

  return {
    get status() { return status; },
    /** Whether the page has turned on click to edit. */
    get selectable() { return selectable; },
    /** Whether the page can also edit its text in place (edit mode). */
    get editable() { return selectable && pageCapabilities.includes('edit'); },
    get mode() { return mode; },

    /** Sends the edited record; only the latest one matters, so call it after every change. */
    sendRecord({ path, schema = '', data }) {
      rev += 1;
      record = { rev, path: normalizePath(path), schema, data: data ?? null };
      if (port) sendLatestRecord();
    },

    /** Tells the page which field the author is on; `pointer` points into `data`. */
    sendSelection({ path, pointer }) {
      selection = { path: normalizePath(path), pointer: pointer || '' };
      send(TYPES.SELECTION, selection);
    },

    /**
     * 'select': a click on a tagged element selects its field and the page doesn't react.
     * 'edit': the same, and a click on a text field edits it in place (see `onEdit`).
     * 'browse': the page works as usual.
     */
    setMode(next) {
      mode = MODES.includes(next) ? next : 'browse';
      sendMode();
    },

    /** Same as `setMode(on ? 'select' : 'browse')`. */
    setSelectMode(on) {
      this.setMode(on ? 'select' : 'browse');
    },

    destroy() {
      win.removeEventListener('message', onWindowMessage);
      frame.removeEventListener('load', onFrameLoad);
      clearTimeout(helloTimer);
      stopLagTimer();
      port?.close();
      port = null;
    },
  };
}
