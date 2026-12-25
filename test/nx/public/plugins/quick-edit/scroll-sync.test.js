import { expect } from '@esm-bundle/chai';
import loadQuickEdit from '../../../../../nx/public/plugins/quick-edit/quick-edit.js';
import {
  getScrollAnchors,
  scrollToAnchor,
  setupScrollReport,
} from '../../../../../nx/public/plugins/quick-edit/src/scroll-sync.js';

function buildPage() {
  document.body.style.margin = '0';
  document.body.innerHTML = '<header style="height:100px">nav</header><main>'
    + '<div><h1 data-prose-index="1" style="height:300px;margin:0">Title</h1></div>'
    + '<div><div class="cards" data-block-index="20" style="height:1000px">'
    + '<p data-prose-index="25" style="margin:0">Card</p></div>'
    + '<p data-prose-index="90" style="display:none">Hidden</p>'
    + '<p data-prose-index="100" style="height:2000px;margin:0">Text</p></div>'
    + '</main>';
}

const nextMessage = (port, type) => new Promise((resolve) => {
  port.onmessage = ({ data }) => { if (data.type === type) resolve(data.payload); };
});

describe('quick-edit split view scroll sync', () => {
  beforeEach(buildPage);
  afterEach(() => {
    document.body.innerHTML = '';
    document.body.style.margin = '';
    window.scrollTo(0, 0);
  });

  it('lists visible top-level anchors with their document tops', () => {
    window.scrollTo(0, 250);
    expect(getScrollAnchors()).to.deep.equal([[1, 100], [20, 400], [100, 1400]]);
  });

  it('treats a fragment as one anchor at its first shown element', () => {
    document.querySelector('main').insertAdjacentHTML('beforeend', '<div>'
      + '<div data-block-index="50" data-fragment="/fragments/promo" style="display:none"></div>'
      + '<div data-block-index="50" data-fragment="/fragments/promo" style="height:600px"></div>'
      + '<div data-block-index="50" data-fragment="/fragments/promo" style="height:600px"></div></div>');
    expect(getScrollAnchors().filter(([index]) => index === 50)).to.deep.equal([[50, 3400]]);
    scrollToAnchor({ proseIndex: 50, offset: 300, align: 'top' });
    expect(window.scrollY).to.equal(3700);
  });

  it('puts an anchor plus offset at the top of the viewport', () => {
    expect(scrollToAnchor({ proseIndex: 20, offset: 150, align: 'top' })).to.equal(true);
    expect(window.scrollY).to.equal(550);
  });

  it('puts an anchor plus offset at the bottom of the viewport', () => {
    scrollToAnchor({ proseIndex: 100, offset: 1000, align: 'bottom' });
    expect(window.scrollY).to.equal(2400 - window.innerHeight);
  });

  it('leaves the scroll position alone for an unknown anchor', () => {
    window.scrollTo(0, 300);
    expect(scrollToAnchor({ proseIndex: 7, offset: 0, align: 'top' })).to.equal(false);
    expect(window.scrollY).to.equal(300);
  });

  it('reports scroll state and the time of the last user input', async () => {
    const { port1, port2 } = new MessageChannel();
    const ctx = { port: port2 };
    try {
      const initial = nextMessage(port1, 'scroll-change');
      setupScrollReport(ctx);
      const state = await initial;
      expect(state).to.include({ scrollY: 0, inputAt: 0, viewportHeight: window.innerHeight });
      expect(state.scrollHeight).to.equal(document.scrollingElement.scrollHeight);
      expect(state.anchors).to.deep.equal([[1, 100], [20, 400], [100, 1400]]);

      const before = Date.now();
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
      const scrolled = nextMessage(port1, 'scroll-change');
      window.scrollTo(0, 700);
      const report = await scrolled;
      expect(report.scrollY).to.equal(700);
      expect(report.inputAt).to.be.at.least(before);
    } finally {
      ctx.stopScrollReport?.();
      port1.close();
      port2.close();
    }
  });

  const inputAtAfterScroll = async (release) => {
    const { port1, port2 } = new MessageChannel();
    const ctx = { port: port2 };
    try {
      const initial = nextMessage(port1, 'scroll-change');
      setupScrollReport(ctx);
      await initial;
      window.dispatchEvent(new PointerEvent('pointerdown'));
      const pressedAt = Date.now();
      release();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const scrolled = nextMessage(port1, 'scroll-change');
      window.scrollTo(0, 700);
      return (await scrolled).inputAt - pressedAt;
    } finally {
      ctx.stopScrollReport?.();
      port1.close();
      port2.close();
    }
  };

  ['pointerup', 'pointercancel', 'blur'].forEach((type) => {
    it(`stops counting scrolling as input after ${type}`, async () => {
      const release = () => window.dispatchEvent(new Event(type));
      expect(await inputAtAfterScroll(release)).to.be.at.most(0);
    });
  });

  it('counts scrolling as input while the pointer is held, also when an element loses focus', async () => {
    const blurElement = () => document.querySelector('h1').dispatchEvent(new FocusEvent('blur'));
    expect(await inputAtAfterScroll(blurElement)).to.be.at.least(15);
  });

  it('counts scrolling as input while something is dragged over the page', async () => {
    const drag = () => {
      window.dispatchEvent(new PointerEvent('pointercancel'));
      setTimeout(() => window.dispatchEvent(new DragEvent('dragover')), 15);
    };
    expect(await inputAtAfterScroll(drag)).to.be.at.least(10);
  });

  it('counts a touch scroll until it ends, also after its pointer is cancelled', async () => {
    const cancel = () => window.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'touch' }));
    expect(await inputAtAfterScroll(cancel)).to.be.at.least(15);
    window.scrollTo(0, 0);
    const end = () => {
      cancel();
      document.dispatchEvent(new Event('scrollend', { bubbles: true }));
    };
    expect(await inputAtAfterScroll(end)).to.be.at.most(0);
  });

  it('counts a drag back to the position the host scrolled to', async () => {
    const { port1, port2 } = new MessageChannel();
    const ctx = { port: port2 };
    try {
      const initial = nextMessage(port1, 'scroll-change');
      setupScrollReport(ctx);
      await initial;
      window.dispatchEvent(new PointerEvent('pointerdown'));
      ctx.reportHostScroll();
      const away = nextMessage(port1, 'scroll-change');
      window.scrollTo(0, 700);
      await away;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const before = Date.now();
      const back = nextMessage(port1, 'scroll-change');
      window.scrollTo(0, 0);
      const report = await back;
      expect(report.scrollY).to.equal(0);
      expect(report.inputAt).to.be.at.least(before);
    } finally {
      ctx.stopScrollReport?.();
      port1.close();
      port2.close();
    }
  });

  it('takes a pointer that stopped scrolling as released when the host scrolls', async () => {
    const { port1, port2 } = new MessageChannel();
    const ctx = { port: port2 };
    const { now } = Date;
    try {
      const initial = nextMessage(port1, 'scroll-change');
      setupScrollReport(ctx);
      await initial;
      window.dispatchEvent(new PointerEvent('pointerdown'));
      const pressedAt = now();
      Date.now = () => now() + 1500;
      ctx.reportHostScroll();
      const scrolled = nextMessage(port1, 'scroll-change');
      window.scrollTo(0, 700);
      const report = await scrolled;
      expect(report.scrollY).to.equal(700);
      expect(report.inputAt).to.be.at.most(pressedAt);
    } finally {
      Date.now = now;
      ctx.stopScrollReport?.();
      port1.close();
      port2.close();
    }
  });

  it('reports over the INIT port and scrolls to anchored SCROLL_TO_POS requests', async () => {
    const url = window.location.href;
    const channel = new MessageChannel();
    window.history.replaceState(null, '', '?controller=parent');
    try {
      await loadQuickEdit({}, async () => {});
      const report = nextMessage(channel.port1, 'scroll-change');
      window.dispatchEvent(new MessageEvent('message', {
        source: window.parent,
        ports: [channel.port2],
        data: { type: 'init', payload: { config: { canWrite: true } } },
      }));
      expect((await report).anchors).to.have.length(3);

      window.dispatchEvent(new PointerEvent('pointerdown'));
      const pressedAt = Date.now();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const moved = nextMessage(channel.port1, 'scroll-change');
      channel.port1.postMessage({
        type: 'scroll-to-pos',
        payload: { proseIndex: 100, offset: 200, align: 'top' },
      });
      const { scrollY, inputAt } = await moved;
      expect(scrollY).to.equal(1600);
      expect(inputAt).to.be.at.most(pressedAt);

      const dragged = nextMessage(channel.port1, 'scroll-change');
      window.scrollTo(0, 1500);
      expect((await dragged).inputAt).to.be.above(pressedAt);
    } finally {
      channel.port1.close();
      channel.port2.close();
      window.history.replaceState(null, '', url);
    }
  });
});
