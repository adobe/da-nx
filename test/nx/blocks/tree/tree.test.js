import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/tree/tree.js';
import { AEM_API, DA_ADMIN } from '../../../../nx2/utils/utils.js';
import { installFetch, restoreFetch } from '../../../nx2/mocks/fetch.js';

const folder = (name) => ({ name: `${name}/`, 'content-type': 'application/folder' });
const page = { name: 'page.html', 'content-type': 'text/html' };

function serve(lists, { pingHlx6 = true } = {}) {
  installFetch({ pingHlx6 });
  const recorded = window.fetch;
  window.fetch = async (url, opts) => {
    const list = lists[url.toString()];
    if (!list) return recorded(url, opts);
    if (list === 'hang') return new Promise(() => {});
    if (Array.isArray(list)) return new Response(JSON.stringify(list));
    return new Response('', { status: list, headers: { 'retry-after': '0.01' } });
  };
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function addTree() {
  const el = document.createElement('nx-tree');
  document.body.append(el);
  await el.updateComplete;
  return el;
}

function submit({ shadowRoot }, path) {
  shadowRoot.querySelector('input').value = path;
  shadowRoot.querySelector('.da-btn-primary').click();
}

async function readTree(el) {
  await el.updateComplete;
  const { shadowRoot } = el;
  const alert = shadowRoot.querySelector('[role="alert"]');
  return {
    title: shadowRoot.querySelector('h2').textContent,
    alert: alert?.textContent.trim(),
    folders: [...shadowRoot.querySelectorAll('.failed-folders li')].map((li) => li.textContent.trim()),
  };
}

async function crawlTree(path) {
  const el = await addTree();
  submit(el, path);
  while (!el._canSubmit) {
    // eslint-disable-next-line no-await-in-loop
    await wait(10);
  }
  return { el, ...await readTree(el) };
}

describe('Traverse', () => {
  afterEach(() => {
    restoreFetch();
    document.querySelector('nx-tree').remove();
  });

  it('lists the files without an alert when every folder was read', async () => {
    const source = `${AEM_API}/org/sites/tree-ok/source`;
    serve({ [`${source}/`]: [folder('a'), page], [`${source}/a/`]: [page] });

    const { title, alert, folders } = await crawlTree('/org/tree-ok');

    expect(title).to.equal('Files - 2');
    expect(alert).to.equal(undefined);
    expect(folders).to.deep.equal([]);
  });

  it('names the folders it could not read when the site is busy', async () => {
    const source = `${AEM_API}/org/sites/tree-busy/source`;
    serve({ [`${source}/`]: [folder('a'), folder('b'), page], [`${source}/a/`]: 429, [`${source}/b/`]: 429 });

    const { title, alert, folders } = await crawlTree('/org/tree-busy');

    expect(title).to.equal('Files - 1');
    expect(alert).to.equal("The list is incomplete: 2 folders couldn't be read. The site is busy, try again in a minute.");
    expect(folders).to.have.members(['/org/tree-busy/a (429)', '/org/tree-busy/b (429)']);
  });

  it('names a folder it could not read on a legacy site', async () => {
    const list = `${DA_ADMIN}/list/org/tree-legacy`;
    serve({
      [`${list}/`]: [{ name: 'a', path: '/org/tree-legacy/a' }, { name: 'page', ext: 'html', path: '/org/tree-legacy/page.html' }],
      [`${list}/a`]: 403,
    }, { pingHlx6: false });

    const { title, alert, folders } = await crawlTree('/org/tree-legacy');

    expect(title).to.equal('Files - 1');
    expect(alert).to.equal("The list is incomplete: 1 folder couldn't be read.");
    expect(folders).to.deep.equal(['/org/tree-legacy/a (403)']);
  });

  it('keeps the alert when an empty path is submitted', async () => {
    serve({ [`${AEM_API}/org/sites/tree-empty/source/`]: 403 });
    const { el } = await crawlTree('/org/tree-empty');

    submit(el, '');
    const { alert } = await readTree(el);

    expect(alert).to.equal("The list is incomplete: 1 folder couldn't be read.");
  });

  it('shows no alert for a crawl that was cancelled', async () => {
    const source = `${AEM_API}/org/sites/tree-cancel/source`;
    const big = Array.from({ length: 30 }, (_, i) => `f${i}`);
    serve({
      [`${source}/big/`]: big.map(folder),
      ...Object.fromEntries(big.map((name) => [`${source}/big/${name}/`, 'hang'])),
      [`${source}/big/f29/`]: 429,
      [`${source}/small/`]: [page],
    });
    const el = await addTree();
    submit(el, '/org/tree-cancel/big');
    await wait(100);
    el.shadowRoot.querySelector('form .da-btn-secondary').click();
    await el.updateComplete;

    submit(el, '/org/tree-cancel/small');
    await wait(600);
    const { title, alert } = await readTree(el);

    expect(title).to.equal('Files - 1');
    expect(alert).to.equal(undefined);
  });
});
