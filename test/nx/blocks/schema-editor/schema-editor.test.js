import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { AEM_API, DA_ADMIN, HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import '../../../../nx/blocks/schema-editor/schema-editor.js';

const SCHEMA = { title: 'FAQs', type: 'object', properties: {} };
const schemaHtml = (json) => `<body><header></header><main><div><pre><code>${json}</code></pre></div></main><footer></footer></body>`;

let counter = 0;
let origFetch;
let el;

const fakeFetch = ({ routes, pingFails, hlx6Sites = [] }) => async (url, opts = {}) => {
  const href = url.toString();
  if (href.startsWith(`${HLX_ADMIN}/ping/`)) {
    if (pingFails) throw new TypeError('Failed to fetch');
    const headers = hlx6Sites.some((path) => href.endsWith(path)) ? { 'x-api-upgrade-available': 'true' } : {};
    return new Response('', { status: 200, headers });
  }
  const route = routes[`${opts.method || 'GET'} ${href}`];
  if (!route) return new Response('', { status: 404 });
  return route();
};

function installRoutes({ routes, pingFails }) {
  origFetch = window.fetch;
  window.fetch = fakeFetch({ routes, pingFails });
}

const schemaResponse = () => new Response(schemaHtml(JSON.stringify(SCHEMA)), { status: 200 });
const failOnce = (next) => {
  let failed = false;
  return () => {
    if (failed) return next();
    failed = true;
    throw new TypeError('Failed to fetch');
  };
};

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
  await waitFor(() => el._alert || el._schemas);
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

  it('names the schemas it could not read, and leaves them out of the list', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([
        { name: 'faqs', ext: 'html', path: `${path}/faqs.html` },
        { name: 'slides', ext: 'html', path: `${path}/slides.html` },
      ]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/faqs.html`]: schemaResponse,
      [`GET ${DA_ADMIN}/source${path}/slides.html`]: () => new Response('', { status: 500 }),
    }));
    const select = el.shadowRoot.querySelector('sl-select');
    await waitFor(() => select.shadowRoot?.querySelectorAll('option').length);

    const warnings = [...el.shadowRoot.querySelectorAll('.nx-alert.warning p')].map((p) => p.textContent.trim());
    const options = [...select.shadowRoot.querySelectorAll('option')].map((option) => option.value);
    expect(warnings).to.deep.equal(['Could not read the schema slides. Reload the page to try again.']);
    expect(options).to.deep.equal(['faqs', 'nx-new-schema']);
    expect(el._currentSchema).to.equal('faqs');
  });

  it('stays in create mode when it could not read any schema', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'slides', ext: 'html', path: `${path}/slides.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/slides.html`]: () => new Response('', { status: 500 }),
    }));
    expect(el._createNew).to.be.true;

    button('Cancel').click();
    await el.updateComplete;

    expect(el._createNew).to.be.true;
    expect(el._currentSchema).to.be.undefined;
    expect(button('Delete schema')).to.be.undefined;
  });

  it('does not create a schema under the name of one it could not read', async () => {
    let posted = false;
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'slides', ext: 'html', path: `${path}/slides.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/slides.html`]: () => new Response('', { status: 500 }),
      [`POST ${DA_ADMIN}/source${path}/slides.html`]: () => { posted = true; return new Response('{}', { status: 201 }); },
    }));

    el.newInput.value = 'slides';
    await el.handleSave(false);

    expect(posted).to.be.false;
    expect(el.newInput.error).to.equal('A schema with this name exists but could not be read. Reload the page to try again.');
  });

  it('ignores a load that finishes after the same site was loaded again', async () => {
    await mount((path) => ({ [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }) }));
    const org = el._org;
    const site = `${el._site}-again`;
    const path = `/${org}/${site}/.da/forms/schemas`;
    const list = () => new Response(JSON.stringify([
      { name: 'faqs', ext: 'html', path: `${path}/faqs.html` },
      { name: 'slides', ext: 'html', path: `${path}/slides.html` },
    ]), { status: 200 });
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let listCalls = 0;
    window.fetch = fakeFetch({
      routes: {
        [`GET ${DA_ADMIN}/list${path}`]: () => {
          listCalls += 1;
          return listCalls === 1 ? held.then(list) : list();
        },
        [`GET ${DA_ADMIN}/source${path}/faqs.html`]: schemaResponse,
        [`GET ${DA_ADMIN}/source${path}/slides.html`]: schemaResponse,
      },
    });

    const first = el.handleDetail({ detail: { org, site } });
    await el.handleDetail({ detail: { org, site: `${site}-other` } });
    await el.handleDetail({ detail: { org, site } });
    el._currentSchema = 'slides';
    release();
    await first;

    expect(el._currentSchema).to.equal('slides');
  });

  describe('on a Helix 6 site under the API rate limit', () => {
    let clock;
    afterEach(() => clock?.restore());

    it('tells the author the site is busy while it waits to read the schemas again', async () => {
      await mount((path) => ({ [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }) }));
      const org = el._org;
      const site = `${el._site}-busy`;
      const folder = `${AEM_API}/${org}/sites/${site}/source/.da/forms/schemas`;
      window.fetch = fakeFetch({
        hlx6Sites: [`/${org}/${site}`],
        routes: {
          [`GET ${folder}/`]: failOnce(() => new Response(JSON.stringify([{ name: 'faqs.html', 'content-type': 'text/html' }]), { status: 200 })),
          [`GET ${folder}/faqs.html`]: schemaResponse,
        },
      });
      clock = sinon.useFakeTimers();

      const loading = el.handleDetail({ detail: { org, site } });
      await clock.tickAsync(1);
      expect(el._alert.message).to.equal('The site is busy. Loading the schemas again in 60 s.');
      await clock.tickAsync(60000);
      await loading;

      expect(el._alert.message).to.equal('Select a schema to edit.');
      expect(Object.keys(el._schemas)).to.deep.equal(['faqs']);
    });

    it('keeps the site loaded last when an earlier load finishes after it', async () => {
      await mount((path) => ({ [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }) }));
      const org = el._org;
      const slowSite = `${el._site}-slow`;
      const fastSite = `${el._site}-fast`;
      const folder = `${AEM_API}/${org}/sites/${slowSite}/source/.da/forms/schemas`;
      const fastPath = `/${org}/${fastSite}/.da/forms/schemas`;
      window.fetch = fakeFetch({
        hlx6Sites: [`/${org}/${slowSite}`],
        routes: {
          [`GET ${folder}/`]: failOnce(() => new Response(JSON.stringify([{ name: 'slow.html', 'content-type': 'text/html' }]), { status: 200 })),
          [`GET ${folder}/slow.html`]: schemaResponse,
          [`GET ${DA_ADMIN}/list${fastPath}`]: () => new Response(JSON.stringify([{ name: 'fast', ext: 'html', path: `${fastPath}/fast.html` }]), { status: 200 }),
          [`GET ${DA_ADMIN}/source${fastPath}/fast.html`]: schemaResponse,
        },
      });
      clock = sinon.useFakeTimers();

      const slow = el.handleDetail({ detail: { org, site: slowSite } });
      await clock.tickAsync(1);
      await el.handleDetail({ detail: { org, site: fastSite } });
      await clock.tickAsync(60000);
      await slow;

      expect(el._site).to.equal(fastSite);
      expect(Object.keys(el._schemas)).to.deep.equal(['fast']);
      expect(el._alert.message).to.equal('Select a schema to edit.');
    });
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
