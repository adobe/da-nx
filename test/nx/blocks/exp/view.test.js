import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/exp/views/actions.js';
import '../../../../nx/blocks/exp/views/view.js';
import {
  calls, installFetch, makeSite, restoreFetch, waitFor,
} from '../../../loc/hlx6/mock-fetch.js';

const STRINGS = { ab: { label: 'A/B test' }, conversion: { label: 'Conversion' } };

describe('Experiment view', () => {
  let el;
  let actions;

  const open = async ({ hlx6 = true, status = 'draft', respond }) => {
    installFetch(respond);
    const { org, site } = makeSite({ hlx6 });
    const url = `https://main--${site}--${org}.aem.page/page`;
    el = document.createElement('nx-exp-view');
    el.page = { url, params: '' };
    el.strings = STRINGS;
    el.details = { name: 'my-test', status, variants: [{ url, name: 'control' }, { url: `${url}-b`, name: 'page-b' }] };
    el.addEventListener('action', ({ detail }) => actions.push(detail.action));
    document.body.append(el);
    await el.updateComplete;
  };

  const getPublish = () => el.shadowRoot.querySelector('nx-exp-actions sl-button');

  const getStatus = () => el.shadowRoot.querySelector('.nx-exp-status').textContent.trim();

  const confirm = (action) => el.shadowRoot.querySelector('nx-exp-dialog')
    .dispatchEvent(new CustomEvent('action', { detail: { action } }));

  const publish = async (versionStatus) => {
    await open({
      respond: ({ method, url }) => {
        if (method === 'GET') return new Response('', { status: 404 });
        return new Response('{}', { status: url.includes('/.versions') ? versionStatus : 200 });
      },
    });
    getPublish().click();
  };

  const getError = () => el.shadowRoot.querySelector('nx-exp-actions').shadowRoot
    .querySelector('.nx-status-type-error')?.textContent.trim();

  beforeEach(() => { actions = []; });

  afterEach(() => {
    el.remove();
    restoreFetch();
  });

  it('reloads the page once the experiment is published', async () => {
    await publish(201);
    await waitFor(() => actions.length);
    expect(actions).to.deep.equal(['saved']);
    expect(getError()).to.equal(undefined);
  });

  it('shows an error and does not reload when the version is not saved', async () => {
    await publish(410);
    await waitFor(getError, 1000);
    expect(getError()).to.equal('Published, but there was an error creating the version. Reload the page.');
    expect(actions).to.deep.equal([]);
  });

  const PAGE = '<body><header></header><main><div><p>Text</p><div class="metadata"><div><div>experiment</div><div>my-test</div></div></div></div></main><footer></footer></body>';
  const isRead = ({ method }) => method === 'GET';
  const isSave = ({ method, url }) => method === 'POST' && url.endsWith('/page.html');
  const isPreview = ({ url }) => url.includes('/preview/');
  const isLive = ({ url }) => url.includes('/live/');
  const isVersion = ({ url }) => url.includes('/.versions') || url.includes('/versionsource/');
  const fail = () => new Response('', { status: 500 });
  const offline = () => { throw new TypeError('Failed to fetch'); };
  const respondWith = (isFailing, failure = fail) => (call) => {
    if (isFailing(call)) return failure();
    return new Response(isRead(call) ? PAGE : '{}', { status: 200 });
  };

  [true, false].forEach((hlx6) => {
    describe(`after a failure on a ${hlx6 ? 'Helix 6' : 'legacy DA'} site`, () => {
      [
        { step: 'read', isFailing: isRead },
        { step: 'save', isFailing: isSave },
        { step: 'preview', isFailing: isPreview },
        { step: 'publish', isFailing: isLive },
        { step: 'save without a network', isFailing: isSave, failure: offline },
        { step: 'preview without a network', isFailing: isPreview, failure: offline },
        { step: 'publish without a network', isFailing: isLive, failure: offline },
      ].forEach(({ step, isFailing, failure }) => {
        it(`keeps the draft status when Publish fails to ${step}`, async () => {
          await open({ hlx6, status: 'draft', respond: respondWith(isFailing, failure) });
          getPublish().click();
          await waitFor(getError, 1000);
          expect(getStatus()).to.equal('draft');
          expect(getPublish().hasAttribute('disabled')).to.equal(false);
          expect(actions).to.deep.equal([]);
        });

        it(`keeps the active status when Pause fails to ${step}`, async () => {
          await open({ hlx6, status: 'active', respond: respondWith(isFailing, failure) });
          confirm('pause');
          await waitFor(getError, 1000);
          expect(getStatus()).to.equal('active');
          expect(getPublish().hasAttribute('disabled')).to.equal(true);
          expect(actions).to.deep.equal([]);
        });
      });

      it('publishes when deleting after a failed Pause', async () => {
        let failing = true;
        await open({ hlx6, status: 'active', respond: respondWith((call) => failing && isLive(call)) });
        confirm('pause');
        await waitFor(getError, 1000);
        failing = false;
        calls.length = 0;
        confirm('delete');
        await waitFor(() => actions.length);
        expect(calls.filter(isLive).length).to.equal(1);
      });

      it('shows the new status when only the version is not saved', async () => {
        await open({ hlx6, status: 'draft', respond: respondWith(isVersion) });
        getPublish().click();
        await waitFor(getError, 1000);
        await el.updateComplete;
        expect(getStatus()).to.equal('active');
        expect(actions).to.deep.equal([]);
      });
    });
  });

  [
    { action: 'Publish', status: 'draft', saved: 'active', buttons: ['Delete', 'Edit', 'Publish'] },
    { action: 'Pause', status: 'active', saved: 'draft', buttons: ['Delete', 'Pause', 'Publish'] },
  ].forEach(({ action, status, saved, buttons }) => {
    it(`disables the actions and keeps the status while ${action} is running`, async () => {
      let answer;
      const read = new Promise((resolve) => { answer = resolve; });
      await open({ status, respond: (call) => (isRead(call) ? read : new Response('{}', { status: 200 })) });
      if (action === 'Publish') getPublish().click(); else confirm('pause');
      await waitFor(() => calls.length);
      expect(getStatus()).to.equal(status);
      const disabled = [...el.shadowRoot.querySelectorAll('.nx-exp-name-actions button, nx-exp-actions sl-button')]
        .filter((button) => button.hasAttribute('disabled'));
      expect(disabled.map((button) => button.textContent.trim())).to.deep.equal(buttons);
      answer(new Response(PAGE, { status: 200 }));
      await waitFor(() => actions.length);
      expect(getStatus()).to.equal(saved);
    });
  });
});
