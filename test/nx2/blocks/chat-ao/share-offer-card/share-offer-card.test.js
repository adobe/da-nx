import { expect } from '@esm-bundle/chai';
import { DA_FEEDBACK } from '../../../../../nx2/utils/utils.js';
import '../../../../../nx2/blocks/chat-ao/share-offer-card/share-offer-card.js';

async function mount(pending, onDismiss) {
  const el = document.createElement('nx-share-offer-card');
  el.pending = pending;
  el.onDismiss = onDismiss;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

const button = (el, label) => [...el.shadowRoot.querySelectorAll('button')]
  .find((b) => b.textContent.trim() === label);

async function waitFor(check) {
  for (let i = 0; i < 50 && !check(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => { setTimeout(r, 0); });
  }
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
    expect(el.shadowRoot.querySelector('.share-offer-text')).to.not.equal(null);
    expect(button(el, 'No thanks')).to.not.equal(undefined);
    expect(button(el, 'Share conversation')).to.not.equal(undefined);
  });

  it('calls onDismiss when "No thanks" is clicked', async () => {
    let dismissed = false;
    const el = await mount(
      { turnId: 't1', toolUseId: 'ctu_1', reason: 'Stuck.' },
      () => { dismissed = true; },
    );
    button(el, 'No thanks').click();
    expect(dismissed).to.equal(true);
  });

  it('resets the error when a different offer replaces the old one', async () => {
    const el = await mount({ turnId: 't1', toolUseId: 'ctu_1', reason: 'First.' });
    el._submitError = 'boom';
    await el.updateComplete;

    el.pending = { turnId: 't2', toolUseId: 'ctu_2', reason: 'Second.' };
    await el.updateComplete;

    expect(el._submitError).to.equal(undefined);
  });

  it('shows the thank-you state for an offer the controller marked accepted', async () => {
    const el = await mount({
      turnId: 't1', toolUseId: 'ctu_1', reason: '', accepted: true,
    });
    expect(el.shadowRoot.querySelector('.share-offer-status')).to.not.equal(null);
    expect(button(el, 'Share conversation')).to.equal(undefined);
  });

  it('discloses the current page and the reason in the consent text', async () => {
    const el = await mount({ turnId: 't1', toolUseId: 'ctu_1', reason: 'Export failed.' });
    const text = el.shadowRoot.textContent;
    expect(text).to.include('Export failed.');
    expect(text).to.include('the current page');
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
      posts.push({ url: url.toString(), method: opts.method, body: JSON.parse(opts.body) });
      return respond();
    };
  });

  afterEach(() => {
    window.fetch = origFetch;
    document.body.innerHTML = '';
  });

  async function mountWithHost(pending, episodeId = 'ep_123') {
    const el = document.createElement('nx-share-offer-card');
    el.pending = pending;
    el.context = { org: 'acme', site: 'www', path: '/index' };
    el.episodeId = episodeId;
    el.harness = 'cma';
    el.onAccepted = () => { el.pending = { ...el.pending, accepted: true }; };
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
  }

  it('clicking Share posts the host episode, context and harness, then shows the thank-you state', async () => {
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: 'Export failed.' });

    button(el, 'Share conversation').click();
    await waitFor(() => el.pending.accepted);
    await el.updateComplete;

    expect(posts).to.have.length(1);
    expect(posts[0].url).to.equal(DA_FEEDBACK);
    expect(posts[0].method).to.equal('POST');
    const { body } = posts[0];
    expect(body.sessionId).to.equal('ep_123');
    expect(body.context).to.deep.equal({
      org: 'acme', site: 'www', path: '/index', linkChatSession: true, harness: 'cma',
    });
    expect(body.message).to.include('Export failed.');
    expect(el.shadowRoot.querySelector('.share-offer-status')).to.not.equal(null);
  });

  it('does not post or claim success without an episode id', async () => {
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: '' }, null);

    await el._accept();
    await el.updateComplete;

    expect(posts).to.have.length(0);
    expect(el.shadowRoot.querySelector('.share-offer-error')).to.not.equal(null);
    expect(el.pending.accepted).to.not.equal(true);
  });

  it('shows an error when the post fails', async () => {
    respond = () => new Response('', { status: 500 });
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: '' });

    await el._accept();
    await el.updateComplete;

    expect(el.shadowRoot.querySelector('.share-offer-error')).to.not.equal(null);
    expect(el.pending.accepted).to.not.equal(true);
  });

  it('ignores a late result once a different offer replaced the pending one', async () => {
    let release;
    respond = () => new Promise((resolve) => {
      release = () => resolve(new Response('{}', { status: 200 }));
    });
    const el = await mountWithHost({ turnId: 't1', toolUseId: 'c1', reason: '' });

    const accepting = el._accept();
    await waitFor(() => release);
    el.pending = { turnId: 't2', toolUseId: 'c2', reason: '' };
    await el.updateComplete;
    release();
    await accepting;
    await el.updateComplete;

    expect(el.pending.accepted).to.not.equal(true);
    expect(el._submitting).to.equal(false);
  });
});
