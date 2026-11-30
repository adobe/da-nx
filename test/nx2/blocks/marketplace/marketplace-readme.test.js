import { expect } from '@esm-bundle/chai';
import {
  getReadmeSource,
  resolveReadmeUrls,
  fetchReadme,
  renderReadme,
  preloadReadmeRenderer,
  fetchLastCommitDate,
  formatDate,
  toUrl,
} from '../../../../nx2/blocks/marketplace/marketplace-readme.js';

const TRELLO = {
  rawHref: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/README.md',
  rawBase: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/',
  htmlBase: 'https://github.com/markszulc/ew-ext-trello/blob/HEAD/',
  owner: 'markszulc',
  commitsHref: 'https://api.github.com/repos/markszulc/ew-ext-trello/commits?per_page=1',
};

describe('getReadmeSource', () => {
  it('maps a repo root to the default-branch README', () => {
    expect(getReadmeSource('https://github.com/markszulc/ew-ext-trello')).to.deep.equal(TRELLO);
  });

  it('ignores a trailing slash, query and hash', () => {
    expect(getReadmeSource('https://github.com/markszulc/ew-ext-trello/')).to.deep.equal(TRELLO);
    expect(getReadmeSource('https://github.com/markszulc/ew-ext-trello?tab=readme#usage')).to.deep.equal(TRELLO);
  });

  it('maps a tree folder to its README', () => {
    expect(getReadmeSource('https://github.com/adobe-rnd/aem-apps/tree/main/tools/apps/msm')).to.deep.equal({
      rawHref: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/tools/apps/msm/README.md',
      rawBase: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/tools/apps/msm/',
      htmlBase: 'https://github.com/adobe-rnd/aem-apps/blob/main/tools/apps/msm/',
      owner: 'adobe-rnd',
      commitsHref: 'https://api.github.com/repos/adobe-rnd/aem-apps/commits?per_page=1&sha=main&path=tools%2Fapps%2Fmsm',
    });
  });

  it('maps a blob markdown file to itself', () => {
    expect(getReadmeSource('https://github.com/adobe-rnd/ew-extensions/blob/main/tools/block-editor/README.md')).to.deep.equal({
      rawHref: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/README.md',
      rawBase: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/',
      htmlBase: 'https://github.com/adobe-rnd/ew-extensions/blob/main/tools/block-editor/',
      owner: 'adobe-rnd',
      commitsHref: 'https://api.github.com/repos/adobe-rnd/ew-extensions/commits?per_page=1&sha=main&path=tools%2Fblock-editor%2FREADME.md',
    });
  });

  it('returns undefined for anything that is not a GitHub README source', () => {
    [
      'https://www.aem.live/docs/ew/administering/request-publish',
      'https://github.com/adobe',
      'https://github.com/o/r/issues',
      'https://github.com/o/r/tree',
      'https://github.com/o/r/blob/main/docs/guide.txt',
      'http://github.com/o/r',
      'not a url',
      undefined,
      '',
    ].forEach((value) => expect(getReadmeSource(value), String(value)).to.equal(undefined));
  });
});

const el = (tagName, properties, children = []) => ({
  type: 'element', tagName, properties, children,
});

describe('resolveReadmeUrls', () => {
  const { rawBase, htmlBase } = TRELLO;

  it('resolves relative images and links against the repo', () => {
    const hast = {
      type: 'root',
      children: [
        el('p', {}, [el('img', { src: 'docs/shot.png' }), el('a', { href: 'CONTRIBUTING.md' })]),
        el('a', { href: 'https://example.com/' }),
      ],
    };
    resolveReadmeUrls({ hast, rawBase, htmlBase });
    const [p, external] = hast.children;
    expect(p.children[0].properties.src).to.equal(`${rawBase}docs/shot.png`);
    expect(p.children[1].properties.href).to.equal(`${htmlBase}CONTRIBUTING.md`);
    expect(external.properties.href).to.equal('https://example.com/');
  });

  it('drops images that are not https', () => {
    const hast = {
      type: 'root',
      children: [el('p', {}, [
        el('img', { src: 'data:image/png;base64,AAAA' }),
        el('img', { src: 'http://x.test/a.png' }),
        el('img', { src: 'https://x.test/b.png' }),
      ])],
    };
    resolveReadmeUrls({ hast, rawBase, htmlBase });
    expect(hast.children[0].children.map(({ properties }) => properties.src)).to.deep.equal(['https://x.test/b.png']);
  });
});

describe('fetchReadme', () => {
  let origFetch;
  beforeEach(() => { origFetch = window.fetch; });
  afterEach(() => { window.fetch = origFetch; });

  it('returns the text on success', async () => {
    window.fetch = async () => new Response('# Hi', { status: 200 });
    expect(await fetchReadme({ rawHref: TRELLO.rawHref })).to.deep.equal({ text: '# Hi' });
  });

  it('returns an error with status on a bad response', async () => {
    window.fetch = async () => new Response('nope', { status: 404 });
    expect(await fetchReadme({ rawHref: TRELLO.rawHref })).to.deep.equal({ error: 'Could not load README.', status: 404 });
  });

  it('returns an error when the request throws', async () => {
    window.fetch = async () => { throw new Error('offline'); };
    expect(await fetchReadme({ rawHref: TRELLO.rawHref })).to.deep.equal({ error: 'Could not load README.' });
  });
});

describe('renderReadme', () => {
  it('renders markdown as safe DOM', async () => {
    const text = '## Hi\n\n[x](javascript:alert(1)) [rel](docs/a.md)\n\n<b>raw</b>\n\n| a | b |\n|---|---|\n| 1 | 2 |';
    const fragment = await renderReadme({ text, ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    expect(div.querySelector('h2').textContent).to.equal('Hi');
    const [bad, rel] = div.querySelectorAll('a');
    expect(bad.getAttribute('href')).to.equal('#');
    expect(bad.getAttribute('target')).to.equal('_blank');
    expect(rel.getAttribute('href')).to.equal(`${TRELLO.htmlBase}docs/a.md`);
    expect(div.querySelector('b')).to.equal(null);
    expect(div.querySelector('table')).to.not.equal(null);
  });
});

describe('renderReadme title', () => {
  it('drops a leading h1 because the page header already shows the title', async () => {
    const fragment = await renderReadme({ text: '# Trello Plugin\n\nIntro\n\n# Later', ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    expect(div.firstElementChild.tagName).to.equal('P');
    expect([...div.querySelectorAll('h1')].map((h) => h.textContent)).to.deep.equal(['Later']);
  });

  it('keeps the first heading when it is not an h1', async () => {
    const fragment = await renderReadme({ text: '## Setup\n\nIntro', ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    expect(div.firstElementChild.tagName).to.equal('H2');
  });
});

describe('preloadReadmeRenderer', () => {
  it('loads the markdown renderer up front and shares the request', async () => {
    const first = preloadReadmeRenderer();
    expect(preloadReadmeRenderer()).to.equal(first);
    expect(typeof (await first).hastToDom).to.equal('function');
  });
});

describe('fetchLastCommitDate', () => {
  let origFetch;
  beforeEach(() => { origFetch = window.fetch; });
  afterEach(() => { window.fetch = origFetch; });
  const { commitsHref } = TRELLO;

  it('returns the committer date of the latest commit', async () => {
    const body = [{ commit: { committer: { date: '2026-10-28T10:00:00Z' } } }];
    window.fetch = async () => new Response(JSON.stringify(body), { status: 200 });
    expect(await fetchLastCommitDate({ commitsHref })).to.deep.equal({ date: '2026-10-28T10:00:00Z' });
  });

  it('returns an error when rate limited or empty', async () => {
    window.fetch = async () => new Response('{}', { status: 403 });
    expect(await fetchLastCommitDate({ commitsHref })).to.deep.equal({ error: 'Could not load last commit.', status: 403 });
    window.fetch = async () => new Response('[]', { status: 200 });
    expect(await fetchLastCommitDate({ commitsHref })).to.deep.equal({ error: 'Could not load last commit.' });
    window.fetch = async () => { throw new Error('offline'); };
    expect(await fetchLastCommitDate({ commitsHref })).to.deep.equal({ error: 'Could not load last commit.' });
  });
});

describe('formatDate', () => {
  it('formats dates like Oct 28, 2026 without shifting the day', () => {
    expect(formatDate('2026-10-28T12:00:00Z')).to.equal('Oct 28, 2026');
    expect(formatDate('2026-10-01')).to.equal('Oct 1, 2026');
  });

  it('keeps the authored day for non-ISO sheet dates in every timezone', () => {
    expect(formatDate('Oct 28, 2026')).to.equal('Oct 28, 2026');
    expect(formatDate('10/28/2026')).to.equal('Oct 28, 2026');
  });

  it('returns undefined for empty or invalid values', () => {
    [undefined, '', 'soon'].forEach((value) => expect(formatDate(value), String(value)).to.equal(undefined));
  });
});

describe('toUrl', () => {
  it('returns a URL, resolving against a base', () => {
    expect(toUrl('https://github.com/o/r').href).to.equal('https://github.com/o/r');
    expect(toUrl('docs/a.md', 'https://github.com/o/r/blob/HEAD/').href)
      .to.equal('https://github.com/o/r/blob/HEAD/docs/a.md');
  });

  it('returns undefined when the value cannot be parsed', () => {
    [undefined, '', 'not a url'].forEach((value) => expect(toUrl(value), String(value)).to.equal(undefined));
  });
});
