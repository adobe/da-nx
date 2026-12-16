import { expect } from '@esm-bundle/chai';
import { setViewport } from '@web/test-runner-commands';

import '../../../../../nx2/blocks/shared/dialog/dialog.js';

await new Promise((resolve) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/nx2/styles/styles.css';
  link.onload = resolve;
  document.head.append(link);
});

async function openDialog(content = '<p>Short content.</p>') {
  const dialog = document.createElement('nx-dialog');
  dialog.innerHTML = content;
  document.body.append(dialog);
  await dialog.updateComplete;
  const panel = dialog.shadowRoot.querySelector('.panel');
  const body = dialog.shadowRoot.querySelector('.body');
  const actions = dialog.shadowRoot.querySelector('.actions');
  return {
    dialog, panel, body, actions,
  };
}

describe('nx-dialog sizing', () => {
  beforeEach(async () => {
    await setViewport({ width: 1280, height: 900 });
  });

  afterEach(async () => {
    document.querySelectorAll('nx-dialog').forEach((el) => el.remove());
    await setViewport({ width: 800, height: 600 });
  });

  it('keeps the default dialog sized to its content', async () => {
    const { dialog, panel, body } = await openDialog();

    expect(dialog.hasAttribute('size')).to.be.false;
    expect('size' in dialog).to.be.false;
    expect(panel.getBoundingClientRect().width).to.equal(400);
    expect(getComputedStyle(panel).position).to.equal('static');
    expect(getComputedStyle(body).display).to.equal('flex');
    expect(getComputedStyle(body).flexDirection).to.equal('column');
  });

  it('lets consumers override panel width', async () => {
    const { dialog, panel } = await openDialog();
    dialog.style.setProperty('--nx-dialog-min-width', '700px');
    dialog.style.setProperty('--nx-dialog-max-width', '700px');

    expect(panel.getBoundingClientRect().width).to.equal(700);
  });

  it('clamps consumer sizing to the viewport', async () => {
    await setViewport({ width: 600, height: 600 });
    const { dialog, panel } = await openDialog();
    dialog.style.setProperty('--nx-dialog-min-width', '700px');
    dialog.style.setProperty('--nx-dialog-max-width', '700px');

    expect(panel.getBoundingClientRect().width).to.equal(600 - 64);
  });

  it('hides the actions row when no actions are assigned', async () => {
    const { actions } = await openDialog();

    expect(actions.hidden).to.be.true;
    expect(getComputedStyle(actions).display).to.equal('none');
  });

  it('shows the actions row when actions are assigned', async () => {
    const { actions } = await openDialog(`
      <p>Short content.</p>
      <button slot="actions">Confirm</button>
    `);

    expect(actions.hidden).to.be.false;
    expect(getComputedStyle(actions).display).to.equal('flex');
  });

  it('blocks the heading tooltip while preserving the heading and control tooltips', async () => {
    const { dialog } = await openDialog('<button title="Close">Close</button>');
    dialog.setAttribute('title', 'Preflight');
    await dialog.updateComplete;

    const nativeDialog = dialog.shadowRoot.querySelector('dialog');
    const heading = dialog.shadowRoot.querySelector('h2');
    expect(nativeDialog.getAttribute('title')).to.equal('');
    expect(dialog.getAttribute('title')).to.equal('Preflight');
    expect(heading.textContent).to.equal('Preflight');
    expect(nativeDialog.getAttribute('aria-labelledby')).to.equal(heading.id);
    expect(nativeDialog.hasAttribute('aria-label')).to.be.false;
    expect(dialog.querySelector('button').getAttribute('title')).to.equal('Close');
  });

  it('preserves the accessible-name fallback for an empty heading', async () => {
    const { dialog } = await openDialog();
    dialog.setAttribute('title', ' ');
    await dialog.updateComplete;

    const nativeDialog = dialog.shadowRoot.querySelector('dialog');
    expect(nativeDialog.getAttribute('aria-label')).to.equal('Dialog');
    expect(nativeDialog.hasAttribute('aria-labelledby')).to.be.false;
    expect(dialog.shadowRoot.querySelector('h2')).to.be.null;
  });
});

describe('nx-dialog close button', () => {
  afterEach(() => {
    document.querySelectorAll('nx-dialog').forEach((el) => el.remove());
  });

  it('renders no close button unless closable', async () => {
    const dialog = document.createElement('nx-dialog');
    document.body.append(dialog);
    await dialog.updateComplete;

    expect(dialog.shadowRoot.querySelector('.close')).to.be.null;
  });

  it('closes and fires close from the close button when closable', async () => {
    const dialog = document.createElement('nx-dialog');
    dialog.closable = true;
    dialog.title = 'Title';
    document.body.append(dialog);
    await dialog.updateComplete;
    let closed = 0;
    dialog.addEventListener('close', () => { closed += 1; });

    const close = dialog.shadowRoot.querySelector('.close');
    expect(close.getAttribute('aria-label')).to.equal('Close');
    close.click();

    expect(closed).to.equal(1);
    expect(dialog.shadowRoot.querySelector('dialog').open).to.be.false;
  });
});
