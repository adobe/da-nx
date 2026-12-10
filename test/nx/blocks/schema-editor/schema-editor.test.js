import { expect } from '@esm-bundle/chai';
import { DA_ADMIN, HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import '../../../../nx/blocks/schema-editor/schema-editor.js';

const SCHEMA = { title: 'FAQs', type: 'object', properties: {} };
const schemaHtml = (json) => `<body><header></header><main><div><pre><code>${json}</code></pre></div></main><footer></footer></body>`;

let counter = 0;
let origFetch;
let el;

function installRoutes({ routes, pingFails }) {
  origFetch = window.fetch;
  window.fetch = async (url, opts = {}) => {
    const href = url.toString();
    if (href.startsWith(`${HLX_ADMIN}/ping/`)) {
      if (pingFails) throw new TypeError('Failed to fetch');
      return new Response('', { status: 200 });
    }
    const route = routes[`${opts.method || 'GET'} ${href}`];
    if (!route) return new Response('', { status: 404 });
    return route();
  };
}

async function waitFor(check) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error('Timed out waiting for the schema editor');
}

async function mount(routes, { pingFails } = {}) {
  counter += 1;
  const org = `org-${Date.now()}-${counter}`;
  const site = `site-${counter}`;
  installRoutes({ routes: routes(`/${org}/${site}/.da/forms/schemas`), pingFails });
  history.replaceState(null, '', `#/${org}/${site}`);
  el = document.createElement('nx-schema-editor');
  document.body.append(el);
  await waitFor(() => el._alert || el._schemas || el._createNew);
  return el;
}

const button = (label) => [...el.shadowRoot.querySelectorAll('sl-button')]
  .find((btn) => btn.textContent.trim() === label);

describe('schema editor', () => {
  afterEach(() => {
    el?.remove();
    window.fetch = origFetch;
    history.replaceState(null, '', window.location.pathname);
  });

  it('shows a load error, and no editor, when the schemas cannot be loaded', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => { throw new TypeError('Failed to fetch'); },
    }), { pingFails: true });

    expect(el._alert.message).to.equal('Could not load schemas. Reload the page to try again.');
    expect(el.shadowRoot.querySelector('.schema-select-wrapper')).to.be.null;
  });

  it('suggests recent sites while allowing a custom path', async () => {
    const savedSites = localStorage.getItem('da-sites');
    localStorage.setItem('da-sites', JSON.stringify(['org/site', 'other/site', '/invalid/path', null]));

    try {
      await mount((path) => ({
        [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }),
        [`GET ${DA_ADMIN}/list/custom/site/.da/forms/schemas`]: () => new Response('[]', { status: 200 }),
      }));
      await el.updateComplete;

      const pathInput = el.shadowRoot.querySelector('nx-path');
      await pathInput.updateComplete;
      const input = pathInput.shadowRoot.querySelector('input');
      input.focus();
      await pathInput.updateComplete;
      const suggestions = [...pathInput.shadowRoot.querySelectorAll('[role="option"]')]
        .map((option) => option.textContent.trim());

      expect(suggestions).to.deep.equal(['/org/site', '/other/site']);
      expect(pathInput.shadowRoot.querySelector('datalist')).to.be.null;
      pathInput.shadowRoot.querySelector('[role="option"]').click();
      await pathInput.updateComplete;
      expect(input.value).to.equal('/org/site');
      input.value = '/custom/site';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(input.value).to.equal('/custom/site');
      pathInput.shadowRoot.querySelector('form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect(window.location.hash).to.equal('#/custom/site');
    } finally {
      if (savedSites === null) localStorage.removeItem('da-sites');
      else localStorage.setItem('da-sites', savedSites);
    }
  });

  it('shows a working editor again when a later load succeeds', async () => {
    const routes = (path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'faqs', ext: 'html', path: `${path}/faqs.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/faqs.html`]: () => new Response(schemaHtml(JSON.stringify(SCHEMA)), { status: 200 }),
    });
    await mount(routes);
    const { _org: org, _site: site } = el;

    const workingFetch = window.fetch;
    window.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await el.handleDetail({ detail: { org, site: `${site}-down` } });
    expect(el._alert.message).to.equal('Could not load schemas. Reload the page to try again.');

    window.fetch = workingFetch;
    await el.handleDetail({ detail: { org, site } });
    await el.updateComplete;

    expect(el.codeEditor.querySelector('.cm-editor')).to.exist;
    expect(el._editor.state.doc.toString()).to.equal(JSON.stringify(SCHEMA, null, 2));
  });

  it('clears the path prompt when schemas load and when the schema changes', async () => {
    const routes = (path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'faqs', ext: 'html', path: `${path}/faqs.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/faqs.html`]: () => new Response(schemaHtml(JSON.stringify(SCHEMA)), { status: 200 }),
    });
    await mount(routes);
    await waitFor(() => el._currentSchema === 'faqs');

    el._alert = { type: 'info', message: 'Select Load schemas to load this site’s schemas.' };
    const { _org: org, _site: site } = el;
    await el.handleDetail({ detail: { org, site } });
    expect(el._alert).to.be.undefined;

    el._alert = { type: 'info', message: 'Select Load schemas to load this site’s schemas.' };
    el.handleSchemaChange({ target: { value: 'faqs' } });

    expect(el._alert).to.be.undefined;
  });

  it('selects a new schema once it is saved', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }),
      [`POST ${DA_ADMIN}/source${path}/my-schema.html`]: () => new Response('{}', { status: 201 }),
    }));
    expect(el._createNew).to.be.true;

    el.newInput.value = 'my-schema';
    button('Save schema').click();
    await waitFor(() => el._alert.message === 'Schema saved.');
    await el.updateComplete;

    expect(el._createNew).to.be.undefined;
    expect(el._currentSchema).to.equal('my-schema');
    expect(button('Delete schema')).to.exist;
  });
});
