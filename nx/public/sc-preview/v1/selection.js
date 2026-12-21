/*
 * Structured content preview SDK, click to edit: the website tags its elements, the SDK does
 * the rest (clicks, highlights, scrolling). Used through `preview.enableSelection()`.
 *
 *   <article data-sc-path="/roasts/decaf">       the element showing a record
 *     <h1 data-sc-pointer="/name">Decaf</h1>     an element showing one of its fields
 *
 * A field outside any `data-sc-path` element belongs to the record being edited.
 */
import { normalizePath } from './protocol.js';
import { createOverlay, fieldLabel } from './overlay.js';

export const ATTR = Object.freeze({
  PATH: 'data-sc-path',
  POINTER: 'data-sc-pointer',
  SELECTED: 'data-sc-selected',
  HOVER: 'data-sc-hover',
  MODE: 'data-sc-mode',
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

// The highlights are drawn by the overlay; the page itself only gets the pointer cursor.
const STYLES = `[${ATTR.MODE}="select"] [${ATTR.POINTER}] { cursor: pointer; }`;

/**
 * Wires click to edit for `root`. `mode` is the editor's choice: 'select' (clicks select fields
 * and the site doesn't react to them), 'browse' (the site works as usual) or null for an editor
 * without the choice (clicks select fields and the site reacts too).
 *
 * @param {object} preview The connection: `select`, `selection`, `record`, `onSelection`.
 * @param {object} options
 * @param {Element} options.root
 * @param {{ get: () => string|null, subscribe: (cb: () => void) => () => void }} options.mode
 * @returns {() => void} Undoes everything.
 */
export function wireSelection(preview, { root, mode }) {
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

  // While inspecting, every field gets a soft box so the author sees what can be clicked; the
  // selected field gets a ring and the one under the pointer a solid box with its name.
  const redraw = () => {
    const selectedEl = root.querySelector(`[${ATTR.SELECTED}]`);
    const hoverEl = root.querySelector(`[${ATTR.HOVER}]`);
    const items = [];
    if (mode.get() === 'select') {
      root.querySelectorAll(`[${ATTR.POINTER}]`).forEach((el) => {
        if (el === selectedEl || el === hoverEl) return;
        items.push({ el, kind: 'inspectable', group: !!el.querySelector(`[${ATTR.POINTER}]`) });
      });
    }
    if (selectedEl && selectedEl !== hoverEl) items.push({ el: selectedEl, kind: 'selected' });
    if (hoverEl) {
      const label = fieldLabel(hoverEl, hoverEl.getAttribute(ATTR.POINTER));
      items.push({ el: hoverEl, kind: 'hover', label });
    }
    overlay.draw(items, { scale: preview.scale || 1 });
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
    if (current !== 'select') clear(ATTR.HOVER);
    redraw();
  };

  // Capture on the window runs before the site's own handlers (frameworks listen lower down).
  const onClick = (event) => {
    const field = fieldAt(event.target);
    const current = mode.get();
    if (!field || current === 'browse') return;
    if (current === 'select') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    preview.select({ path: pathOf(field), pointer: field.getAttribute(ATTR.POINTER) });
  };

  const onOver = (event) => {
    if (mode.get() !== 'select') return;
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
  const observer = new win.MutationObserver(() => highlight());
  observer.observe(root, {
    childList: true, subtree: true, attributes: true, attributeFilter: [ATTR.PATH, ATTR.POINTER],
  });

  win.addEventListener('click', onClick, true);
  root.addEventListener('pointerover', onOver);
  root.addEventListener('pointerleave', onLeave);
  const offSelection = preview.onSelection(() => highlight({ scroll: true }));
  const offMode = mode.subscribe(applyMode);
  applyMode();
  highlight();

  return () => {
    observer.disconnect();
    win.removeEventListener('click', onClick, true);
    root.removeEventListener('pointerover', onOver);
    root.removeEventListener('pointerleave', onLeave);
    offSelection();
    offMode();
    clear(ATTR.SELECTED);
    clear(ATTR.HOVER);
    doc.documentElement.removeAttribute(ATTR.MODE);
    doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
    overlay.destroy();
  };
}
