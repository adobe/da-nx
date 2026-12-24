import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
import { setConfig } from '../../../../../nx2/scripts/nx.js';

// picker.js reads getConfig() at import time.
await setConfig({ hostnames: [] });
await import('../../../../../nx2/blocks/shared/picker/picker.js');

const ITEMS = [
  { value: 'red', label: 'Red', swatch: '#ff0000' },
  { value: 'blue', label: 'Blue', swatch: '#0000ff' },
  { value: 'plain', label: 'Plain' },
];

async function createPicker({ items = ITEMS, value, multiple, values } = {}) {
  const el = document.createElement('nx-picker');
  el.items = items;
  if (value !== undefined) el.value = value;
  if (multiple) el.multiple = true;
  if (values) el.values = values;
  document.body.append(el);
  await el.updateComplete;
  return el;
}

const triggerSwatch = (el) => el.shadowRoot.querySelector('.picker-trigger .picker-swatch');

describe('nx-picker swatch', () => {
  afterEach(() => {
    document.querySelectorAll('nx-picker').forEach((el) => el.remove());
  });

  it('renders a color swatch on items with item.swatch', async () => {
    const el = await createPicker();
    const swatch = el.shadowRoot.querySelector('[data-value="red"] .picker-swatch');
    expect(swatch).to.not.be.null;
    expect(swatch.style.background).to.equal('rgb(255, 0, 0)');
  });

  it('does not render a swatch on items without item.swatch', async () => {
    const el = await createPicker();
    expect(el.shadowRoot.querySelector('[data-value="plain"] .picker-swatch')).to.be.null;
  });

  it('renders the selected item swatch in the trigger', async () => {
    const el = await createPicker({ value: 'blue' });
    expect(triggerSwatch(el)).to.not.be.null;
    expect(triggerSwatch(el).style.background).to.equal('rgb(0, 0, 255)');
  });

  it('updates the trigger swatch when value changes', async () => {
    const el = await createPicker({ value: 'red' });
    el.value = 'blue';
    await el.updateComplete;
    expect(triggerSwatch(el).style.background).to.equal('rgb(0, 0, 255)');
  });

  it('does not render a trigger swatch when the selected item has none', async () => {
    const el = await createPicker({ value: 'plain' });
    expect(triggerSwatch(el)).to.be.null;
  });

  it('keeps the trigger swatch when labelOverride is set', async () => {
    const el = await createPicker({ value: 'red' });
    el.labelOverride = 'Custom';
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.picker-trigger-label').textContent).to.equal('Custom');
    expect(triggerSwatch(el)).to.not.be.null;
  });

  it('exposes the trigger label for consumer styling without a content slot', async () => {
    const el = await createPicker({ value: 'plain' });
    expect(el.shadowRoot.querySelector('slot')).to.be.null;
    expect(el.shadowRoot.querySelector('.picker-trigger-label').textContent).to.equal('Plain');
    expect(el.shadowRoot.querySelector('.picker-trigger-label').part.contains('label')).to.be.true;
  });

  it('keeps a fixed trigger label while updating the selected item and checkmark', async () => {
    const el = await createPicker({ value: 'red' });
    el.labelOverride = 'Sort';
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.picker-trigger-label').textContent).to.equal('Sort');
    expect(el.shadowRoot.querySelector('[data-value="red"]').getAttribute('aria-selected'))
      .to.equal('true');
    el.value = 'blue';
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.picker-trigger-label').textContent).to.equal('Sort');
    expect(el.shadowRoot.querySelector('[data-value="red"]').getAttribute('aria-selected'))
      .to.equal('false');
    expect(el.shadowRoot.querySelector('[data-value="blue"]').getAttribute('aria-selected'))
      .to.equal('true');
    expect(el.shadowRoot.querySelector('[data-value="blue"] svg')).to.not.be.null;
    expect(el.shadowRoot.querySelector('[data-value="red"] svg')).to.be.null;
  });

  it('supports optional descriptions and text-only actions', async () => {
    const el = await createPicker({
      value: 'draft',
      items: [
        { value: 'draft', label: 'Draft', description: 'Not published' },
        { value: 'add', label: 'Add status', action: true },
      ],
    });
    expect(el.shadowRoot.querySelector('.picker-item-description').textContent).to.equal('Not published');
    expect(el.shadowRoot.querySelector('[data-value="draft"]').getAttribute('aria-label')).to.equal('Draft, Not published');
    expect(el.shadowRoot.querySelector('[data-value="add"] svg')).to.be.null;
    const change = new Promise((resolve) => { el.addEventListener('change', resolve, { once: true }); });
    el.shadowRoot.querySelector('[data-value="add"]').click();
    expect((await change).detail.value).to.equal('add');
    expect(el.value).to.equal('draft');
  });

  it('updates the trigger expanded state when opened and closed', async () => {
    const el = await createPicker();
    el.show();
    await el._popover.updateComplete;
    expect(el._button.getAttribute('aria-expanded')).to.equal('true');
    el.close();
    expect(el._button.getAttribute('aria-expanded')).to.equal('false');
  });

  it('preserves explicit accessible names and does not treat an action as a selection', async () => {
    const el = await createPicker({
      items: [
        { value: 'draft', label: 'Draft', description: 'Not published', ariaLabel: 'Current draft' },
        { value: 'add', label: 'Add...', action: true },
      ],
      value: 'draft',
    });
    expect(el.shadowRoot.querySelector('[data-value="draft"]').getAttribute('aria-label')).to.equal('Current draft');
    const action = el.shadowRoot.querySelector('[data-value="add"]');
    const changes = [];
    el.addEventListener('change', ({ detail }) => changes.push(detail.value));
    action.click();
    expect(changes).to.deep.equal(['add']);
    expect(el.value).to.equal('draft');
  });

  it('allows checkmark color overrides without changing menu text or default colors', async () => {
    const el = await createPicker({ value: 'plain' });
    const check = el.shadowRoot.querySelector('.picker-check');
    const row = el.shadowRoot.querySelector('[data-value="plain"]');
    const defaultColor = getComputedStyle(check).color;
    const textColor = getComputedStyle(row).color;
    el.style.setProperty('--nx-picker-check-color', 'rgb(0, 0, 255)');
    expect(getComputedStyle(check).color).to.equal('rgb(0, 0, 255)');
    expect(getComputedStyle(row).color).to.equal(textColor);
    el.style.removeProperty('--nx-picker-check-color');
    expect(getComputedStyle(check).color).to.equal(defaultColor);
  });

  it('keeps end checks by default and reserves leading space only for selectable start-check rows', async () => {
    const el = await createPicker({
      items: [...ITEMS, { value: 'add', label: 'Add...', action: true }],
      value: 'red',
    });
    const row = () => el.shadowRoot.querySelector('[data-value="red"]');
    expect(row().lastElementChild.classList.contains('picker-check')).to.be.true;
    el.checkPosition = 'start';
    await el.updateComplete;
    expect(row().firstElementChild.classList.contains('picker-check-slot')).to.be.true;
    expect(row().querySelectorAll('.picker-check')).to.have.length(1);
    expect(el.shadowRoot.querySelector('[data-value="plain"] .picker-check-slot')).to.exist;
    expect(el.shadowRoot.querySelector('[data-value="add"] .picker-check-slot')).to.be.null;
    el.multiple = true;
    el.values = ['red', 'blue'];
    await el.updateComplete;
    expect(el.shadowRoot.querySelectorAll('.picker-check-slot .picker-check')).to.have.length(2);
  });

  it('accepts a menu-width override', async () => {
    const el = await createPicker();
    el.style.setProperty('--nx-picker-menu-width', '18rem');
    el.show();
    expect(el.shadowRoot.querySelector('nx-popover').style.width).to.equal('18rem');
    el.close();
  });

  describe('menu max height', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({ value: `v${i}`, label: `Option ${i}` }));

    const openMenu = async (maxHeight) => {
      const el = await createPicker({ items });
      if (maxHeight) el.style.setProperty('--nx-picker-menu-max-height', maxHeight);
      el.show();
      const popover = el.shadowRoot.querySelector('nx-popover');
      await popover.updateComplete;
      await new Promise(requestAnimationFrame);
      return { el, popover };
    };

    it('is not capped by default', async () => {
      const { el, popover } = await openMenu();
      expect(popover.getBoundingClientRect().height).to.be.greaterThan(150);
      el.close();
    });

    it('caps the menu and scrolls when --nx-picker-menu-max-height is set', async () => {
      const { el, popover } = await openMenu('150px');
      expect(popover.getBoundingClientRect().height).to.be.at.most(150);
      expect(popover.scrollHeight).to.be.greaterThan(popover.clientHeight);
      el.close();
    });
  });

  it('keeps keyboard selection and expanded state working with described items', async () => {
    const el = await createPicker({
      items: [{ value: 'draft', label: 'Draft', description: 'Not published' }, { value: 'live', label: 'Live' }],
      value: 'draft',
    });
    const toggled = new Promise((resolve) => {
      el.shadowRoot.querySelector('nx-popover').addEventListener('toggle', resolve, { once: true });
    });
    el.shadowRoot.querySelector('.picker-trigger').click();
    await toggled;
    await new Promise(requestAnimationFrame);
    expect(el.shadowRoot.querySelector('.picker-trigger').getAttribute('aria-expanded')).to.equal('true');
    await sendKeys({ press: 'ArrowDown' });
    await sendKeys({ press: 'Enter' });
    await el.updateComplete;
    expect(el.value).to.equal('live');
    expect(el.shadowRoot.querySelector('.picker-trigger').getAttribute('aria-expanded')).to.equal('false');
  });
});

describe('nx-picker close event', () => {
  afterEach(() => {
    document.querySelectorAll('.picker-wrapper').forEach((el) => el.remove());
  });

  async function createWrappedPicker({ ignoreFocus } = {}) {
    const wrapper = document.createElement('div');
    wrapper.className = 'picker-wrapper';
    const el = document.createElement('nx-picker');
    el.items = ITEMS;
    el.value = 'blue';
    if (ignoreFocus) el.ignoreFocus = true;
    wrapper.append(el);
    document.body.append(wrapper);
    await el.updateComplete;
    const closes = [];
    wrapper.addEventListener('close', (e) => closes.push(e));
    return { wrapper, el, closes, trigger: el.shadowRoot.querySelector('.picker-trigger') };
  }

  async function openPicker(el, trigger) {
    const toggled = new Promise((resolve) => {
      el.shadowRoot.querySelector('nx-popover').addEventListener('toggle', resolve, { once: true });
    });
    trigger.click();
    await toggled;
    await new Promise(requestAnimationFrame);
  }

  it('keeps its popover close event inside the picker and returns focus to the trigger', async () => {
    const { el, closes, trigger } = await createWrappedPicker();
    await openPicker(el, trigger);
    expect(el.shadowRoot.activeElement.dataset.value).to.equal('blue');

    await sendKeys({ press: 'Escape' });
    await el.updateComplete;

    expect(el.open).to.be.false;
    expect(el.shadowRoot.activeElement).to.equal(trigger);
    expect(trigger.getAttribute('aria-expanded')).to.equal('false');
    expect(closes).to.have.length(0);
  });

  it('leaves focus where it is when closed while focus is outside the list', async () => {
    const { wrapper, el, closes, trigger } = await createWrappedPicker({ ignoreFocus: true });
    const input = document.createElement('input');
    wrapper.append(input);
    input.focus();
    await openPicker(el, trigger);
    expect(document.activeElement === input, 'opening keeps focus on the outside input').to.be.true;

    el.close();
    await el.updateComplete;

    expect(el.open).to.be.false;
    expect(document.activeElement === input, 'focus stays on the outside input').to.be.true;
    expect(closes).to.have.length(0);
  });
});

describe('nx-picker multiple', () => {
  afterEach(() => {
    document.querySelectorAll('nx-picker').forEach((el) => el.remove());
  });

  const item = (el, v) => el.shadowRoot.querySelector(`[data-value="${v}"]`);
  const label = (el) => el.shadowRoot.querySelector('.picker-trigger-label').textContent;

  it('toggles values on and off', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    item(el, 'red').click();
    await el.updateComplete;
    expect(el.values).to.deep.equal(['red']);
    expect(item(el, 'red').getAttribute('aria-selected')).to.equal('true');
    item(el, 'red').click();
    await el.updateComplete;
    expect(el.values).to.deep.equal([]);
    expect(item(el, 'red').getAttribute('aria-selected')).to.equal('false');
  });

  it('creates a new array on each change', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    const before = el.values;
    item(el, 'red').click();
    expect(el.values).to.not.equal(before);
  });

  it('keeps the popover open after a toggle', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    el.show();
    await el.updateComplete;
    item(el, 'red').click();
    await el.updateComplete;
    expect(el.open).to.be.true;
  });

  it('fires change with value, values, selected', async () => {
    const el = await createPicker({ multiple: true, values: ['blue'] });
    const events = [];
    el.addEventListener('change', (e) => events.push(e.detail));
    item(el, 'red').click();
    item(el, 'blue').click();
    expect(events[0]).to.deep.equal({ value: 'red', values: ['blue', 'red'], selected: true });
    expect(events[1]).to.deep.equal({ value: 'blue', values: ['red'], selected: false });
  });

  it('joins selected labels in the trigger without a swatch', async () => {
    const el = await createPicker({ multiple: true, values: ['red', 'plain'] });
    expect(label(el)).to.equal('Red, Plain');
    expect(triggerSwatch(el)).to.be.null;
  });

  it('falls back to placeholder and honors labelOverride', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    el.placeholder = 'Pick';
    await el.updateComplete;
    expect(label(el)).to.equal('Pick');
    el.values = ['red'];
    el.labelOverride = 'Colors';
    await el.updateComplete;
    expect(label(el)).to.equal('Colors');
  });

  it('ignores value in multiple mode', async () => {
    const el = await createPicker({ multiple: true, value: 'red', values: ['blue'] });
    expect(item(el, 'red').getAttribute('aria-selected')).to.equal('false');
    expect(label(el)).to.equal('Blue');
  });

  it('sets aria-multiselectable on the listbox', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    expect(el.shadowRoot.querySelector('ul[role=listbox]').getAttribute('aria-multiselectable')).to.equal('true');
  });

  it('does not set aria-multiselectable in single mode', async () => {
    const el = await createPicker();
    expect(el.shadowRoot.querySelector('ul[role=listbox]').hasAttribute('aria-multiselectable')).to.be.false;
  });

  it('Enter toggles without closing', async () => {
    const el = await createPicker({ multiple: true, values: [] });
    el.show();
    await el.updateComplete;
    el._active = 'blue';
    el.handleKey('Enter');
    await el.updateComplete;
    expect(el.values).to.deep.equal(['blue']);
    expect(el.open).to.be.true;
  });

  it('activates the first selected item on open', async () => {
    const el = await createPicker({ multiple: true, values: ['plain', 'blue'] });
    el._onPopoverToggle({ newState: 'open' });
    expect(el._active).to.equal('blue');
  });

  it('action items close and fire change with value only', async () => {
    const items = [...ITEMS, { value: 'clear', label: 'Clear all', action: true }];
    const el = await createPicker({ items, multiple: true, values: ['red'] });
    el.show();
    await el.updateComplete;
    const events = [];
    el.addEventListener('change', (e) => events.push(e.detail));
    item(el, 'clear').click();
    await el.updateComplete;
    expect(events).to.deep.equal([{ value: 'clear' }]);
    expect(el.values).to.deep.equal(['red']);
    expect(el.open).to.be.false;
  });

  it('single-select still closes and fires change', async () => {
    const el = await createPicker({ value: 'red' });
    el.show();
    await el.updateComplete;
    const events = [];
    el.addEventListener('change', (e) => events.push(e.detail));
    item(el, 'blue').click();
    await el.updateComplete;
    expect(el.value).to.equal('blue');
    expect(events).to.deep.equal([{ value: 'blue' }]);
    expect(el.open).to.be.false;
  });
});
