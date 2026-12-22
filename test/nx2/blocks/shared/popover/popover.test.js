import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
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

describe('nx-popover content width', () => {
  let anchor;
  let pop;

  beforeEach(async () => {
    anchor = document.createElement('button');
    anchor.textContent = 'New';
    Object.assign(anchor.style, { position: 'fixed', top: '0', right: '0', width: '60px' });
    pop = document.createElement('nx-popover');
    document.body.append(anchor, pop);
    await pop.updateComplete;
  });

  afterEach(() => {
    anchor.remove();
    pop.remove();
  });

  it('does not wrap content that grew while it was closed', async () => {
    const label = document.createElement('span');
    label.textContent = 'Short';
    pop.append(label);

    pop.show({ anchor });
    await settle(pop);
    pop.close();
    await pop.updateComplete;

    label.textContent = 'A much longer menu label';
    pop.show({ anchor });
    await settle(pop);

    expect(label.getClientRects()).to.have.length(1);
    expect(pop.getBoundingClientRect().right).to.be.at.most(window.innerWidth);
  });
});

describe('nx-popover inside a modal dialog', () => {
  let dialog;
  let anchor;
  let pop;

  beforeEach(async () => {
    dialog = document.createElement('dialog');
    anchor = document.createElement('button');
    anchor.textContent = 'Open';
    pop = document.createElement('nx-popover');
    pop.textContent = 'Menu';
    dialog.append(anchor, pop);
    document.body.append(dialog);
    dialog.showModal();
    anchor.focus();
    await pop.updateComplete;
  });

  afterEach(() => {
    dialog.remove();
  });

  it('closes only the popover on Escape, leaving the dialog open', async () => {
    pop.show({ anchor });
    await settle(pop);

    await sendKeys({ press: 'Escape' });
    await settle(pop);

    expect(pop.open).to.equal(false);
    expect(dialog.open).to.equal(true);
  });

  it('lets the next Escape close the dialog once the popover is closed', async () => {
    pop.show({ anchor });
    await settle(pop);
    await sendKeys({ press: 'Escape' });
    await settle(pop);
    expect(pop.open).to.equal(false);
    expect(dialog.open, 'dialog still open before the next Escape').to.equal(true);

    await sendKeys({ press: 'Escape' });

    expect(dialog.open).to.equal(false);
  });
});
