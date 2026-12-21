/*
 * Structured content preview SDK, click to edit: the website tags its elements, the SDK does
 * the rest (clicks, outlines, scrolling). Used through `preview.enableSelection()`.
 *
 *   <article data-sc-path="/roasts/decaf">       the element showing a record
 *     <h1 data-sc-pointer="/name">Decaf</h1>     an element showing one of its fields
 *
 * A field outside any `data-sc-path` element belongs to the record being edited.
 */
import { normalizePath } from './protocol.js';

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

// Colors are custom properties so a site can match its own palette. While inspecting, every
// tagged field shows a faint dashed outline, so the author sees what can be clicked; the one
// under the pointer turns solid, and the selected field is the thickest.
const INSPECT = `[${ATTR.MODE}="select"] [${ATTR.POINTER}]`;
const STYLES = `
  ${INSPECT} {
    cursor: pointer;
    outline: 1px dashed var(--sc-preview-inspectable,
      color-mix(in srgb, var(--sc-preview-hover, #1473e6) 60%, transparent));
    outline-offset: var(--sc-preview-offset, 4px);
  }
  [${ATTR.HOVER}], ${INSPECT}[${ATTR.HOVER}] {
    outline: 2px solid var(--sc-preview-hover, #1473e6);
    outline-offset: var(--sc-preview-offset, 4px);
  }
  [${ATTR.SELECTED}], ${INSPECT}[${ATTR.SELECTED}] {
    outline: 3px solid var(--sc-preview-selected, #1473e6);
    outline-offset: var(--sc-preview-offset, 4px);
  }
`;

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

  const pathOf = (el) => {
    const scope = el.closest(`[${ATTR.PATH}]`);
    return scope ? normalizePath(scope.getAttribute(ATTR.PATH)) : preview.record?.path || '';
  };

  const fieldAt = (target) => {
    const field = target instanceof win.Element ? target.closest(`[${ATTR.POINTER}]`) : null;
    return field && root.contains(field) ? field : null;
  };

  const clear = (attr) => root.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));

  const highlight = ({ scroll = false } = {}) => {
    clear(ATTR.SELECTED);
    const { selection } = preview;
    if (!selection?.path) return;
    const fields = [...root.querySelectorAll(`[${ATTR.POINTER}]`)]
      .filter((el) => pathOf(el) === selection.path);
    const pointers = fields.map((el) => el.getAttribute(ATTR.POINTER));
    const pointer = closestPointer(pointers, selection.pointer);
    const target = fields.find((el) => el.getAttribute(ATTR.POINTER) === pointer);
    if (!target) return;
    target.setAttribute(ATTR.SELECTED, '');
    if (scroll) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const applyMode = () => {
    const current = mode.get();
    if (current) doc.documentElement.setAttribute(ATTR.MODE, current);
    else doc.documentElement.removeAttribute(ATTR.MODE);
    if (current !== 'select') clear(ATTR.HOVER);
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
  };
  const onLeave = () => clear(ATTR.HOVER);

  // The site re-renders on every edit: outline the selected field again, without scrolling.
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
  };
}
