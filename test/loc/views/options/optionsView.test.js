import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/loc/views/actions/actions.js';
import '../../../../nx/blocks/loc/views/options/options.js';

const imsPath = '../../../../nx2/utils/ims.js';
const { resetMockIms } = await import(imsPath);

const translateConfig = {
  config: {
    data: [
      { key: 'translation.service.name', value: 'Google' },
      { key: 'translation.service.all.env', value: 'prod, stage' },
      { key: 'translation.service.prod.origin', value: 'https://translate.example.com/prod' },
      { key: 'translation.service.stage.origin', value: 'https://translate.example.com/stage' },
      { key: 'rollout.conflict.behavior', value: 'overwrite, merge' },
      { key: 'translation.service.supports.duedate', value: 'true' },
      { key: 'translation.service.custom.option.Template', value: 'Standard | Rush' },
      { key: 'translation.service.custom.boolean.Review', value: 'false' },
      { key: 'translation.service.custom.textarea.Notes', value: '' },
      { key: 'translation.service.custom.input.PO', value: '' },
    ],
  },
  languages: {
    data: [
      { name: 'English', code: 'en', location: '/en', actions: 'Rollout, Skip', locales: '/gb/en' },
      { name: 'German', code: 'de', location: '/de', actions: 'Translate, Rollout, Skip', locales: '/at/de, /ch/de' },
    ],
  },
};

const baseProject = {
  org: 'org',
  site: 'site',
  view: 'options',
  urls: [{ suppliedPath: '/en/page', basePath: '/page' }],
};

async function waitFor(check, timeout = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting for the options view');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}

async function renderOptions(project) {
  const el = document.createElement('nx-loc-options');
  el.project = project;
  document.body.append(el);
  await waitFor(() => el.shadowRoot?.querySelector('sl-select[name="lang-de-action"]'));
  await el.updateComplete;
  return el;
}

const selectValue = (el, name) => el.shadowRoot
  .querySelector(`sl-select[name="${name}"]`)
  .getAttribute('value');
const activeLocales = (el, code) => {
  const group = el.shadowRoot.querySelector(`sl-select[name="lang-${code}-action"]`).closest('.lang-group');
  return [...group.querySelectorAll('.locale-list li.active span')].map((span) => span.textContent);
};

describe('nx-loc-options', () => {
  let originalFetch;
  let el;

  beforeEach(() => {
    resetMockIms();
    originalFetch = window.fetch;
    window.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/.da/translate.json')) return new Response(JSON.stringify(translateConfig));
      return new Response('{}', { status: 404 });
    };
  });

  afterEach(() => {
    el?.remove();
    window.fetch = originalFetch;
  });

  it('starts a new project with the first action of each language', async () => {
    el = await renderOptions({ ...baseProject });
    expect(selectValue(el, 'lang-en-action')).to.equal('rollout');
    expect(selectValue(el, 'lang-de-action')).to.equal('translate');
    expect(selectValue(el, 'rollout.conflict.behavior')).to.equal('overwrite');
  });

  it('shows the choices saved on an earlier visit', async () => {
    el = await renderOptions({
      ...baseProject,
      options: { 'rollout.conflict.behavior': 'merge', 'translation.service.all.env': 'stage' },
      langs: [{ name: 'German', code: 'de', location: '/de', action: 'rollout', locales: [{ code: '/ch/de', active: true }] }],
    });

    expect(selectValue(el, 'lang-en-action')).to.equal('skip');
    expect(selectValue(el, 'lang-de-action')).to.equal('rollout');
    expect(activeLocales(el, 'de')).to.deep.equal(['ch/de']);
    expect(selectValue(el, 'rollout.conflict.behavior')).to.equal('merge');
    expect(selectValue(el, 'translation.service.all.env')).to.equal('stage');
  });

  it('keeps the saved choices when the project moves on', async () => {
    el = await renderOptions({
      ...baseProject,
      options: { 'rollout.conflict.behavior': 'merge' },
      langs: [{ name: 'German', code: 'de', location: '/de', action: 'translate', locales: [{ code: '/at/de', active: true }] }],
    });

    const { updates } = el.updateOptions();
    expect(updates.langs.map((lang) => [lang.code, lang.action])).to.deep.equal([['de', 'translate']]);
    expect(updates.langs[0].locales.map((locale) => locale.code)).to.deep.equal(['/at/de']);
    expect(updates.options['rollout.conflict.behavior']).to.equal('merge');
  });

  it('shows the saved due date and custom fields', async () => {
    el = await renderOptions({
      ...baseProject,
      options: {
        'project.due': new Date(2099, 0, 15, 9, 30).toISOString(),
        'translation.service.custom.option.Template': 'Rush',
        'translation.service.custom.boolean.Review': 'true',
        'translation.service.custom.textarea.Notes': 'Use the glossary.',
        'translation.service.custom.input.PO': 'PO-7',
      },
      langs: [{ name: 'German', code: 'de', location: '/de', action: 'translate' }],
    });

    const field = (selector) => el.shadowRoot.querySelector(selector);
    expect(field('sl-input[name="project.due"]').getAttribute('value')).to.equal('2099-01-15T09:30');
    expect(selectValue(el, 'translation.service.custom.option.Template')).to.equal('Rush');
    expect(field('sl-checkbox[name="translation.service.custom.boolean.Review"]').hasAttribute('checked')).to.equal(true);
    expect(field('sl-textarea[name="translation.service.custom.textarea.Notes"]').getAttribute('value')).to.equal('Use the glossary.');
    expect(field('sl-input[name="translation.service.custom.input.PO"]').getAttribute('value')).to.equal('PO-7');
  });

  it('drops the saved due date when the field is cleared', async () => {
    el = await renderOptions({
      ...baseProject,
      options: { 'project.due': '2099-01-15T09:30:00.000Z' },
      langs: [{ name: 'German', code: 'de', location: '/de', action: 'translate' }],
    });

    const field = el.shadowRoot.querySelector('sl-input[name="project.due"]');
    Object.assign(field, { name: 'project.due', value: '' });
    field.dispatchEvent(new Event('change'));

    expect(el._options).to.not.have.property('project.due');
  });

  it('keeps a half-typed year in the due date field', async () => {
    el = await renderOptions({
      ...baseProject,
      options: { 'project.due': '2099-01-15T09:30:00.000Z' },
      langs: [{ name: 'German', code: 'de', location: '/de', action: 'translate' }],
    });

    const field = el.shadowRoot.querySelector('sl-input[name="project.due"]');
    Object.assign(field, { name: 'project.due', value: '0002-01-15T09:30' });
    field.dispatchEvent(new Event('change'));
    await el.updateComplete;

    expect(field.getAttribute('value')).to.equal('0002-01-15T09:30');
  });
});
