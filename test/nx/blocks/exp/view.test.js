import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/exp/views/actions.js';
import '../../../../nx/blocks/exp/views/view.js';
import {
  installFetch, makeSite, restoreFetch, waitFor,
} from '../../../loc/hlx6/mock-fetch.js';

const STRINGS = { ab: { label: 'A/B test' }, conversion: { label: 'Conversion' } };

describe('Experiment view', () => {
  let el;
  let actions;

  const publish = async (versionStatus) => {
    installFetch(({ method, url }) => {
      if (method === 'GET') return new Response('', { status: 404 });
      return new Response('{}', { status: url.includes('/.versions') ? versionStatus : 200 });
    });
    const { org, site } = makeSite({ hlx6: true });
    const url = `https://main--${site}--${org}.aem.page/page`;
    el = document.createElement('nx-exp-view');
    el.page = { url, params: '' };
    el.strings = STRINGS;
    el.details = { name: 'my-test', status: 'draft', variants: [{ url, name: 'control' }, { url: `${url}-b`, name: 'page-b' }] };
    el.addEventListener('action', ({ detail }) => actions.push(detail.action));
    document.body.append(el);
    await el.updateComplete;
    el.shadowRoot.querySelector('nx-exp-actions sl-button').click();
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
});
