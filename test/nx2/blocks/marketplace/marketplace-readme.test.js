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
  rawRoot: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/',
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
      rawRoot: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/',
      owner: 'adobe-rnd',
      commitsHref: 'https://api.github.com/repos/adobe-rnd/aem-apps/commits?per_page=1&sha=main&path=tools%2Fapps%2Fmsm',
    });
  });

  it('maps a blob markdown file to itself', () => {
    expect(getReadmeSource('https://github.com/adobe-rnd/ew-extensions/blob/main/tools/block-editor/README.md')).to.deep.equal({
      rawHref: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/README.md',
      rawBase: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/tools/block-editor/',
      rawRoot: 'https://raw.githubusercontent.com/adobe-rnd/ew-extensions/main/',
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

describe('sanitizeReadme', () => {
  // A README in a sub folder, so relative and root-relative paths differ.
  const rawBase = 'https://raw.githubusercontent.com/o/r/main/tools/x/';
  const rawRoot = 'https://raw.githubusercontent.com/o/r/main/';
  const clean = async (html) => {
    const div = document.createElement('div');
    div.append(await sanitizeReadme({ html, rawBase, rawRoot }));
    return div;
  };
  const srcs = (root) => [...root.querySelectorAll('img')].map((img) => img.getAttribute('src'));

  it('unwraps links and keeps their text', async () => {
    const root = await clean('<p><a href="https://example.com">docs</a> and <a href="javascript:x"><strong>bold</strong></a></p>');
    expect(root.querySelector('a')).to.equal(null);
    expect(root.querySelector('p').innerHTML).to.equal('docs and <strong>bold</strong>');
  });

  it('keeps images from GitHub hosts only', async () => {
    const root = await clean([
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
    ].map((src) => `<img src="${src}">`).join(''));
    expect(srcs(root)).to.deep.equal([
      'https://raw.githubusercontent.com/o/r/main/a.png',
      'https://user-images.githubusercontent.com/1/b.png',
      'https://github.com/user-attachments/assets/c',
    ]);
  });

  it('resolves relative images like GitHub: next to the README, or from the repo root with a leading slash', async () => {
    const root = await clean('<img src="docs/a.png"><img src="/docs/b.png"><img src="https://github.com/o/r/blob/main/c.png">');
    expect(srcs(root)).to.deep.equal([
      `${rawBase}docs/a.png`,
      `${rawRoot}docs/b.png`,
      // A file page on GitHub is not an image; its raw file is.
      'https://raw.githubusercontent.com/o/r/main/c.png',
    ]);
  });

  it('removes dangerous elements with their content', async () => {
    const root = await clean([
      '<script>alert(1)</script>', '<style>p{}</style>', '<iframe src="https://example.com"></iframe>',
      '<svg><script>alert(1)</script></svg>', '<form><button>Go</button></form>', '<object data="x"></object>',
      '<textarea>t</textarea>', '<template><p>t</p></template>', '<!-- note -->', '<p>kept</p>',
    ].join(''));
    expect(root.innerHTML).to.equal('<p>kept</p>');
  });

  it('neutralizes mutation XSS payloads', async () => {
    const root = await clean([
      '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
      '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
      '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
      '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    ].join(''));
    const unsafe = [...root.querySelectorAll('*')]
      .filter((node) => [...node.attributes].some(({ name }) => name.startsWith('on')));
    expect(unsafe).to.have.length(0);
    expect(root.querySelector('style, svg, math, script')).to.equal(null);
  });

  it('removes elements that ask to become custom elements, so no page code can run on them', async () => {
    let constructed = false;
    customElements.define('x-readme-probe', class extends HTMLParagraphElement {
      constructor() {
        super();
        constructed = true;
      }
    }, { extends: 'p' });
    const fragment = await renderReadme({ text: '<p is="x-readme-probe">hi</p>', ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    document.body.append(div);
    div.remove();
    expect(constructed).to.equal(false);
    expect(div.querySelector('p')).to.equal(null);
  });

  it('unwraps unknown tags so their text survives', async () => {
    expect((await clean('<center>Centred <font color="red">text</font></center>')).innerHTML).to.equal('Centred text');
  });

  it('keeps layout HTML that READMEs use, with safe attributes only', async () => {
    const root = await clean([
      '<p align="center" style="color:red" class="hero" id="x" onclick="alert(1)">',
      '<img src="logo.png" width="120" align="right" onerror="alert(1)" srcset="https://evil.example/a.png 2x" alt="Logo">',
      '</p>',
      '<details open><summary>More</summary><kbd>Ctrl</kbd><sub>1</sub><sup>2</sup><b>b</b><i>i</i></details>',
      '<table><tr><td colspan="2" onclick="alert(1)" style="color:red">c</td></tr></table>',
    ].join(''));
    const p = root.querySelector('p');
    expect([...p.attributes].map(({ name, value }) => `${name}=${value}`)).to.deep.equal(['align=center']);
    expect([...root.querySelector('img').attributes].map(({ name, value }) => `${name}=${value}`))
      .to.deep.equal([`src=${rawBase}logo.png`, 'width=120', 'align=right', 'alt=Logo']);
    expect(root.querySelector('details').hasAttribute('open')).to.equal(true);
    expect(root.querySelector('summary').textContent).to.equal('More');
    expect(root.querySelectorAll('kbd, sub, sup, b, i')).to.have.length(5);
    expect([...root.querySelector('td').attributes].map(({ name }) => name)).to.deep.equal(['colspan']);
  });

  it('keeps the fallback image of a picture', async () => {
    const root = await clean('<picture><source media="(prefers-color-scheme: dark)" srcset="https://evil.example/d.png"><img src="light.png" alt="logo"></picture>');
    expect(root.querySelector('source')).to.equal(null);
    expect(srcs(root)).to.deep.equal([`${rawBase}light.png`]);
  });

  it('keeps task list checkboxes, disabled, and drops other inputs', async () => {
    const root = await clean('<input type="checkbox" checked><input type="text" value="x">');
    expect(root.innerHTML).to.equal('<input type="checkbox" checked="" disabled="">');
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
      '<img src="https://evil.example/x" onerror="alert(1)">',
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

describe('renderReadme raw HTML', () => {
  it('renders the HTML READMEs use for logos and collapsible sections', async () => {
    const md = [
      '<p align="center"><img src="logo.png" width="120" alt="Logo"></p>',
      '<details><summary>More</summary>',
      'Hidden **text**',
      '</details>',
    ].join('\n\n');
    const fragment = await renderReadme({ text: md, ...TRELLO });
    const div = document.createElement('div');
    div.append(fragment);
    const img = div.querySelector('p[align="center"] img');
    expect(img.getAttribute('src')).to.equal(`${TRELLO.rawBase}logo.png`);
    expect(img.getAttribute('width')).to.equal('120');
    // The markdown between the tags ends up inside the details element.
    expect(div.querySelector('details summary').textContent).to.equal('More');
    expect(div.querySelector('details strong').textContent).to.equal('text');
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

  it('keeps an h1 that is a logo header, or that has content before it', async () => {
    const render = async (text) => {
      const div = document.createElement('div');
      div.append(await renderReadme({ text, ...TRELLO }));
      return div;
    };
    const hero = await render('<h1 align="center"><img src="logo.png"><br>My Ext</h1>\n\nIntro');
    expect(hero.querySelector('h1 img')).to.not.equal(null);
    const later = await render('<center>Logo text</center>\n\n# Real Title\n\nbody');
    expect(later.querySelector('h1').textContent).to.equal('Real Title');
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
