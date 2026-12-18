import { expect } from '@esm-bundle/chai';
import { setConfig } from '../../../../nx2/scripts/nx.js';
import { resetMockIms } from '../../mocks/ims.js';

// feedback-dialog.js pulls in picker.js, which reads getConfig() at import
// time, so setConfig() must resolve before feedback-dialog.js is ever
// imported — same pattern used in feedback.test.js and profile.test.js.
await setConfig({ hostnames: [] });
await import('../../../../nx2/blocks/feedback/feedback-dialog.js');

async function createDialog() {
  const el = document.createElement('nx-feedback-dialog');
  el.label = 'Submit an idea';
  el.kind = 'idea';
  document.body.append(el);
  await el.updateComplete;
  return el;
}

function selectCategory(el, value) {
  const picker = el.shadowRoot.querySelector('nx-picker');
  picker.dispatchEvent(new CustomEvent('change', { detail: { value }, bubbles: true, composed: true }));
}

describe('nx-feedback-dialog checkbox auto-select', () => {
  afterEach(() => {
    resetMockIms();
    document.querySelectorAll('nx-feedback-dialog').forEach((el) => el.remove());
  });

  it('is unchecked by default (general category)', async () => {
    const el = await createDialog();
    const checkbox = el.shadowRoot.getElementById('feedback-include-chat');
    expect(checkbox.checked).to.be.false;
  });

  it('auto-checks the checkbox when the category is switched to AI Assistant', async () => {
    const el = await createDialog();
    selectCategory(el, 'assistant');
    await el.updateComplete;

    const checkbox = el.shadowRoot.getElementById('feedback-include-chat');
    expect(checkbox.checked).to.be.true;
  });

  it('auto-checks the checkbox for the new assistant sub-categories', async () => {
    const backendEl = await createDialog();
    selectCategory(backendEl, 'assistant-backend');
    await backendEl.updateComplete;
    expect(backendEl.shadowRoot.getElementById('feedback-include-chat').checked).to.be.true;

    const qualityEl = await createDialog();
    selectCategory(qualityEl, 'assistant-response-quality');
    await qualityEl.updateComplete;
    expect(qualityEl.shadowRoot.getElementById('feedback-include-chat').checked).to.be.true;
  });

  it('does not uncheck the checkbox when switching away from AI Assistant', async () => {
    const el = await createDialog();
    selectCategory(el, 'assistant');
    await el.updateComplete;

    selectCategory(el, 'ui');
    await el.updateComplete;

    const checkbox = el.shadowRoot.getElementById('feedback-include-chat');
    expect(checkbox.checked).to.be.true;
  });

  it('does not re-check the checkbox if the user manually unchecked it while on AI Assistant', async () => {
    const el = await createDialog();
    selectCategory(el, 'assistant');
    await el.updateComplete;

    const checkbox = el.shadowRoot.getElementById('feedback-include-chat');
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    await el.updateComplete;

    expect(checkbox.checked).to.be.false;
  });
});

describe('nx-feedback-dialog harness label', () => {
  const origFetch = window.fetch;
  const origHash = window.location.hash;
  let posted;

  beforeEach(() => {
    posted = undefined;
    window.fetch = async (url, opts = {}) => {
      const u = url.toString();
      if (opts.method === 'POST') {
        posted = JSON.parse(opts.body);
        return new Response('{}', { status: 200 });
      }
      if (u.includes('/fb-harness-org/')) {
        return new Response(JSON.stringify({ flags: { data: [{ key: 'ew.coworker', value: 'true' }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ flags: { data: [] } }), { status: 200 });
    };
  });

  afterEach(() => {
    window.fetch = origFetch;
    window.location.hash = origHash;
    document.querySelectorAll('nx-feedback-dialog').forEach((el) => el.remove());
  });

  it('tags the submission with the resolved chat harness', async () => {
    window.location.hash = '#/fb-harness-org/fb-harness-site';
    const el = await createDialog();
    el.shadowRoot.getElementById('feedback-message').value = 'It broke';
    await el._handleSubmit();

    expect(posted.context.org).to.equal('fb-harness-org');
    expect(posted.context.harness).to.equal('coworker');
  });

  it('labels an org/site without chat flags as legacy', async () => {
    window.location.hash = '#/fb-legacy-org/fb-legacy-site';
    const el = await createDialog();
    el.shadowRoot.getElementById('feedback-message').value = 'It broke';
    await el._handleSubmit();

    expect(posted.context.harness).to.equal('legacy');
  });
});
