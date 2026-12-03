import { expect } from '@esm-bundle/chai';
import '../../../../../nx2/blocks/shared/popover/popover.js';

async function settle(popover) {
  await popover.updateComplete;
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

describe('nx-popover anchored dialogs', () => {
  let trigger;
  let popover;

  beforeEach(async () => {
    trigger = document.createElement('button');
    trigger.textContent = 'Details';
    popover = document.createElement('nx-popover');
    popover.setAttribute('role', 'dialog');
    popover.tabIndex = -1;
    popover.style.width = '320px';
    const text = document.createElement('p');
    text.textContent = 'Detail text';
    popover.append(text);
    document.body.append(trigger, popover);
    await settle(popover);
  });

  afterEach(() => {
    popover.remove();
    trigger.remove();
  });

  it('keeps focus in dialog content while repositioning', async () => {
    popover.show({ anchor: trigger });
    await settle(popover);
    popover.focus();
    const before = popover.getBoundingClientRect().top;
    trigger.style.marginTop = '40px';
    popover.reposition();
    await settle(popover);
    expect(document.activeElement).to.equal(popover);
    expect(popover.open).to.equal(true);
    expect(popover.getBoundingClientRect().top).to.be.greaterThan(before);
  });

  it('keeps an end-aligned dialog within the left viewport edge', async () => {
    popover.show({ anchor: trigger, placement: 'below-end' });
    await settle(popover);
    const rect = popover.getBoundingClientRect();
    expect(rect.left).to.be.at.least(0);
    expect(rect.right).to.be.at.most(window.innerWidth);
  });

  it('finishes a queued close after removal and reopens when reconnected', async () => {
    popover.show({ anchor: trigger });
    await settle(popover);
    popover.close();
    popover.remove();
    await settle(popover);
    expect(popover.open).to.equal(false);
    expect(popover.matches(':popover-open')).to.equal(false);
    document.body.append(popover);
    popover.show({ anchor: trigger });
    await settle(popover);
    expect(popover.matches(':popover-open')).to.equal(true);
  });
});
