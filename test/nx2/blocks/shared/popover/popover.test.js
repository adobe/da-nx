import { expect } from '@esm-bundle/chai';
import { setConfig } from '../../../../../nx2/scripts/nx.js';

await setConfig({ hostnames: [] });
await import('../../../../../nx2/blocks/shared/popover/popover.js');

const frame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });

describe('nx-popover', () => {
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
    await pop.updateComplete;
    await frame();
    pop.close();
    await pop.updateComplete;

    label.textContent = 'A much longer menu label';
    pop.show({ anchor });
    await pop.updateComplete;
    await frame();

    expect(label.getClientRects()).to.have.length(1);
    expect(pop.getBoundingClientRect().right).to.be.at.most(window.innerWidth);
  });
});
