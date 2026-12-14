import { expect } from '@esm-bundle/chai';
import '../../../../../nx2/blocks/chat-ao/share-offer-card/share-offer-card.js';

async function mount(pending, onDismiss) {
  const el = document.createElement('nx-share-offer-card');
  el.pending = pending;
  el.onDismiss = onDismiss;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

describe('nx-share-offer-card', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders nothing when there is no pending offer', async () => {
    const el = await mount(null);
    expect(el.shadowRoot.querySelector('.share-offer-card')).to.equal(null);
  });

  it('renders the offer with Share/No thanks actions when an offer is pending', async () => {
    const el = await mount({ turnId: 't1', toolUseId: 'ctu_1', reason: 'Stuck on export.' });
    const root = el.shadowRoot;
    expect(root.querySelector('.share-offer-text')).to.not.equal(null);
    const buttons = [...root.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(buttons).to.include('No thanks');
    expect(buttons.some((t) => t.startsWith('Share conversation'))).to.equal(true);
  });

  it('calls onDismiss when "No thanks" is clicked, without touching pending', async () => {
    let dismissed = false;
    const el = await mount(
      { turnId: 't1', toolUseId: 'ctu_1', reason: 'Stuck.' },
      () => { dismissed = true; },
    );
    [...el.shadowRoot.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'No thanks')
      .click();
    expect(dismissed).to.equal(true);
  });

  it('resets submit/error/accepted state when a new pending offer replaces the old one', async () => {
    const el = await mount({ turnId: 't1', toolUseId: 'ctu_1', reason: 'First.' });
    el._submitError = 'boom';
    el._accepted = true;
    await el.updateComplete;

    el.pending = { turnId: 't2', toolUseId: 'ctu_2', reason: 'Second.' };
    await el.updateComplete;

    expect(el._submitError).to.equal(undefined);
    expect(el._accepted).to.equal(false);
    expect(el.shadowRoot.querySelector('.share-offer-status')).to.equal(null);
  });
});
