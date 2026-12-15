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

describe('nx-share-offer-card accept', () => {
  const origFetch = window.fetch;
  let posts;
  let respond;

  beforeEach(() => {
    posts = [];
    respond = () => new Response('{}', { status: 200 });
    window.fetch = async (url, opts = {}) => {
      posts.push({ url: url.toString(), body: JSON.parse(opts.body) });
      return respond();
    };
  });

  afterEach(() => {
    window.fetch = origFetch;
    document.body.innerHTML = '';
  });

  async function mountWithHost(pending) {
    const el = document.createElement('nx-share-offer-card');
    el.pending = pending;
    el.context = { org: 'acme', site: 'www', path: '/index' };
    el.episodeId = 'ep_123';
    el.harness = 'cma';
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
  }

  it('shows the model reason before consent', async () => {
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: 'Export failed.' });
    expect(el.shadowRoot.textContent).to.include('Export failed.');
  });

  it('posts the host episode, context and harness, then shows the thank-you state', async () => {
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: 'Export failed.' });

    await el._accept();
    await el.updateComplete;

    expect(posts).to.have.length(1);
    const { body } = posts[0];
    expect(body.sessionId).to.equal('ep_123');
    expect(body.context).to.deep.equal({
      org: 'acme', site: 'www', path: '/index', linkChatSession: true, harness: 'cma',
    });
    expect(body.message).to.include('Export failed.');
    expect(el.shadowRoot.querySelector('.share-offer-status')).to.not.equal(null);
  });

  it('shows an error when the post fails', async () => {
    respond = () => new Response('', { status: 500 });
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: '' });

    await el._accept();
    await el.updateComplete;

    expect(el.shadowRoot.querySelector('.share-offer-error')).to.not.equal(null);
  });

  it('ignores a late result once a newer offer replaced the pending one', async () => {
    let release;
    respond = () => new Promise((resolve) => { release = () => resolve(new Response('{}', { status: 200 })); });
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: '' });

    const accepting = el._accept();
    for (let i = 0; i < 50 && !release; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 0); });
    }
    el.pending = { turnId: 't2', toolUseId: 'c2', reason: '' };
    await el.updateComplete;
    release();
    await accepting;
    await el.updateComplete;

    expect(el._accepted).to.equal(false);
    expect(el._submitting).to.equal(false);
  });
});
