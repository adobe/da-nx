import { MESSAGE_TYPES } from '../../../../utils/message-types.js';

const ANCHOR_SELECTOR = '[data-block-index], [data-prose-index]';
const INPUT_EVENTS = ['wheel', 'touchmove', 'keydown', 'pointerdown'];
const INPUT_OPTIONS = { capture: true, passive: true };

const anchorIndex = (el) => Number(el.getAttribute('data-block-index') ?? el.getAttribute('data-prose-index'));

export function getScrollAnchors(root = document) {
  const scope = root.querySelector('main') ?? root.body;
  return [...scope.querySelectorAll(ANCHOR_SELECTOR)]
    .filter((el) => !el.parentElement.closest(ANCHOR_SELECTOR))
    .map((el) => ({ index: anchorIndex(el), rect: el.getBoundingClientRect() }))
    .filter(({ index, rect }) => Number.isInteger(index) && rect.height > 0)
    .map(({ index, rect }) => [index, Math.round(rect.top + window.scrollY)]);
}

export function scrollToAnchor({ proseIndex, offset = 0, align = 'top' }, root = document) {
  const el = root.querySelector(`[data-block-index="${proseIndex}"], [data-prose-index="${proseIndex}"]`);
  if (!el) return false;
  const edge = el.getBoundingClientRect().top + window.scrollY + offset;
  const top = align === 'bottom' ? edge - window.innerHeight : edge;
  window.scrollTo({ top, behavior: 'instant' });
  return true;
}

export function setupScrollReport(ctx) {
  ctx.stopScrollReport?.();
  let inputAt = 0;
  let pointerDown = false;
  let frame;

  const send = () => {
    frame = undefined;
    ctx.port?.postMessage({
      type: MESSAGE_TYPES.SCROLL_CHANGE,
      payload: {
        scrollY: window.scrollY,
        viewportHeight: window.innerHeight,
        scrollHeight: document.scrollingElement.scrollHeight,
        anchors: getScrollAnchors(),
        inputAt,
      },
    });
  };
  const report = () => { frame ??= requestAnimationFrame(send); };
  const onInput = ({ type }) => {
    inputAt = Date.now();
    if (type === 'pointerdown') pointerDown = true;
  };
  const onPointerUp = () => { pointerDown = false; };
  const onScroll = () => {
    if (pointerDown) inputAt = Date.now();
    report();
  };

  INPUT_EVENTS.forEach((type) => window.addEventListener(type, onInput, INPUT_OPTIONS));
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('scroll', onScroll, { passive: true });
  const observer = new ResizeObserver(report);
  observer.observe(document.body);

  ctx.reportScroll = report;
  ctx.stopScrollReport = () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    INPUT_EVENTS.forEach((type) => window.removeEventListener(type, onInput, INPUT_OPTIONS));
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('scroll', onScroll);
  };
}
