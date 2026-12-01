import { expect } from '@esm-bundle/chai';
import {
  getReadmeSource,
  sanitizeReadme,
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
      owner: 'adobe-rnd',
      commitsHref: 'https://api.github.com/repos/adobe-rnd/aem-apps/commits?per_page=1&sha=main&path=tools%2Fapps%2Fmsm',
    });
  });

  it('maps a blob markdown file to itself', () => {
    expect(getReadmeSource('https://github.com/adobe-rnd/ew-extensions/blob/main/tools/block-editor/README.md')).to.deep.equal({
      rawHref: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/README.md',
      rawBase: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/',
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

describe('sanitizeReadme', () => {
  const { rawBase } = TRELLO;
  const root = (children) => ({ type: 'root', children });
  const text = (value) => ({ type: 'text', value });

  it('unwraps links and keeps their text', () => {
    const hast = root([el('p', {}, [
      el('a', { href: 'https://example.com/' }, [text('docs')]),
      text(' and '),
      // eslint-disable-next-line no-script-url -- the payload under test
      el('a', { href: 'javascript:alert(1)' }, [el('strong', {}, [text('bold')])]),
    ])]);
    sanitizeReadme({ hast, rawBase });
    const [p] = hast.children;
    expect(p.children.map(({ type, tagName }) => tagName ?? type)).to.deep.equal(['text', 'text', 'strong']);
    expect(p.children.map((n) => n.value ?? n.children[0].value).join('')).to.equal('docs and bold');
  });

  it('keeps images from GitHub hosts only, resolving relative ones against the repo', () => {
    const srcs = [
      'docs/shot.png',
      'https://raw.githubusercontent.com/o/r/main/a.png',
      'https://user-images.githubusercontent.com/1/b.png',
      'https://github.com/user-attachments/assets/c',
      'https://img.shields.io/badge/x',
      'https://evil.example/github.com/x.png',
      'https://github.com.evil.example/x.png',
      'http://raw.githubusercontent.com/o/r/main/a.png',
      'data:image/png;base64,AAAA',
      // eslint-disable-next-line no-script-url -- the payload under test
      'javascript:alert(1)',
    ];
    const hast = root([el('p', {}, srcs.map((src) => el('img', { src, alt: '' })))]);
    sanitizeReadme({ hast, rawBase });
    expect(hast.children[0].children.map(({ properties }) => properties.src)).to.deep.equal([
      `${rawBase}docs/shot.png`,
      'https://raw.githubusercontent.com/o/r/main/a.png',
      'https://user-images.githubusercontent.com/1/b.png',
      'https://github.com/user-attachments/assets/c',
    ]);
  });

  it('removes elements that are not allowed, with their content', () => {
    const hast = root([
      el('script', {}, [text('alert(1)')]),
      el('iframe', { src: 'https://example.com' }),
      el('p', {}, [text('kept')]),
      { type: 'raw', value: '<img src=x onerror=alert(1)>' },
      { type: 'comment', value: 'x' },
    ]);
    sanitizeReadme({ hast, rawBase });
    expect(hast.children).to.deep.equal([el('p', {}, [text('kept')])]);
  });

  it('keeps only allowed attributes', () => {
    const hast = root([
      el('p', { onClick: 'alert(1)', style: 'color:red', id: 'x' }, [text('t')]),
      el('img', {
        src: 'a.png', alt: 'a', title: 't', onError: 'alert(1)', srcSet: 'https://evil.example/a.png 2x',
      }),
      el('td', { align: 'right', onMouseOver: 'x' }, [text('1')]),
      el('input', { type: 'checkbox', checked: true, disabled: true }),
      el('input', { type: 'text', value: 'x' }),
    ]);
    sanitizeReadme({ hast, rawBase });
    expect(hast.children.map(({ properties }) => properties)).to.deep.equal([
      {},
      { src: `${rawBase}a.png`, alt: 'a', title: 't' },
      { align: 'right' },
      { type: 'checkbox', checked: true, disabled: true },
    ]);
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
  it('renders markdown as DOM without links, scripts or foreign images', async () => {
    const md = [
      '## Hi',
      '[x](javascript:alert(1)) [rel](docs/a.md) <https://auto.example.com>',
      '<script>alert(1)</script>',
      '<img src="x" onerror="alert(1)">',
      '![bad](javascript:alert(1)) ![badge](https://img.shields.io/b) ![ok](img/ok.png)',
      '| a | b |\n|---|---|\n| 1 | 2 |',
      '- [x] done',
    ].join('\n\n');
    const fragment = await renderReadme({ text: md, ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    expect(div.querySelector('h2').textContent).to.equal('Hi');
    expect(div.querySelector('a')).to.equal(null);
    expect(div.querySelector('p').textContent).to.contain('x rel');
    expect(div.querySelector('script')).to.equal(null);
    expect([...div.querySelectorAll('img')].map((img) => img.getAttribute('src')))
      .to.deep.equal([`${TRELLO.rawBase}img/ok.png`]);
    const withHandlers = [...div.querySelectorAll('*')]
      .filter((node) => [...node.attributes].some(({ name }) => name.startsWith('on') || name === 'style'));
    expect(withHandlers).to.deep.equal([]);
    expect(div.querySelector('table')).to.not.equal(null);
    expect(div.querySelector('input[type="checkbox"]').disabled).to.equal(true);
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
