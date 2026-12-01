import { expect } from '@esm-bundle/chai';
import { sendKeys, sendMouse } from '@web/test-runner-commands';

async function makePills(props) {
  const el = document.createElement('nx-pills');
  Object.assign(el, props);
  document.body.append(el);
  await el.updateComplete;
  return el;
}

async function settleComment(el) {
  await el.updateComplete;
  await el.shadowRoot.querySelector('nx-popover')?.updateComplete;
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

async function clickElement(element) {
  const { x, y, width, height } = element.getBoundingClientRect();
  await sendMouse({ type: 'click', position: [Math.round(x + width / 2), Math.round(y + height / 2)] });
}

describe('nx-pills', () => {
  let el;
  let styles;

  before(async () => {
    styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '/nx2/styles/styles.css';
    await new Promise((resolve, reject) => {
      styles.onload = resolve;
      styles.onerror = reject;
      document.head.append(styles);
    });
    await import('../../../../../nx2/blocks/shared/pills/pills.js');
  });

  after(() => {
    styles.remove();
  });

  afterEach(() => {
    el?.remove();
  });

  it('accepts the medium size attribute', async () => {
    el = document.createElement('nx-pills');
    el.setAttribute('size', 'm');
    document.body.append(el);
    await el.updateComplete;
    expect(el.size).to.equal('m');
  });

  describe('comments', () => {
    let outside;
    let other;
    const buttons = () => [...el.shadowRoot.querySelectorAll('.pill-comment')];
    const popover = () => el.shadowRoot.querySelector('#pill-comment');

    beforeEach(async () => {
      el = await makePills({
        items: [{ id: 'group', label: 'support/group', comment: 'Adobe Support' }],
      });
      outside = document.createElement('button');
      outside.textContent = 'Outside';
      outside.style.display = 'block';
      outside.style.marginTop = '200px';
      document.body.append(outside);
    });

    afterEach(() => {
      outside.remove();
      other?.remove();
      other = null;
    });

    it('omits empty comment controls and puts the comment after close without changing labels', async () => {
      el.items = [
        { id: 'missing', label: 'missing' },
        ...[null, '', ' \n '].map((comment, i) => ({ id: String(i), label: String(i), comment })),
        { id: 'note', label: 'note', comment: 'Details' },
      ];
      await settleComment(el);
      expect(buttons()).to.have.lengthOf(1);
      const trigger = buttons()[0];
      expect(trigger.previousElementSibling.getAttribute('aria-label')).to.equal('Remove note');
      expect(trigger.nextElementSibling.textContent).to.equal('note');
      expect(trigger.nextElementSibling.title).to.equal('note');
      expect(trigger.getAttribute('aria-label')).to.equal('Show comment for note');
      expect(trigger.getAttribute('aria-haspopup')).to.equal('dialog');
      expect(el.shadowRoot.getElementById(trigger.getAttribute('aria-controls'))).to.equal(popover());
    });

    [false, true].forEach((pinnable) => {
      it(`reads plain-text comments without removing, pinning, or activating with pinnable=${pinnable}`, async () => {
        const comment = 'Support <team> "admins"\nSecond line';
        el.items = [{ id: 'group', label: 'support/group', comment, pinnable, removable: false }];
        await settleComment(el);
        const events = [];
        ['nx-pill-remove', 'nx-pill-pin', 'nx-pill-activate'].forEach((name) => {
          el.addEventListener(name, () => events.push(name));
        });
        await clickElement(buttons()[0]);
        await settleComment(el);
        expect(popover().open).to.equal(true);
        expect(popover().getAttribute('role')).to.equal('dialog');
        expect(popover().getAttribute('aria-label')).to.equal('Comment for support/group');
        expect(popover().querySelector('#pill-comment-text').textContent).to.equal(comment);
        expect(popover().querySelector('team')).to.equal(null);
        expect(events).to.deep.equal([]);
        expect(el.shadowRoot.querySelector('.pill-label').textContent).to.equal('support/group');
      });
    });

    ['Enter', 'Space'].forEach((key) => {
      it(`opens with ${key}, exposes the comment to focus, and restores focus on Escape`, async () => {
        const trigger = buttons()[0];
        trigger.focus();
        expect(popover().open).to.not.equal(true);
        await sendKeys({ press: key });
        await settleComment(el);
        expect(popover().open).to.equal(true);
        expect(trigger.getAttribute('aria-expanded')).to.equal('true');
        expect(el.shadowRoot.activeElement).to.equal(popover());
        expect(popover().getAttribute('aria-describedby')).to.equal('pill-comment-text');
        await sendKeys({ press: 'Escape' });
        await settleComment(el);
        expect(popover().open).to.equal(false);
        expect(trigger.getAttribute('aria-expanded')).to.equal('false');
        expect(el.shadowRoot.activeElement).to.equal(trigger);
        expect(getComputedStyle(trigger).outlineStyle).to.equal('solid');
      });
    });

    it('toggles closed on a second pointer activation of the trigger', async () => {
      const trigger = buttons()[0];
      await clickElement(trigger);
      await settleComment(el);
      expect(popover().open).to.equal(true);
      await clickElement(trigger);
      await settleComment(el);
      expect(popover().open).to.equal(false);
      expect(trigger.getAttribute('aria-expanded')).to.equal('false');
      expect(el.shadowRoot.activeElement).to.equal(trigger);
    });

    it('closes explicitly and returns focus to the trigger', async () => {
      buttons()[0].click();
      await settleComment(el);
      await clickElement(popover().querySelector('.comment-close'));
      await settleComment(el);
      expect(popover().open).to.equal(false);
      expect(el.shadowRoot.activeElement).to.equal(buttons()[0]);
    });

    it('dismisses outside clicks without stealing focus', async () => {
      buttons()[0].click();
      await settleComment(el);
      await clickElement(outside);
      await settleComment(el);
      expect(popover().open).to.equal(false);
      expect(document.activeElement).to.equal(outside);
      expect(buttons()[0].getAttribute('aria-expanded')).to.equal('false');
    });

    it('allows Tab to leave the comment without taking focus back', async () => {
      buttons()[0].click();
      await settleComment(el);
      await sendKeys({ press: 'Tab' });
      expect(el.shadowRoot.activeElement).to.equal(popover().querySelector('.comment-close'));
      await sendKeys({ press: 'Tab' });
      await settleComment(el);
      expect(popover().open).to.equal(false);
      expect(document.activeElement).to.equal(outside);
    });

    it('returns to the trigger when Shift+Tab leaves the comment', async () => {
      buttons()[0].click();
      await settleComment(el);
      await sendKeys({ down: 'Shift' });
      try {
        await sendKeys({ press: 'Tab' });
      } finally {
        await sendKeys({ up: 'Shift' });
      }
      await settleComment(el);
      expect(popover().open).to.equal(false);
      expect(el.shadowRoot.activeElement).to.equal(buttons()[0]);
    });

    it('shows the clicked occurrence when multiple rules have the same group ID', async () => {
      el.items = [
        { id: 'same', label: 'same', comment: 'First rule' },
        { id: 'same', label: 'same', comment: 'Second rule' },
      ];
      await settleComment(el);
      buttons()[0].click();
      await settleComment(el);
      buttons()[1].click();
      await settleComment(el);
      expect(popover().open).to.equal(true);
      expect(popover().anchor).to.equal(buttons()[1]);
      expect(popover().querySelector('p').textContent).to.equal('Second rule');
      expect(buttons().map((button) => button.getAttribute('aria-expanded'))).to.deep.equal(['false', 'true']);
    });

    it('dismisses a comment when another pills instance is opened', async () => {
      other = await makePills({ items: [{ id: 'other', label: 'other', comment: 'Other comment' }] });
      buttons()[0].click();
      await settleComment(el);
      await clickElement(other.shadowRoot.querySelector('.pill-comment'));
      await settleComment(other);
      expect(popover().open).to.equal(false);
      expect(other.shadowRoot.querySelector('nx-popover').open).to.equal(true);
      expect(buttons()[0].getAttribute('aria-expanded')).to.equal('false');
    });

    const changes = {
      filtering: (items) => items.slice(1),
      reordering: (items) => [...items].reverse(),
      'comment replacement': (items) => [{ ...items[0], comment: 'Changed comment' }, items[1]],
      clearing: () => [],
    };
    Object.entries(changes).forEach(([name, change]) => {
      it(`dismisses stale content after ${name}`, async () => {
        el.items = [...el.items, { id: 'other', label: 'other', comment: 'Other' }];
        await settleComment(el);
        buttons()[0].click();
        await settleComment(el);
        const oldPopover = popover();
        el.items = change(el.items);
        await settleComment(el);
        expect(oldPopover.open).to.equal(false);
        expect(buttons().every((button) => button.getAttribute('aria-expanded') === 'false')).to.equal(true);
        expect(popover()?.textContent || '').to.not.contain('Adobe Support');
      });
    });

    it('closes and releases its anchor on disconnect', async () => {
      buttons()[0].click();
      await settleComment(el);
      const oldPopover = popover();
      el.remove();
      await settleComment(el);
      expect(oldPopover.open).to.equal(false);
      expect(oldPopover.matches(':popover-open')).to.equal(false);
      document.body.append(el);
      await settleComment(el);
      buttons()[0].click();
      await settleComment(el);
      expect(popover().open).to.equal(true);
      expect(el.shadowRoot.activeElement).to.equal(popover());
    });

    it('keeps focus and follows its anchor when the pill list scrolls', async () => {
      el.items = Array.from({ length: 6 }, (_, i) => ({
        id: String(i), label: `Group ${i}`, comment: `Comment ${i}`,
      }));
      el.style.display = 'block';
      el.style.width = '130px';
      await settleComment(el);
      buttons()[1].click();
      await settleComment(el);
      const { top } = popover().getBoundingClientRect();
      const list = el.shadowRoot.querySelector('.pills-container');
      list.scrollTop = 15;
      await settleComment(el);
      expect(list.scrollTop).to.be.greaterThan(0);
      expect(popover().open).to.equal(true);
      expect(el.shadowRoot.activeElement).to.equal(popover());
      expect(popover().getBoundingClientRect().top).to.be.lessThan(top);
    });

    it('keeps an end-aligned comment inside the left viewport edge', async () => {
      buttons()[0].click();
      await settleComment(el);
      popover().show({ anchor: buttons()[0], placement: 'below-end' });
      await settleComment(el);
      const rect = popover().getBoundingClientRect();
      expect(rect.left).to.be.at.least(0);
      expect(rect.right).to.be.at.most(window.innerWidth);
      expect(el.shadowRoot.activeElement).to.equal(popover());
    });

    it('wraps long comments without horizontal overflow and keeps the popup outside the scrolling list', async () => {
      el.items = [{ id: 'long', label: 'long', comment: `${'word'.repeat(1000)}\nLast line` }];
      el.style.display = 'block';
      el.style.width = '120px';
      el.style.marginLeft = `${Math.max(0, window.innerWidth - 180)}px`;
      await settleComment(el);
      buttons()[0].click();
      await settleComment(el);
      const rect = popover().getBoundingClientRect();
      expect(rect.left).to.be.at.least(0);
      expect(rect.right).to.be.at.most(window.innerWidth);
      expect(popover().scrollWidth).to.equal(popover().clientWidth);
      expect(popover().scrollHeight).to.be.greaterThan(popover().clientHeight);
      expect(getComputedStyle(popover().querySelector('p')).whiteSpace).to.equal('pre-wrap');
      expect(el.shadowRoot.querySelector('.pills-container').contains(popover())).to.equal(false);
    });
  });

  it('uses production sizing tokens and restores compact sizing', async () => {
    el = await makePills({
      items: [
        { id: 'file', label: 'notes.pdf', type: 'file' },
        { id: 'block', label: 'Block', type: 'block', pinnable: true },
        {
          id: 'image',
          label: 'hero.png',
          type: 'image',
          thumbnail: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
        },
      ],
    });
    const pill = el.shadowRoot.querySelector('.pill');
    const label = el.shadowRoot.querySelector('.pill-label');
    const close = el.shadowRoot.querySelector('.pill-icon svg');
    const pin = el.shadowRoot.querySelector('.pill-pin svg');
    const typeIcon = el.shadowRoot.querySelector('.pill-type-icon');
    const thumbnail = el.shadowRoot.querySelector('.pill-thumbnail');
    const list = el.shadowRoot.querySelector('.pills-container');
    const sizes = () => {
      const pillStyle = getComputedStyle(pill);
      const listStyle = getComputedStyle(list);
      return [
        getComputedStyle(label).fontSize, getComputedStyle(label).lineHeight,
        ...[close, pin, typeIcon, thumbnail].map((icon) => getComputedStyle(icon).width),
        pillStyle.padding, pillStyle.gap,
        pillStyle.borderRadius, pillStyle.maxWidth,
        listStyle.gap, listStyle.padding,
        getComputedStyle(thumbnail).borderRadius,
      ];
    };
    const small = sizes();
    expect(small).to.deep.equal([
      '12px', '16px', '12px', '14px', '14px', '16px',
      '4px 8px', '4px', '7px', '200px', '8px', '4px 0px', '2px',
    ]);

    el.size = 'm';
    await el.updateComplete;
    expect(el.getAttribute('size')).to.equal('m');
    expect(sizes()).to.deep.equal([
      '14px', '18px', '14px', '16px', '18px', '20px',
      '8px 12px', '8px', '8px', '240px', '12px', '8px 0px', '3px',
    ]);

    el.size = 's';
    await el.updateComplete;
    expect(sizes()).to.deep.equal(small);
  });

  ['s', 'm'].forEach((size) => {
    it(`fits two thumbnail rows and scrolls a third at size ${size}`, async () => {
      const items = ['first', 'second', 'third'].map((id) => ({
        id,
        label: id,
        type: 'image',
        thumbnail: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
      }));
      el = await makePills({ size, items: items.slice(0, 2) });
      el.style.display = 'block';
      el.style.width = '100px';
      const list = el.shadowRoot.querySelector('.pills-container');
      const rows = () => new Set(
        [...list.children].map((pill) => pill.getBoundingClientRect().top),
      ).size;
      expect(rows()).to.equal(2);
      expect(list.scrollHeight).to.equal(list.clientHeight);

      el.items = items;
      await el.updateComplete;
      expect(rows()).to.equal(3);
      expect(list.scrollHeight).to.be.greaterThan(list.clientHeight);
    });

    it(`lets hosts lift the two-row cap via --nx-pills-max-height at size ${size}`, async () => {
      const items = ['first', 'second', 'third'].map((id) => ({
        id,
        label: id,
        type: 'image',
        thumbnail: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
      }));
      el = await makePills({ size, items });
      el.style.display = 'block';
      el.style.width = '100px';
      el.style.setProperty('--nx-pills-max-height', 'none');
      const list = el.shadowRoot.querySelector('.pills-container');
      expect(getComputedStyle(list).maxHeight).to.equal('none');
      expect(list.scrollHeight).to.equal(list.clientHeight);
    });

    it(`caps pill width by default and lets hosts change it via --nx-pill-max-width at size ${size}`, async () => {
      const label = 'x'.repeat(200);
      el = await makePills({ size, items: [{ id: 'long', label }] });
      el.style.display = 'block';
      el.style.width = '600px';
      const pill = el.shadowRoot.querySelector('.pill');
      const cap = size === 'm' ? 240 : 200;
      expect(pill.getBoundingClientRect().width).to.equal(cap);

      el.style.setProperty('--nx-pill-max-width', '100%');
      expect(pill.getBoundingClientRect().width).to.equal(600);
    });
  });

  it('renders a remove button by default', async () => {
    el = await makePills({ items: [{ id: '1', label: 'hero.png', type: 'image' }] });
    const button = el.shadowRoot.querySelector('.pill button');
    expect(button.getAttribute('aria-label')).to.equal('Remove hero.png');
  });

  it('omits the action button when an item is not removable', async () => {
    el = await makePills({
      items: [
        { id: 'app', label: 'App', removable: false },
        { id: 'plugin', label: 'Plugin', removable: false },
      ],
    });
    const pills = [...el.shadowRoot.querySelectorAll('.pill')];
    expect(pills.map((pill) => pill.textContent.trim())).to.deep.equal(['App', 'Plugin']);
    expect(el.shadowRoot.querySelectorAll('.pill button').length).to.equal(0);
  });

  it('labels the list with "Attached items" by default', async () => {
    el = await makePills({ items: [{ id: '1', label: 'hero.png' }] });
    const list = el.shadowRoot.querySelector('.pills-container');
    expect(list.getAttribute('aria-label')).to.equal('Attached items');
  });

  it('uses a custom list label when provided', async () => {
    el = await makePills({ label: 'Type', items: [{ id: 'app', label: 'App', removable: false }] });
    const list = el.shadowRoot.querySelector('.pills-container');
    expect(list.getAttribute('aria-label')).to.equal('Type');
  });

  it('highlights items flagged as highlighted, on top of a host recolor', async () => {
    el = await makePills({
      items: [
        { id: 'a', label: 'a@x.com', removable: false },
        { id: 'b', label: 'b@x.com', removable: false, highlighted: true },
      ],
    });
    el.style.setProperty('--nx-pill-background', 'rgb(1, 2, 3)');
    const [plain, marked] = el.shadowRoot.querySelectorAll('.pill');
    expect(plain.classList.contains('highlighted')).to.be.false;
    expect(marked.classList.contains('highlighted')).to.be.true;
    expect(getComputedStyle(plain).backgroundColor).to.equal('rgb(1, 2, 3)');
    expect(getComputedStyle(marked).backgroundColor).to.equal('rgb(255, 218, 158)');
    expect(getComputedStyle(marked.querySelector('.pill-label')).color).to.equal('rgb(144, 51, 0)');

    el.style.setProperty('--nx-pill-highlight-background', 'rgb(7, 8, 9)');
    el.style.setProperty('--nx-pill-highlight-color', 'rgb(4, 5, 6)');
    expect(getComputedStyle(marked).backgroundColor).to.equal('rgb(7, 8, 9)');
    expect(getComputedStyle(marked.querySelector('.pill-label')).color).to.equal('rgb(4, 5, 6)');
  });

  it('lets hosts recolor pills via custom properties', async () => {
    el = await makePills({ items: [{ id: 'app', label: 'App', removable: false }] });
    el.style.setProperty('--nx-pill-background', 'rgb(1, 2, 3)');
    el.style.setProperty('--nx-pill-color', 'rgb(4, 5, 6)');
    const pill = el.shadowRoot.querySelector('.pill');
    const label = el.shadowRoot.querySelector('.pill-label');
    expect(getComputedStyle(pill).backgroundColor).to.equal('rgb(1, 2, 3)');
    expect(getComputedStyle(label).color).to.equal('rgb(4, 5, 6)');
  });
});
