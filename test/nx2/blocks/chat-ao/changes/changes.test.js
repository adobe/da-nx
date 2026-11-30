import { expect } from '@esm-bundle/chai';
import '../../../../../nx2/blocks/chat-ao/changes/changes.js';

const page = (body) => `<body><main><div>${body}</div></main></body>`;

const turns = [
  {
    turnId: 't1',
    prompt: 'Rewrite the intro',
    changes: [{
      id: 'c1',
      turnId: 't1',
      op: 'update',
      org: 'o',
      site: 's',
      path: '/a.html',
      before: { html: page('<p>Old intro</p>'), source: 'read', turnId: 't1' },
      after: { html: page('<p>New intro</p>') },
      modifiedLater: true,
    }],
  },
  {
    turnId: 't2',
    prompt: 'Add a page',
    changes: [{
      id: 'c2',
      turnId: 't2',
      op: 'create',
      org: 'o',
      site: 's',
      path: '/b.html',
      before: { html: '', source: 'empty' },
      after: { html: page('<p>Fresh</p>') },
    }],
  },
];

async function open(props) {
  const el = document.createElement('nx-page-changes');
  Object.assign(el, props);
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe('nx-page-changes', () => {
  afterEach(() => document.querySelectorAll('nx-page-changes').forEach((el) => el.remove()));

  it('expands the focused turn and diffs it against the known previous content', async () => {
    const el = await open({ turns, focusTurnId: 't1' });
    const [first, second] = el.shadowRoot.querySelectorAll('.page-diff');

    expect(first.classList.contains('is-expanded')).to.equal(true);
    expect(second.classList.contains('is-expanded')).to.equal(false);
    expect(first.querySelector('del.diffdel').textContent).to.equal('Old');
    expect(first.querySelector('ins.diffins').textContent).to.equal('New');
    expect(first.querySelector('.page-change-badge-warn').textContent).to.equal('Changed since');
    expect(first.querySelector('.page-diff-open').getAttribute('href')).to.equal('/edit#/o/s/a');
  });

  it('toggles a change and shows the created page as added content', async () => {
    const el = await open({ turns, focusTurnId: 't1' });
    const toggle = el.shadowRoot.querySelectorAll('.page-diff-toggle')[1];

    toggle.click();
    await el.updateComplete;
    const created = el.shadowRoot.querySelectorAll('.page-diff')[1];
    expect(toggle.getAttribute('aria-expanded')).to.equal('true');
    expect(created.querySelector('ins.diffins').textContent).to.contain('Fresh');
    expect(created.querySelector('.page-change-badge')).to.equal(null);

    toggle.click();
    await el.updateComplete;
    expect(created.querySelector('.page-diff-body')).to.equal(null);
  });

  it('explains when the previous content is not available', async () => {
    const el = await open({
      turns: [{
        turnId: 't3',
        changes: [{
          id: 'c3', turnId: 't3', op: 'delete', org: 'o', site: 's', path: '/c.html', before: { html: null, source: 'none' }, after: { html: null },
        }],
      }],
      // Pre-resolved so the test does not query da-admin versions.
      _resolved: { c3: { html: null, source: 'none' } },
    });

    const row = el.shadowRoot.querySelector('.page-diff');
    expect(row.querySelector('.page-change-badge').textContent).to.equal('Previous: N/A');
    expect(row.querySelector('.page-diff-body').textContent).to.contain('Previous content: N/A');
    expect(row.querySelector('.page-diff-open')).to.equal(null);
  });

  it('removes itself when closed', async () => {
    const el = await open({ turns });
    el.close();
    await new Promise((resolve) => { setTimeout(resolve); });
    expect(el.isConnected).to.equal(false);
  });
});
