import { expect } from '@esm-bundle/chai';
import {
  getReadmeSource,
  sanitizeReadme,
  fetchReadme,
  renderReadme,
  fetchLastCommitDate,
  formatDate,
} from '../../../../nx2/blocks/marketplace/marketplace-readme.js';

const TRELLO = {
  rawHref: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/README.md',
  rawBase: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/',
  rawRoot: 'https://raw.githubusercontent.com/markszulc/ew-ext-trello/HEAD/',
  owner: 'markszulc',
  commitsHref: 'https://api.github.com/repos/markszulc/ew-ext-trello/commits?per_page=1',
};

function stubFetch(handler) {
  const original = window.fetch;
  window.fetch = handler;
  return () => { window.fetch = original; };
}

describe('getReadmeSource', () => {
  it('maps repo roots, tree folders and blob files to their README', () => {
    expect(getReadmeSource('https://github.com/markszulc/ew-ext-trello')).to.deep.equal(TRELLO);
    expect(getReadmeSource('https://github.com/markszulc/ew-ext-trello/?tab=readme#usage')).to.deep.equal(TRELLO);
    expect(getReadmeSource('https://github.com/adobe-rnd/aem-apps/tree/main/tools/apps/msm')).to.deep.equal({
      rawHref: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/tools/apps/msm/README.md',
      rawBase: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/tools/apps/msm/',
      rawRoot: 'https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/',
      owner: 'adobe-rnd',
      commitsHref: 'https://api.github.com/repos/adobe-rnd/aem-apps/commits?per_page=1&sha=main&path=tools%2Fapps%2Fmsm',
    });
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
  const attributes = (node) => [...node.attributes].map(({ name, value }) => `${name}=${value}`);

  it('leaves nothing that can run code', async () => {
    const root = await clean([
      '<script>alert(1)</script>', '<style>p{}</style>', '<iframe src="https://example.com"></iframe>',
      '<svg><script>alert(1)</script></svg>', '<form><button>Go</button></form>', '<object data="x"></object>',
      '<textarea>t</textarea>', '<template><p>t</p></template>', '<!-- note -->',
      // Mutation XSS: markup that changes meaning when it is parsed a second time.
      '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
      '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
      '<p is="x-element" onclick="alert(1)">kept</p>',
    ].join(''));
    expect(root.querySelector('script, style, iframe, svg, math, form, button, object, textarea, template')).to.equal(null);
    const unsafe = [...root.querySelectorAll('*')]
      .filter((node) => [...node.attributes].some(({ name }) => name.startsWith('on') || name === 'is'));
    expect(unsafe).to.have.length(0);
  });

  it('unwraps links and unknown tags, keeping their text', async () => {
    const root = await clean('<p><a href="https://example.com">docs</a> and <a href="javascript:x"><strong>bold</strong></a></p><center>in <font color="red">red</font></center>');
    expect(root.querySelector('a, center, font')).to.equal(null);
    expect(root.innerHTML).to.equal('<p>docs and <strong>bold</strong></p>in red');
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

  it('keeps the layout HTML READMEs use, without style, class or id', async () => {
    const root = await clean([
      '<p align="center" style="color:red" class="hero" id="x">',
      '<picture><source srcset="https://evil.example/d.png"><img src="logo.png" width="120" align="right" srcset="https://evil.example/a.png 2x" alt="Logo"></picture>',
      '</p>',
      '<details open><summary>More</summary><kbd>Ctrl</kbd><sub>1</sub><sup>2</sup><b>b</b><i>i</i></details>',
      '<table><tr><td colspan="2" style="color:red">c</td></tr></table>',
    ].join(''));
    expect(attributes(root.querySelector('p'))).to.deep.equal(['align=center']);
    expect(root.querySelector('source')).to.equal(null);
    expect(attributes(root.querySelector('img')))
      .to.deep.equal([`src=${rawBase}logo.png`, 'width=120', 'align=right', 'alt=Logo']);
    expect(root.querySelector('details').hasAttribute('open')).to.equal(true);
    expect(root.querySelectorAll('summary, kbd, sub, sup, b, i')).to.have.length(6);
    expect(attributes(root.querySelector('td'))).to.deep.equal(['colspan=2']);
  });

  it('keeps task list checkboxes, disabled, and drops other inputs', async () => {
    const root = await clean('<input type="checkbox" checked><input type="text" value="x">');
    const inputs = [...root.querySelectorAll('input')];
    expect(inputs.map((input) => [input.type, input.checked, input.disabled])).to.deep.equal([['checkbox', true, true]]);
  });
});

describe('renderReadme', () => {
  const render = async (text) => {
    const div = document.createElement('div');
    div.append(await renderReadme({ text, ...TRELLO }));
    return div;
  };

  it('renders markdown together with the HTML in it', async () => {
    const div = await render([
      '## Hi',
      '<p align="center"><img src="logo.png" alt="Logo"></p>',
      '<details><summary>More</summary>',
      'Hidden **text** and [a link](https://example.com)',
      '</details>',
      '| a | b |\n|---|---|\n| 1 | 2 |',
      '- [x] done',
    ].join('\n\n'));
    expect(div.querySelector('h2').textContent).to.equal('Hi');
    expect(div.querySelector('p[align="center"] img').getAttribute('src')).to.equal(`${TRELLO.rawBase}logo.png`);
    // The markdown between the tags ends up inside the details element.
    expect(div.querySelector('details strong').textContent).to.equal('text');
    expect(div.querySelector('a')).to.equal(null);
    expect(div.querySelector('table')).to.not.equal(null);
    expect(div.querySelector('input[type="checkbox"]').disabled).to.equal(true);
  });

  it('drops a leading h1 because the page header already shows the title', async () => {
    const div = await render('# Trello Plugin\n\nIntro\n\n# Later');
    expect(div.firstElementChild.tagName).to.equal('P');
    expect([...div.querySelectorAll('h1')].map((h) => h.textContent)).to.deep.equal(['Later']);
  });

  it('keeps a first heading that is not a plain title', async () => {
    expect((await render('## Setup\n\nIntro')).firstElementChild.tagName).to.equal('H2');
    expect((await render('<h1 align="center"><img src="logo.png"><br>My Ext</h1>\n\nIntro')).querySelector('h1 img')).to.not.equal(null);
    expect((await render('<center>Logo text</center>\n\n# Real Title\n\nbody')).querySelector('h1').textContent).to.equal('Real Title');
  });
});

describe('fetchReadme', () => {
  it('returns the text, or an error with the status when it cannot be loaded', async () => {
    const restore = stubFetch(async () => new Response('# Hi', { status: 200 }));
    try {
      expect(await fetchReadme(TRELLO)).to.deep.equal({ text: '# Hi' });
      window.fetch = async () => new Response('nope', { status: 404 });
      expect(await fetchReadme(TRELLO)).to.deep.equal({ error: 'Could not load README.', status: 404 });
      window.fetch = async () => { throw new Error('offline'); };
      expect(await fetchReadme(TRELLO)).to.deep.equal({ error: 'Could not load README.' });
    } finally {
      restore();
    }
  });
});

describe('fetchLastCommitDate', () => {
  it('returns the latest committer date, or an error when rate limited, empty or offline', async () => {
    const body = [{ commit: { committer: { date: '2026-10-28T10:00:00Z' } } }];
    const restore = stubFetch(async () => new Response(JSON.stringify(body), { status: 200 }));
    try {
      expect(await fetchLastCommitDate(TRELLO)).to.deep.equal({ date: '2026-10-28T10:00:00Z' });
      window.fetch = async () => new Response('{}', { status: 403 });
      expect(await fetchLastCommitDate(TRELLO)).to.deep.equal({ error: 'Could not load last commit.', status: 403 });
      window.fetch = async () => new Response('[]', { status: 200 });
      expect(await fetchLastCommitDate(TRELLO)).to.deep.equal({ error: 'Could not load last commit.' });
      window.fetch = async () => { throw new Error('offline'); };
      expect(await fetchLastCommitDate(TRELLO)).to.deep.equal({ error: 'Could not load last commit.' });
    } finally {
      restore();
    }
  });
});

describe('formatDate', () => {
  it('formats dates like Oct 28, 2026, keeping the authored day in every timezone', () => {
    expect(formatDate('2026-10-28T12:00:00Z')).to.equal('Oct 28, 2026');
    expect(formatDate('2026-10-01')).to.equal('Oct 1, 2026');
    expect(formatDate('Oct 28, 2026')).to.equal('Oct 28, 2026');
    expect(formatDate('10/28/2026')).to.equal('Oct 28, 2026');
  });

  it('returns undefined for empty or invalid values', () => {
    [undefined, '', 'soon'].forEach((value) => expect(formatDate(value), String(value)).to.equal(undefined));
  });
});
