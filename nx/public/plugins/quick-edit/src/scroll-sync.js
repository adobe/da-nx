import { MESSAGE_TYPES } from '../../../../utils/message-types.js';

const ANCHOR_SELECTOR = '[data-block-index], [data-prose-index]';
const INPUT_EVENTS = ['wheel', 'touchmove', 'keydown', 'pointerdown', 'dragover'];
const RELEASE_EVENTS = ['pointerup', 'pointercancel'];
// How long da-live lets the pane with the last input lead.
const INPUT_WINDOW = 1000;
const INPUT_OPTIONS = { capture: true, passive: true };

const anchorIndex = (el) => Number(el.getAttribute('data-block-index') ?? el.getAttribute('data-prose-index'));

const isShown = (el) => el.getBoundingClientRect().height > 0;

// Fragment elements share one index; only the first shown one is an anchor.
export function getScrollAnchors(root = document) {
  const scope = root.querySelector('main') ?? root.body;
  const seen = new Set();
  return [...scope.querySelectorAll(ANCHOR_SELECTOR)]
    .filter((el) => !el.parentElement.closest(ANCHOR_SELECTOR))
    .map((el) => ({ index: anchorIndex(el), rect: el.getBoundingClientRect() }))
    .filter(({ index, rect }) => Number.isInteger(index) && rect.height > 0)
    .filter(({ index }) => !seen.has(index) && seen.add(index))
    .map(({ index, rect }) => [index, Math.round(rect.top + window.scrollY)]);
}

export function scrollToAnchor({ proseIndex, offset = 0, align = 'top' }, root = document) {
  const el = [...root.querySelectorAll(`[data-block-index="${proseIndex}"], [data-prose-index="${proseIndex}"]`)]
    .find(isShown);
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
  let touchScroll = false;
  let ownScrollY;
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
  const onRelease = ({ type, pointerType }) => {
    // The browser cancels a touch once it scrolls; the scroll goes on until scrollend.
    touchScroll = type === 'pointercancel' && pointerType === 'touch';
    pointerDown = touchScroll;
  };
  const onScrollEnd = () => {
    if (!touchScroll) return;
    touchScroll = false;
    pointerDown = false;
  };
  const onScroll = () => {
    if (window.scrollY !== ownScrollY) {
      ownScrollY = undefined;
      if (pointerDown) inputAt = Date.now();
    }
    report();
  };

  INPUT_EVENTS.forEach((type) => window.addEventListener(type, onInput, INPUT_OPTIONS));
  RELEASE_EVENTS.forEach((type) => window.addEventListener(type, onRelease, true));
  // Not capturing: an element losing focus is no release.
  window.addEventListener('blur', onRelease);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scrollend', onScrollEnd);
  const observer = new ResizeObserver(report);
  observer.observe(document.body);

  ctx.reportScroll = report;
  // Scrolling for the host is no user input, even while a pointer is held. A release outside
  // the iframe can go unseen, so a pointer that stopped scrolling counts as released.
  ctx.reportHostScroll = () => {
    if (Date.now() - inputAt > INPUT_WINDOW) pointerDown = false;
    ownScrollY = window.scrollY;
    report();
  };
  ctx.stopScrollReport = () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    INPUT_EVENTS.forEach((type) => window.removeEventListener(type, onInput, INPUT_OPTIONS));
    RELEASE_EVENTS.forEach((type) => window.removeEventListener(type, onRelease, true));
    window.removeEventListener('blur', onRelease);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('scrollend', onScrollEnd);
  };
}
