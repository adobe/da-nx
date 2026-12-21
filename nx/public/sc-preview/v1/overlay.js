/*
 * Structured content preview SDK: the layer that draws the inspect highlights. It is a fixed,
 * click-through element in its own shadow root, so the site's CSS can't restyle or clip it and
 * the highlights never change the site's layout.
 */

const TAG = 'sc-preview-overlay';

// Colors come from the site's custom properties when it sets them (they inherit into the
// shadow root); the default is an editing blue that stands apart from most brand palettes.
const STYLES = `
  :host {
    all: initial;
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 2147483647;
    contain: strict;
    --c-hover: var(--sc-preview-hover, #3b63fb);
    --c-inspect: var(--sc-preview-inspectable, var(--c-hover));
    --c-selected: var(--sc-preview-selected, var(--c-hover));
    /* Undoes the editor shrinking the page, so edges and labels keep their size on screen. */
    --z: 1;
  }
  .box {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border-radius: calc(6px * var(--z));
  }
  .inspectable {
    border: calc(1px * var(--z)) solid color-mix(in srgb, var(--c-inspect) 40%, transparent);
    background: color-mix(in srgb, var(--c-inspect) 5%, transparent);
  }
  .inspectable.group {
    background: none;
  }
  .selected {
    border: calc(2px * var(--z)) solid var(--c-selected);
    box-shadow: 0 0 0 calc(4px * var(--z)) color-mix(in srgb, var(--c-selected) 22%, transparent);
  }
  .hover {
    border: calc(2px * var(--z)) solid var(--c-hover);
    background: color-mix(in srgb, var(--c-hover) 10%, transparent);
  }
  .label {
    position: absolute;
    left: calc(-2px * var(--z));
    bottom: calc(100% + 6px * var(--z));
    max-width: calc(320px * var(--z));
    overflow: hidden;
    padding: 0.35em 0.6em;
    border-radius: calc(6px * var(--z));
    background: var(--c-hover);
    color: #fff;
    font: 600 calc(12px * var(--z))/1.25 system-ui, -apple-system, 'Segoe UI', sans-serif;
    letter-spacing: 0.01em;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .label.inside {
    bottom: auto;
    top: calc(6px * var(--z));
    left: calc(6px * var(--z));
  }
`;

/**
 * A readable name for a field: its `data-sc-label`, or its pointer
 * ("/tastingNotes/1" -> "Tasting notes 2").
 */
export function fieldLabel(el, pointer) {
  const own = el.getAttribute('data-sc-label');
  if (own) return own;
  const parts = (pointer || '').split('/').filter(Boolean);
  const index = /^\d+$/.test(parts.at(-1) || '') ? Number(parts.pop()) + 1 : null;
  const words = (parts.at(-1) || 'Field')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .toLowerCase();
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  return index === null ? name : `${name} ${index}`;
}

/**
 * Creates the layer in `doc`. `draw(items)` replaces what it shows; each item is
 * `{ el, kind: 'inspectable'|'hover'|'selected', group?, label? }`; a group (a field holding other
 * fields) gets only an edge, so nested tints don't stack. Positions follow the elements
 * through scrolling, resizing and re-renders until `destroy()`. `scale` is how much the editor
 * shrinks the page; edges and labels grow by its inverse to keep their size on screen.
 */
export function createOverlay(doc, { offset = 4 } = {}) {
  const win = doc.defaultView;
  const host = doc.createElement(TAG);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = STYLES;
  shadow.append(style);
  doc.documentElement.append(host);

  let items = [];
  let zoom = 1;
  let frame = 0;
  const pool = [];

  const render = () => {
    frame = 0;
    const { innerWidth: width, innerHeight: height } = win;
    let used = 0;
    items.forEach(({ el, kind, group, label }) => {
      if (!el.isConnected) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const gap = offset * zoom;
      if (rect.bottom < -gap || rect.top > height + gap) return;
      if (rect.right < -gap || rect.left > width + gap) return;
      let box = pool[used];
      if (!box) {
        box = doc.createElement('div');
        pool.push(box);
        shadow.append(box);
      }
      used += 1;
      box.className = `box ${kind}${group ? ' group' : ''}`;
      box.hidden = false;
      const x = Math.round(rect.left - gap);
      const y = Math.round(rect.top - gap);
      box.style.transform = `translate(${x}px, ${y}px)`;
      box.style.width = `${Math.round(rect.width + gap * 2)}px`;
      box.style.height = `${Math.round(rect.height + gap * 2)}px`;
      box.replaceChildren();
      if (label) {
        const chip = doc.createElement('span');
        chip.className = y < 40 * zoom ? 'label inside' : 'label';
        chip.textContent = label;
        box.append(chip);
      }
    });
    pool.slice(used).forEach((box) => { box.hidden = true; });
  };

  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(render);
  };

  const resize = new win.ResizeObserver(schedule);
  resize.observe(doc.documentElement);
  const events = ['scroll', 'resize', 'load', 'transitionend', 'animationend'];
  events.forEach((type) => win.addEventListener(type, schedule, { capture: true, passive: true }));

  return {
    host,
    draw(next, { scale = 1 } = {}) {
      items = next;
      zoom = 1 / scale;
      host.style.setProperty('--z', String(zoom));
      schedule();
    },
    refresh: schedule,
    destroy() {
      if (frame) win.cancelAnimationFrame(frame);
      resize.disconnect();
      events.forEach((type) => win.removeEventListener(type, schedule, { capture: true }));
      host.remove();
    },
  };
}
