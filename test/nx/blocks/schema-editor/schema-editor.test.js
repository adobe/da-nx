import { expect } from '@esm-bundle/chai';
import { DA_ADMIN, HLX_ADMIN } from '../../../../nx2/utils/utils.js';
import '../../../../nx/blocks/schema-editor/schema-editor.js';

const SCHEMA = { title: 'FAQs', type: 'object', properties: {} };
const DOCUMENT_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'FAQs',
  type: 'object',
  properties: {
    metadata: {
      title: 'Metadata',
      $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0',
    },
    data: { title: 'FAQs', type: 'object', properties: {} },
  },
  required: ['metadata', 'data'],
  additionalProperties: false,
};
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
  await waitFor(() => el._alert);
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
    expect(el._activeTab).to.equal('form');
    expect(el.shadowRoot.querySelector('[role="tab"][aria-selected="true"]').textContent.trim()).to.equal('Visual editor');
    const legacyValidation = await el.runValidation(SCHEMA);
    expect(legacyValidation.valid).to.be.true;
    expect(legacyValidation.schemaIssues.map(({ reason }) => reason)).to.include('missing-document-schema');

    el.setSchemaValue(['title'], 'Frequently Asked Questions');
    await el.updateComplete;
    expect(el._editor.state.doc.toString()).to.equal(JSON.stringify({
      ...SCHEMA,
      title: 'Frequently Asked Questions',
    }, null, 2));

    await el.handleTabChange('json');
    await el.updateComplete;
    expect(el._activeTab).to.equal('json');
  });

  it('renders nested array item schemas in the visual editor', async () => {
    const schema = {
      ...SCHEMA,
      properties: {
        sections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              values: { type: 'array', items: { type: 'integer' } },
            },
          },
        },
      },
    };
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'faqs', ext: 'html', path: `${path}/faqs.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/faqs.html`]: () => new Response(schemaHtml(JSON.stringify(schema)), { status: 200 }),
    }));
    await el.updateComplete;

    expect(el._activeTab).to.equal('form');
    expect(el.shadowRoot.querySelectorAll('.structure-node').length).to.equal(5);
    el.shadowRoot.querySelector('.tree-toggle').click();
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.tree-toggle').getAttribute('aria-expanded')).to.equal('false');
    expect(el.shadowRoot.querySelector('.structure-node > .tree-children').hidden).to.be.true;
    el.shadowRoot.querySelector('.tree-toggle').click();
    await el.updateComplete;

    const titleField = [...el.shadowRoot.querySelectorAll('.structure-select')]
      .find((item) => item.textContent.trim() === 'title');
    titleField.click();
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.inspector-heading h3').textContent).to.equal('title');

    [...el.shadowRoot.querySelectorAll('.structure-panel .add-field')].at(-1).click();
    await el.updateComplete;
    expect(el._formSchema.properties.field).to.deep.equal({ type: 'string' });
    expect(el._selectedPath).to.deep.equal(['properties', 'field']);
    expect(el.shadowRoot.querySelector('.remove-field')).to.be.null;
    expect(el.shadowRoot.querySelector('.delete-field-action')).to.exist;
    el.shadowRoot.querySelector('.delete-field-action').click();
    await el.updateComplete;
    expect(el._formSchema.properties.field).to.be.undefined;
  });

  it('edits the data fields of a current document schema without exposing metadata', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response(JSON.stringify([{ name: 'faqs', ext: 'html', path: `${path}/faqs.html` }]), { status: 200 }),
      [`GET ${DA_ADMIN}/source${path}/faqs.html`]: () => new Response(schemaHtml(JSON.stringify(DOCUMENT_SCHEMA)), { status: 200 }),
    }));
    await el.updateComplete;

    const validation = await el.runValidation(DOCUMENT_SCHEMA);
    expect(validation.valid).to.be.true;
    expect(validation.schemaIssues).to.be.empty;
    expect([...el.shadowRoot.querySelectorAll('.structure-name')].map((node) => node.textContent.trim()))
      .not.to.include('metadata');

    el.shadowRoot.querySelector('.structure-panel .add-field').click();
    await el.updateComplete;
    expect(el._formSchema.properties.data.properties.field).to.deep.equal({ type: 'string' });
    expect(el._formSchema.properties.metadata).to.deep.equal(DOCUMENT_SCHEMA.properties.metadata);
    expect(el._formSchema.required).to.deep.equal(['metadata', 'data']);
  });

  it('starts new schemas with the current document schema envelope', async () => {
    await mount((path) => ({
      [`GET ${DA_ADMIN}/list${path}`]: () => new Response('[]', { status: 200 }),
    }));

    expect(el._formSchema.properties.metadata.$ref)
      .to.equal(DOCUMENT_SCHEMA.properties.metadata.$ref);
    expect(el._formSchema.properties.data.type).to.equal('object');
    expect(el._formSchema.required).to.deep.equal(['metadata', 'data']);
    expect((await el.runValidation(el._formSchema)).valid).to.be.true;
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
