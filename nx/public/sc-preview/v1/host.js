/*
 * Structured content preview SDK, host side: used by the editor or an extension that frames
 * a website and streams it the record being edited.
 *
 *   const host = createPreviewHost({ frame, origin: new URL(url).origin, onStatus, onSelect });
 *   host.sendRecord({ path, schema, data });   // after every change, unsaved included
 *   host.setSelectMode(true);                  // clicks on the page select fields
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

const CAPABILITIES = Object.freeze(['record', 'selection', 'select', 'mode']);

/**
 * @param {object} options
 * @param {HTMLIFrameElement} options.frame The iframe showing the website.
 * @param {string} options.origin The website's exact origin; nothing is sent anywhere else.
 * @param {(selection: {path: string, pointer: string}) => void} [options.onSelect]
 * @param {(status: string) => void} [options.onStatus]
 * @param {(selectable: boolean) => void} [options.onSelectable] Whether the page has turned on
 *   click to edit; false again when it reloads, until it does so again.
 * @param {number} [options.helloTimeout]
 * @param {number} [options.lagAfter]
 * @param {Window} [options.win] The host's window (tests).
 */
export function createPreviewHost({
  frame, origin, onSelect, onStatus, onSelectable, helloTimeout = 4000, lagAfter = 1000,
  win = window,
}) {
  let port = null;
  let status = '';
  let rev = 0;
  let record = null;
  let selection = null;
  let ackedRev = 0;
  let selectMode = false;
  let scale = 1;
  let selectable = false;
  let helloAt = 0;
  let helloTimer;
  let lagTimer;

  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    onStatus?.(status);
  };

  const send = (type, fields) => port?.postMessage(message(type, fields));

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

  const onPortMessage = ({ data }) => {
    if (!isMessage(data)) return;
    if (data.type === TYPES.ACK && Number.isInteger(data.rev)) {
      ackedRev = Math.max(ackedRev, data.rev);
      if (!record || ackedRev >= record.rev) {
        stopLagTimer();
        setStatus(STATUS.LIVE);
      }
    } else if (data.type === TYPES.SELECT) {
      onSelect?.({ path: normalizePath(data.path), pointer: data.pointer || '' });
    } else if (data.type === TYPES.SELECTABLE) {
      setSelectable(true);
    }
  };

  const waitForHello = () => {
    clearTimeout(helloTimer);
    // A hello can arrive just before the frame's load event (same document): keep that one.
    if (Date.now() - helloAt < helloTimeout) return;
    setStatus(STATUS.CONNECTING);
    helloTimer = setTimeout(() => setStatus(STATUS.NOT_LISTENING), helloTimeout);
  };

  const onWindowMessage = (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (!isMessage(event.data, TYPES.HELLO)) return;
    // A new hello is a new document (the page reloaded or navigated): start a fresh channel.
    port?.close();
    const channel = new MessageChannel();
    port = channel.port1;
    port.addEventListener('message', onPortMessage);
    port.start();
    helloAt = Date.now();
    clearTimeout(helloTimer);
    ackedRev = 0;
    setSelectable(false);
    frame.contentWindow.postMessage(
      message(TYPES.WELCOME, { capabilities: CAPABILITIES }),
      origin,
      [channel.port2],
    );
    stopLagTimer();
    // Live only once the page confirms it shows the record, not when it merely connects.
    if (record) setStatus(STATUS.CONNECTING);
    else setStatus(STATUS.LIVE);
    sendLatestRecord();
    if (selection) send(TYPES.SELECTION, selection);
    send(TYPES.MODE, { select: selectMode, scale });
  };

  win.addEventListener('message', onWindowMessage);
  frame.addEventListener('load', waitForHello);
  waitForHello();

  return {
    get status() { return status; },
    /** Whether the page has turned on click to edit. */
    get selectable() { return selectable; },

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

    /** While on, a click on a tagged element selects its field and the page doesn't react. */
    setSelectMode(on) {
      selectMode = !!on;
      send(TYPES.MODE, { select: selectMode, scale });
    },

    /**
     * The scale the page is drawn at (0.4 for a large screen shrunk to fit), so the page can keep
     * its highlights and labels readable.
     */
    setScale(value) {
      const next = Number.isFinite(value) && value > 0 ? value : 1;
      if (next === scale) return;
      scale = next;
      send(TYPES.MODE, { select: selectMode, scale });
    },

    destroy() {
      win.removeEventListener('message', onWindowMessage);
      frame.removeEventListener('load', waitForHello);
      clearTimeout(helloTimer);
      stopLagTimer();
      port?.close();
      port = null;
    },
  };
}
