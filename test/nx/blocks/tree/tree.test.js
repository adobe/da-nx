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
    return Array.isArray(list) ? new Response(JSON.stringify(list)) : new Response('', { status: list });
  };
}

async function crawlTree(path) {
  const el = document.createElement('nx-tree');
  document.body.append(el);
  await el.updateComplete;
  const { shadowRoot } = el;
  shadowRoot.querySelector('input').value = path;
  shadowRoot.querySelector('.da-btn-primary').click();
  while (!el._canSubmit) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  await el.updateComplete;
  const alert = shadowRoot.querySelector('[role="alert"]');
  return {
    title: shadowRoot.querySelector('h2').textContent,
    alert: alert?.textContent.trim(),
    folders: [...shadowRoot.querySelectorAll('.failed-folders li')].map((li) => li.textContent.trim()),
  };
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
});
