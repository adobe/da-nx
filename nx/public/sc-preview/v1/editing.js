/*
 * Structured content preview SDK, edit in place: in edit mode, a click on an element that shows
 * a text field as is makes the element editable, and what the author types goes to the editor.
 *
 * The page keeps its own renderer. While the author types, records from the editor wait, so a
 * render can't move the caret; when they finish, the element gets back the text node its
 * renderer drew and the latest record goes through, as for an edit made in the form.
 */

const SEND_AFTER = 250;
const SETTLE = 1000;
const EDITING = 'data-sc-editing';

/** True while an IME composes: Enter and Escape then belong to it (Safari: keyCode 229). */
export const composing = (event) => event.isComposing || event.keyCode === 229;

/** The value at a JSON pointer in `data`, or undefined. */
export function valueAt(data, pointer) {
  if (!pointer) return data;
  return pointer.split('/').slice(1).reduce((value, part) => {
    if (value === null || typeof value !== 'object') return undefined;
    return value[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }, data);
}

/**
 * Whether `el` can be edited in place for `value`: the value is a string and the element shows
 * it as its only text, without formatting or other markup. A site opts an element out with
 * `data-sc-edit="false"`.
 */
export function isEditable(el, value) {
  if (typeof value !== 'string' || el.getAttribute('data-sc-edit') === 'false') return false;
  const nodes = [...el.childNodes];
  if (nodes.length > 1 || (nodes[0] && nodes[0].nodeType !== 3)) return false;
  return el.textContent.trim() === value.trim();
}

const clean = (text) => text.replace(/\s*\n\s*/g, ' ').trim();

/**
 * The text a record holds for a field, or undefined when the record is for another document or
 * the value isn't text. The editor drops an empty field from the record, so a missing value is ''.
 */
const textIn = (record, path, pointer) => {
  if (record?.path !== path) return undefined;
  const value = valueAt(record.data, pointer) ?? '';
  return typeof value === 'string' ? value : undefined;
};

/**
 * @param {Document} doc
 * @param {object} editing From the connection: `hold(onHeld)` stops renders until the function
 *   it returns is called; `send({ path, pointer, value })` tells the editor.
 * @param {object} [options] `settle`: how long (ms) to wait for the editor to echo the new text.
 */
export function createInlineEditor(doc, editing, { settle: settleTime = SETTLE } = {}) {
  const win = doc.defaultView;
  let active = null;

  const send = (current) => {
    clearTimeout(current.timer);
    current.timer = 0;
    const value = clean(current.el.textContent);
    if (value === current.sent) return;
    current.sent = value;
    editing.send({ path: current.path, pointer: current.pointer, value });
  };

  const placeCaret = (el, point) => {
    const selection = win.getSelection();
    let range = null;
    if (point && doc.caretRangeFromPoint) range = doc.caretRangeFromPoint(point.x, point.y);
    else if (point && doc.caretPositionFromPoint) {
      const position = doc.caretPositionFromPoint(point.x, point.y);
      if (position) {
        range = doc.createRange();
        range.setStart(position.offsetNode, position.offset);
      }
    }
    if (!range || !el.contains(range.startContainer)) {
      range = doc.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    selection.removeAllRanges();
    selection.addRange(range);
  };

  let end;

  // Puts the text back as it was when the edit started, then finishes the edit.
  const cancel = () => {
    if (!active) return;
    active.el.textContent = active.start;
    end();
  };

  const onInput = () => {
    clearTimeout(active.timer);
    const current = active;
    active.timer = setTimeout(() => send(current), SEND_AFTER);
  };

  // One line of plain text: Enter finishes the edit instead of adding a line.
  const onBeforeInput = (event) => {
    if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      event.preventDefault();
    }
  };

  // Captured on the window, so the site's own shortcuts don't fire while the author types.
  const onKey = (event) => {
    if (!active || !active.el.contains(event.target)) return;
    event.stopImmediatePropagation();
    // Enter and Escape also confirm or cancel an IME composition: leave those to the IME.
    if (event.type !== 'keydown' || composing(event)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      end();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };

  const onBlur = () => end();

  const listen = (el, on) => {
    const method = on ? 'addEventListener' : 'removeEventListener';
    el[method]('input', onInput);
    el[method]('beforeinput', onBeforeInput);
    el[method]('blur', onBlur);
    ['keydown', 'keyup', 'keypress'].forEach((type) => win[method](type, onKey, true));
  };

  /** Finishes the edit; `settle: false` gives the page back at once (when turned off). */
  end = ({ settle = true } = {}) => {
    if (!active) return;
    const current = active;
    active = null;
    send(current);
    listen(current.el, false);
    current.el.removeAttribute('contenteditable');
    current.el.removeAttribute(EDITING);

    let timer;
    // The page shows the text right away: the site may not re-render before another edit in
    // place (still holding the record) ends.
    const finish = (text) => {
      clearTimeout(timer);
      current.onHeld = null;
      current.el.replaceChildren(...current.original);
      if (current.original[0]) current.original[0].nodeValue = text;
      current.release();
      current.onEnd?.();
    };
    // The editor has the start text again (nothing typed, undone, or cancelled), or the page is
    // given back at once: show the text the page had.
    if (!settle || current.sent === current.start) {
      finish(current.originalText);
      return;
    }
    // Wait for the editor to send the record back with the new text, so the page doesn't
    // flash the old text in between. If it never does (the edit was refused or is slow), the
    // page shows what the editor last sent for the field, or the text it had.
    const settled = (record) => textIn(record, current.path, current.pointer) === current.sent;
    if (settled(current.latest)) {
      finish(current.sent);
      return;
    }
    current.onHeld = (record) => settled(record) && finish(current.sent);
    timer = setTimeout(() => {
      finish(textIn(current.latest, current.path, current.pointer) ?? current.originalText);
    }, settleTime);
  };

  return {
    /** The element being edited, or null. */
    get element() { return active?.el ?? null; },

    /** Makes `el` editable, with the caret at `point` (client coordinates) when given. */
    start(el, {
      path, pointer, value, point, onEnd,
    }) {
      if (active?.el === el) return;
      end();
      const current = {
        el,
        path,
        pointer,
        start: clean(value),
        sent: clean(value),
        original: [...el.childNodes],
        originalText: el.firstChild?.nodeValue ?? '',
        timer: 0,
        onHeld: null,
        latest: null,
        onEnd,
      };
      current.release = editing.hold((record) => {
        current.latest = record;
        current.onHeld?.(record);
      });
      active = current;
      el.setAttribute(EDITING, '');
      el.setAttribute('contenteditable', 'plaintext-only');
      listen(el, true);
      el.focus({ preventScroll: true });
      placeCaret(el, point);
    },

    end,

    cancel,

    destroy() {
      end({ settle: false });
    },
  };
}
