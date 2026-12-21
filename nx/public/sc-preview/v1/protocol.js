/*
 * Structured content preview protocol, version 1.
 *
 * A preview host (the structured content editor, or an extension inside it) frames a
 * website and streams it the record being edited, unsaved changes included. The website
 * overlays that record on the content it fetched itself. Both ends import this file, so the
 * message shapes live in one place.
 *
 *   app  -> host (window, '*')   hello   { id, capabilities }    carries no data
 *   host -> app  (window, exact) welcome { id, capabilities }    + a MessagePort; echoes the
 *                                         hello's id, so each connect takes its own welcome
 *   host -> app  (port)          record    { rev, path, schema, data }
 *   host -> app  (port)          selection { path, pointer }
 *   app  -> host (port)          ack       { rev }
 *   app  -> host (port)          select    { path, pointer, focus? }  focus: false keeps the
 *                                         focus on the page (an edit in place started)
 *   host -> app  (port)          mode      { select, edit }    clicks select or edit fields
 *   app  -> host (port)          selectable {}                 the page tags its fields
 *   app  -> host (port)          edit      { path, pointer, value }   text typed on the page
 *   app  -> host (port)          bye       {}                  the page goes away or closes the
 *                                         connection; the host waits for a new hello
 *
 * Every message is { protocol: 'sc-preview', v: 1, type, ...fields }.
 * `path` is site relative and extensionless (/roasts/decaf). `pointer` is a JSON pointer
 * into `data` (/tastingNotes/0), not into the stored document.
 * An empty `pointer` is the whole record: selecting it clears the selection (Escape on the page).
 */

export const PROTOCOL = 'sc-preview';
export const VERSION = 1;

export const TYPES = Object.freeze({
  HELLO: 'hello',
  WELCOME: 'welcome',
  RECORD: 'record',
  SELECTION: 'selection',
  ACK: 'ack',
  SELECT: 'select',
  MODE: 'mode',
  SELECTABLE: 'selectable',
  EDIT: 'edit',
  BYE: 'bye',
});

export function message(type, fields = {}) {
  return { ...fields, protocol: PROTOCOL, v: VERSION, type };
}

export function isMessage(data, type) {
  return !!data && typeof data === 'object'
    && data.protocol === PROTOCOL && data.v === VERSION
    && (type ? data.type === type : Object.values(TYPES).includes(data.type));
}

/** Site relative, extensionless, no trailing slash: '/roasts/decaf.json' -> '/roasts/decaf'. */
export function normalizePath(path) {
  if (typeof path !== 'string' || !path) return '';
  const clean = path.split(/[?#]/)[0].replace(/\.(json|html|md)$/, '').replace(/\/+$/, '');
  if (!clean) return '/';
  return clean.startsWith('/') ? clean : `/${clean}`;
}

/** Hosts are exact origins ('https://da.live') or RegExps tested against the origin. */
export function isTrustedOrigin(origin, hosts) {
  if (typeof origin !== 'string' || origin === 'null') return false;
  return (hosts || []).some((host) => (
    host instanceof RegExp ? host.test(origin) : host === origin
  ));
}
