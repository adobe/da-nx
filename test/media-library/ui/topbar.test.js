import { expect } from '@esm-bundle/chai';
import '../../../nx/blocks/media-library/ui/views/topbar/topbar.js';

describe('media-library view selector', () => {
  let el;

  beforeEach(async () => {
    el = document.createElement('nx-media-topbar');
    document.body.append(el);
    await el.updateComplete;
  });

  afterEach(() => {
    el.remove();
  });

  it('exposes labelled Grid/List buttons using SVG icons and selected state', async () => {
    const buttons = el.shadowRoot.querySelectorAll('.view-btn');
    expect(buttons).to.have.length(2);
    expect(buttons[0].getAttribute('aria-pressed')).to.equal('true');
    expect(buttons[1].getAttribute('aria-label')).to.equal('List view');
    expect(buttons[1].querySelector('svg use')).not.to.equal(null);
    el.viewMode = 'list';
    await el.updateComplete;
    expect(buttons[0].getAttribute('aria-pressed')).to.equal('false');
    expect(buttons[1].getAttribute('aria-pressed')).to.equal('true');
  });

  it('requests a presentation change without clearing the search', () => {
    const events = [];
    el.addEventListener('view-change', (event) => events.push(event.detail));
    el._inputValue = 'hero';
    const button = el.shadowRoot.querySelector('[aria-label="List view"]');
    expect(button).not.to.equal(null);
    button.click();
    expect(events).to.deep.equal([{ value: 'list' }]);
    expect(el._inputValue).to.equal('hero');
  });

  it('keeps long result counts centered and separated from search while idle or loading', async () => {
    el.style.cssText = 'display:block;width:1000px';
    el.resultSummary = '1,553 images';
    for (const loading of [false, true]) {
      el.isBackgroundRefreshInProgress = loading;
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
      const root = el.shadowRoot;
      expect(!!root.querySelector('.result-count-spinner')).to.equal(loading);
      const input = root.querySelector('input').getBoundingClientRect();
      const count = root.querySelector('.result-count').getBoundingClientRect();
      expect(count.left - input.right).to.be.closeTo(24, 0.5);
      const toolbar = root.querySelector('.top-bar').getBoundingClientRect();
      expect((input.left + count.right) / 2).to.be.closeTo(toolbar.left + toolbar.width / 2, 1);
    }
  });
});
