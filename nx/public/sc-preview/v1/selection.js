/*
 * Structured content preview SDK, click to edit: the website tags its elements, the SDK does
 * the rest (clicks, highlights, scrolling). Used through `preview.enableSelection()`.
 *
 *   <article data-sc-path="/roasts/decaf">       the element showing a record
 *     <h1 data-sc-pointer="/name">Decaf</h1>     an element showing one of its fields
 *
 * A field outside any `data-sc-path` element belongs to the record being edited. In edit mode, a
 * field that shows its text as is can also be edited in place (see editing.js).
 */
import { normalizePath } from './protocol.js';
import { createOverlay, fieldLabel } from './overlay.js';
import {
  composing, createInlineEditor, isEditable, valueAt,
} from './editing.js';

export const ATTR = Object.freeze({
  PATH: 'data-sc-path',
  POINTER: 'data-sc-pointer',
  SELECTED: 'data-sc-selected',
  HOVER: 'data-sc-hover',
  MODE: 'data-sc-mode',
  EDITABLE: 'data-sc-editable',
});

/**
 * Attributes to spread on an element: `<h1 {...sc.field('/name')}>` in JSX, or
 * `Object.entries(sc.field('/name'))` for the DOM.
 */
export const sc = Object.freeze({
  record: (path) => ({ [ATTR.PATH]: path }),
  field: (pointer) => ({ [ATTR.POINTER]: pointer }),
});

/** The pointer shown for `pointer`: the same one, or its nearest parent among `available`. */
export function closestPointer(available, pointer) {
  let best = null;
  available.forEach((candidate) => {
    const covers = candidate === pointer || pointer.startsWith(`${candidate}/`);
    if (covers && (best === null || candidate.length > best.length)) best = candidate;
  });
  return best;
}

// The highlights are drawn by the overlay; the page itself only gets the cursors.
const STYLES = `
  :is([${ATTR.MODE}="select"], [${ATTR.MODE}="edit"]) [${ATTR.POINTER}] { cursor: pointer; }
  [${ATTR.MODE}="edit"] [${ATTR.EDITABLE}], [data-sc-editing] { cursor: text; }
  [data-sc-editing] { outline: none; }
`;

/**
 * Wires click to edit for `root`. `mode` is the editor's choice: 'select' (clicks select fields
 * and the site doesn't react to them), 'edit' (the same, but a text field is edited in place),
 * 'browse' (the site works as usual) or null for an editor without the choice (clicks select
 * fields and the site reacts too).
 *
 * @param {object} preview The connection: `select`, `selection`, `record`, `onSelection`.
 * @param {object} options
 * @param {Element} options.root
 * @param {{ get: () => string|null, subscribe: (cb: () => void) => () => void }} options.mode
 * @param {object} [options.editing] `hold` and `send`, for edit mode (see editing.js).
 * @returns {() => void} Undoes everything.
 */
export function wireSelection(preview, { root, mode, editing }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const sheet = new win.CSSStyleSheet();
  sheet.replaceSync(STYLES);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  const offset = parseFloat(win.getComputedStyle(doc.documentElement)
    .getPropertyValue('--sc-preview-offset'));
  const overlay = createOverlay(doc, { offset: Number.isFinite(offset) ? offset : 4 });

  const pathOf = (el) => {
    const scope = el.closest(`[${ATTR.PATH}]`);
    return scope ? normalizePath(scope.getAttribute(ATTR.PATH)) : preview.record?.path || '';
  };

  const fieldAt = (target) => {
    const field = target instanceof win.Element ? target.closest(`[${ATTR.POINTER}]`) : null;
    return field && root.contains(field) ? field : null;
  };

  const clear = (attr) => root.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));

  const inspecting = () => mode.get() === 'select' || mode.get() === 'edit';
  const inline = editing ? createInlineEditor(doc, editing) : null;

  // Only the open record's own text fields: the editor writes to the open document.
  const editValue = (el) => {
    const { record } = preview;
    if (!record || pathOf(el) !== record.path) return undefined;
    return valueAt(record.data, el.getAttribute(ATTR.POINTER));
  };
  const canEdit = (el) => !!inline && mode.get() === 'edit'
    && !el.querySelector(`[${ATTR.POINTER}]`) && isEditable(el, editValue(el));

  // The selected field gets a ring and, while inspecting, the one under the pointer a solid box
  // with its name. Other fields stay unmarked, so the page looks like itself.
  // The field being edited keeps the solid box and its name, and another field under the
  // pointer still gets its own, so the author sees what the next click goes to.
  const redraw = () => {
    const editingEl = inline?.element;
    const selectedEl = editingEl ? null : root.querySelector(`[${ATTR.SELECTED}]`);
    const hoverEl = root.querySelector(`[${ATTR.HOVER}]`);
    const items = [];
    if (editingEl) {
      const label = fieldLabel(editingEl, editingEl.getAttribute(ATTR.POINTER));
      items.push({ el: editingEl, kind: 'hover', label });
    }
    if (inspecting()) {
      root.querySelectorAll(`[${ATTR.POINTER}]`).forEach((el) => {
        el.toggleAttribute(ATTR.EDITABLE, canEdit(el));
      });
    }
    if (selectedEl && selectedEl !== hoverEl) items.push({ el: selectedEl, kind: 'selected' });
    if (hoverEl && hoverEl !== editingEl) {
      const label = fieldLabel(hoverEl, hoverEl.getAttribute(ATTR.POINTER));
      items.push({ el: hoverEl, kind: 'hover', label });
    }
    overlay.draw(items);
  };

  const highlight = ({ scroll = false } = {}) => {
    clear(ATTR.SELECTED);
    const { selection } = preview;
    if (!selection?.path) {
      redraw();
      return;
    }
    const fields = [...root.querySelectorAll(`[${ATTR.POINTER}]`)]
      .filter((el) => pathOf(el) === selection.path);
    const pointers = fields.map((el) => el.getAttribute(ATTR.POINTER));
    const pointer = closestPointer(pointers, selection.pointer);
    const target = fields.find((el) => el.getAttribute(ATTR.POINTER) === pointer);
    if (target) target.setAttribute(ATTR.SELECTED, '');
    redraw();
    if (!target) return;
    if (scroll) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const applyMode = () => {
    const current = mode.get();
    if (current) doc.documentElement.setAttribute(ATTR.MODE, current);
    else doc.documentElement.removeAttribute(ATTR.MODE);
    if (current !== 'edit') inline?.end();
    if (current !== 'select' && current !== 'edit') {
      clear(ATTR.HOVER);
      clear(ATTR.EDITABLE);
    }
    redraw();
  };

  // A press outside the text being edited ends the edit, and the site renders the records held
  // during it. That can replace the pressed element before the release, and then the browser
  // fires no click. The press selects the field, so the editor follows even without the click.
  const onPress = (event) => {
    if (event.button !== 0 || !inline?.element || inline.element.contains(event.target)) return;
    const field = fieldAt(event.target);
    if (!field || !inspecting()) return;
    const pointer = field.getAttribute(ATTR.POINTER);
    preview.select({ path: pathOf(field), pointer, focus: false });
  };

  // Capture on the window runs before the site's own handlers (frameworks listen lower down).
  const onClick = (event) => {
    const field = fieldAt(event.target);
    const current = mode.get();
    if (!field || current === 'browse') return;
    if (inline?.element && inline.element.contains(event.target)) {
      // Clicks place the caret; inside a link they must not follow it.
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (current === 'select' || current === 'edit') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    const path = pathOf(field);
    const pointer = field.getAttribute(ATTR.POINTER);
    // Editing stays on the page: the editor shows the field without taking the focus.
    if (canEdit(field)) {
      preview.select({ path, pointer, focus: false });
      inline.start(field, {
        path,
        pointer,
        value: editValue(field),
        point: { x: event.clientX, y: event.clientY },
        onEnd: redraw,
      });
      clear(ATTR.HOVER);
      redraw();
      return;
    }
    preview.select({ path, pointer });
  };

  // Escape clears the selection: an edit in place goes back to its text, nothing stays outlined,
  // and the editor selects the whole record, its state when nothing is selected. The focus stays
  // on the page.
  const onKey = (event) => {
    if (event.key !== 'Escape' || composing(event) || !inspecting()) return;
    if (inline?.element) {
      event.preventDefault();
      event.stopImmediatePropagation();
      inline.cancel();
    }
    // The box under the pointer looks like the field being edited: drop it until it moves.
    clear(ATTR.HOVER);
    redraw();
    const { selection } = preview;
    if (!selection?.path || !selection.pointer) return;
    preview.select({ path: selection.path, pointer: '', focus: false });
  };

  const onOver = (event) => {
    if (!inspecting()) return;
    const field = fieldAt(event.target);
    if (field?.hasAttribute(ATTR.HOVER)) return;
    clear(ATTR.HOVER);
    field?.setAttribute(ATTR.HOVER, '');
    redraw();
  };
  const onLeave = () => {
    clear(ATTR.HOVER);
    redraw();
  };

  // The site re-renders on every edit: highlight the selected field again, without scrolling.
  const observer = new win.MutationObserver(() => {
    if (inline?.element && !inline.element.isConnected) inline.end({ settle: false });
    highlight();
  });
  observer.observe(root, {
    childList: true, subtree: true, attributes: true, attributeFilter: [ATTR.PATH, ATTR.POINTER],
  });

  win.addEventListener('pointerdown', onPress, true);
  win.addEventListener('click', onClick, true);
  win.addEventListener('keydown', onKey, true);
  root.addEventListener('pointerover', onOver);
  root.addEventListener('pointerleave', onLeave);
  const offSelection = preview.onSelection(() => highlight({ scroll: true }));
  const offMode = mode.subscribe(applyMode);
  applyMode();
  highlight();

  return () => {
    observer.disconnect();
    win.removeEventListener('pointerdown', onPress, true);
    win.removeEventListener('click', onClick, true);
    win.removeEventListener('keydown', onKey, true);
    root.removeEventListener('pointerover', onOver);
    root.removeEventListener('pointerleave', onLeave);
    offSelection();
    offMode();
    inline?.destroy();
    clear(ATTR.SELECTED);
    clear(ATTR.HOVER);
    clear(ATTR.EDITABLE);
    doc.documentElement.removeAttribute(ATTR.MODE);
    doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
    overlay.destroy();
  };
}
