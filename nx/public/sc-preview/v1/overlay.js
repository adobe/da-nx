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
  }
  .box {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border-radius: 6px;
  }
  .inspectable {
    border: 1px solid color-mix(in srgb, var(--c-inspect) 40%, transparent);
    background: color-mix(in srgb, var(--c-inspect) 5%, transparent);
  }
  .inspectable.group {
    background: none;
  }
  .selected {
    border: 2px solid var(--c-selected);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--c-selected) 22%, transparent);
  }
  .hover {
    border: 2px solid var(--c-hover);
    background: color-mix(in srgb, var(--c-hover) 10%, transparent);
  }
  /* Scales with the screen, so it stays readable on a large kiosk as well as a phone. */
  .label {
    position: absolute;
    left: -2px;
    bottom: calc(100% + 6px);
    max-width: min(320px, 80vw);
    overflow: hidden;
    padding: 0.35em 0.6em;
    border-radius: 6px;
    background: var(--c-hover);
    color: #fff;
    font: 600 clamp(13px, 1.6vmin, 20px)/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif;
    letter-spacing: 0.01em;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .label.inside {
    bottom: auto;
    top: 6px;
    left: 6px;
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
 * through scrolling, resizing and re-renders until `destroy()`.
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
      if (rect.bottom < -offset || rect.top > height + offset) return;
      if (rect.right < -offset || rect.left > width + offset) return;
      let box = pool[used];
      if (!box) {
        box = doc.createElement('div');
        pool.push(box);
        shadow.append(box);
      }
      used += 1;
      box.className = `box ${kind}${group ? ' group' : ''}`;
      box.hidden = false;
      const x = Math.round(rect.left - offset);
      const y = Math.round(rect.top - offset);
      box.style.transform = `translate(${x}px, ${y}px)`;
      box.style.width = `${Math.round(rect.width + offset * 2)}px`;
      box.style.height = `${Math.round(rect.height + offset * 2)}px`;
      box.replaceChildren();
      if (label) {
        const chip = doc.createElement('span');
        chip.className = y < 40 ? 'label inside' : 'label';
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
    draw(next) {
      items = next;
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
