import { expect } from '@esm-bundle/chai';
import { toReviewHtml, renderDiff, renderReview } from '../../../../../nx2/blocks/chat-ao/changes/diff.js';

const page = (main) => `<body><header></header><main>${main}</main></body>`;
const markup = (fragment) => {
  const div = document.createElement('div');
  div.append(fragment);
  return div.innerHTML;
};

describe('chat-ao changes diff', () => {
  it('renders DA blocks as labelled tables and separates sections', () => {
    const out = toReviewHtml(page('<div><p>Intro</p></div><div><div class="hero dark"><div><div><p>A</p></div><div><p>B</p></div></div></div></div>'));

    expect(out).to.equal('<p>Intro</p><hr><div class="block"><div class="block-name">hero (dark)</div>'
      + '<div class="block-row"><div class="block-cell"><p>A</p></div><div class="block-cell"><p>B</p></div></div></div>');
  });

  it('strips scripts, event handlers, unknown classes and unsafe URLs', () => {
    const out = toReviewHtml(page('<div><p class="x" onclick="alert(1)">Hi<script>alert(1)</script></p>'
      + '<a href="javascript:alert(1)">bad</a><a href="/ok">ok</a><a href=" data:text/html,x">d</a><a href="java&#9;script:alert(1)">t</a><img src="x" onerror="alert(1)"><iframe src="/e"></iframe></div>'));

    expect(out).to.equal('<p>Hi</p><a target="_blank" rel="noopener noreferrer">bad</a>'
      + '<a href="/ok" target="_blank" rel="noopener noreferrer">ok</a>'
      + '<a target="_blank" rel="noopener noreferrer">d</a>'
      + '<a target="_blank" rel="noopener noreferrer">t</a><img src="x">');
  });

  it('marks insertions and deletions', () => {
    const html = markup(renderDiff({
      path: '/a.html',
      before: page('<div><p>Hello world</p></div>'),
      after: page('<div><p>Hello there</p></div>'),
    }));

    expect(html).to.contain('<del class="diffdel">world</del>');
    expect(html).to.contain('<ins class="diffins">there</ins>');
  });

  it('marks a whole added page as inserted', () => {
    const html = markup(renderDiff({ path: '/a.html', before: '', after: page('<div><h1>New</h1></div>') }));
    expect(html).to.contain('<ins class="diffins">');
    expect(html).to.contain('New');
  });

  it('escapes non-HTML files line by line', () => {
    const html = markup(renderReview({ path: '/data.json', source: '{"a":"<b>"}\n' }));
    expect(html).to.equal('<p>{"a":"&lt;b&gt;"}</p><p>&nbsp;</p>');
  });
});
