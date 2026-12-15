import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { createCopy } from '../../../nx/public/loc/copy.js';
import { getBlockHashes } from '../../../nx/public/loc/regional-diff.js';
import { getDiffHash } from '../../../nx/public/loc/hashes.js';

const DEST = '/org/site/apac/page.html';
const toPage = (main, metadata = '') => `<body><header></header><main><div>${main}</div></main>${metadata}<footer></footer></body>`;
const baseRow = (value) => `<div class="da-metadata"><div><div>rolloutbase</div><div>${value}</div></div></div>`;
const rejectedRow = (hashes, base) => `<div class="da-metadata">${base ? `<div><div>rolloutbase</div><div>${base}</div></div>` : ''}<div><div>rejectedhashes</div><div>${hashes}</div></div></div>`;

const syncValue = (records, pending = '') => `1|${DEST}||${records.join(';')}|${pending}`;
const upstreamOf = (records) => records.filter((rec) => !rec.startsWith('#'))
  .map((rec) => rec.split(/[:@]/)[0]).filter((hash) => hash !== '-');
const rolloutBase = (upstream) => `${DEST}|${upstream.join(',')}`;
const syncRow = (records, pending, upstream = upstreamOf(records)) => `<div>syncstate</div><div>${syncValue(records, pending)}|${getDiffHash(rolloutBase(upstream))}</div>`;
const baseCell = (upstream) => `<div>rolloutbase</div><div>${rolloutBase(upstream)}</div>`;

const mainOf = (html) => html.match(/<main>([\s\S]*?)<\/main>/)[1];
const ungroup = (html) => html?.replace(/ data-diff-(group|side|kind|reason)="[^"]*"/g, '');
const flat = (html) => ungroup(html)?.replace(/\s*\n\s*/g, '');

const hashesOf = async (main) => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = `<main><div>${main}</div></main>`;
  return getBlockHashes({ doc, site: 'site', config: {} });
};

describe('smartOverwriteCopy', () => {
  let originalFetch;
  let engine;
  let destHtml;
  let destStatus;
  let saveOk;
  let saveThrows;
  let saved;
  let versionSaves;
  let versionLabels;
  let siteConfig;
  let sourceReads;
  let siteConfigStatus;
  let postedTo;
  let destReads;
  let destPath;

  beforeEach(() => {
    destPath = DEST;
    versionLabels = [];
    siteConfig = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'merge, smart-overwrite' }] } };
    siteConfigStatus = 200;
    sourceReads = [];
    postedTo = [];
    destReads = [];
    originalFetch = globalThis.fetch;
    saved = undefined;
    versionSaves = 0;
    destStatus = 200;
    saveOk = true;
    saveThrows = false;
    globalThis.fetch = sinon.stub().callsFake(async (url, opts = {}) => {
      const headers = new Headers({ 'x-da-actions': 'read=true' });
      if (opts.method === 'POST' && url.includes('/source/')) postedTo.push(url);
      if (opts.method === 'POST' && url.includes(`/source${destPath}`)) {
        if (saveThrows) throw new Error('network');
        saved = await opts.body.get('data').text();
        return { ok: saveOk, status: saveOk ? 200 : 500, headers, json: async () => ({}), text: async () => '' };
      }
      if (opts.method && opts.method !== 'GET') {
        if (url.includes('/versionsource/')) {
          versionSaves += 1;
          versionLabels.push(JSON.parse(opts.body).label);
        }
        return { ok: true, status: 200, headers, text: async () => '' };
      }
      if (url.endsWith('/source/org/site/live.html')) {
        const html = sourceReads.shift();
        return { ok: true, status: 200, headers, text: async () => html };
      }
      if (siteConfig && url.endsWith('/source/org/site/.da/translate.json')) {
        const ok = siteConfigStatus === 200;
        return { ok, status: siteConfigStatus, headers, json: async () => siteConfig };
      }
      if (url.endsWith(`/source${destPath}`)) {
        if (destReads.length) destHtml = destReads.shift();
        return { ok: destStatus === 200, status: destStatus, headers, text: async () => destHtml };
      }
      return { ok: false, status: 404, headers, text: async () => '' };
    });
    engine = createCopy({ fetch: (url, opts) => globalThis.fetch(url, opts), daOrigin: 'https://admin.da.live' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  const smartOverwriteCopy = (url, title) => engine.smartOverwriteCopy(url, title);
  const mergeCopy = (url, title) => engine.mergeCopy(url, title, { recordBaseline: false });

  const rollout = (fn, sourceMain) => {
    const url = { source: '/org/site/page', destination: DEST, sourceContent: toPage(sourceMain) };
    return fn(url, 'Proj').then(() => url);
  };

  const expectFirstMerge = async (url, sourceMain) => {
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<p da-diff-added="">B local</p>');
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>B global</p></da-diff-deleted>');
    const [section, a, b] = await hashesOf(sourceMain);
    expect(ungroup(saved)).to.include(syncRow([section, a, '#g1'], `g1=${b}&gt;${b}`, [section, a, b]));
  };

  // Keeps the local side of every difference, like an author resolving the review in DA.
  const keepLocal = (html) => html
    .replace(/<da-diff-deleted[^>]*>[\s\S]*?<\/da-diff-deleted>/g, '')
    .replaceAll(' da-diff-added=""', '');

  it('merges like today on the first run and records the base', async () => {
    destHtml = toPage('<p>A</p><p>B local</p>');
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    await expectFirstMerge(url, '<p>A</p><p>B global</p>');
    expect(versionSaves).to.equal(1);
  });

  it('applies global changes made after the first run review is resolved', async () => {
    destHtml = toPage('<p>A</p><p>B local</p><p>C</p>');
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p><p>C</p>');
    destHtml = keepLocal(saved);
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p><p>C2</p>');
    expect(ungroup(saved)).to.include('<p>A</p><p>B local</p><p>C2</p>');
    expect(ungroup(saved)).to.not.include('da-diff');
    expect(versionSaves).to.equal(2);
  });

  it('keeps showing pending global changes while the first run review is unresolved', async () => {
    destHtml = toPage('<p>A</p><p>B local</p>');
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    destHtml = saved;
    await expectFirstMerge(await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>'), '<p>A</p><p>B global</p>');
  });

  it('clears a stale review when upstream now matches the local content', async () => {
    destHtml = toPage('<p>A</p><p>B local</p>');
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    destHtml = saved;
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B local</p>');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<main><div><p>A</p><p>B local</p></div></main>');
    expect(ungroup(saved)).to.not.include('da-diff');
    expect(ungroup(saved)).to.not.include('B global');
  });

  it('adds new global changes to an unresolved first run review', async () => {
    destHtml = toPage('<p>A</p><p>B local</p><p>C</p>');
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p><p>C</p>');
    destHtml = saved;
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p><p>C2</p>');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>B global</p></da-diff-deleted>');
    expect(ungroup(saved)).to.include('<p da-diff-added="">B local</p>');
    expect(ungroup(saved)).to.include('C2');
    const [section, a, b, c] = await hashesOf('<p>A</p><p>B global</p><p>C2</p>');
    expect(ungroup(saved)).to.include(syncValue([section, a, '#g1', c], `g1=${b}&gt;${b}`));
  });

  it('keeps whitespace-sensitive content exactly as-is on the first run', async () => {
    const code = '<pre><code>line 1\n    indented  line 2</code></pre>';
    destHtml = toPage(code);
    await rollout(smartOverwriteCopy, code);
    expect(ungroup(saved)).to.include(code);
  });

  it('keeps whitespace-sensitive content and metadata on later rollouts', async () => {
    const code = '<pre><code>line 1\n    indented  line 2</code></pre>';
    const meta = '<div class="da-metadata"><div><div>label</div><div>Two  spaces</div></div></div>';
    destHtml = toPage(`<p>A</p>${code}`, meta);
    await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(ungroup(saved)).to.include('<div>Two  spaces</div>');
    destHtml = keepLocal(saved);
    await rollout(smartOverwriteCopy, '<p>A2</p>');
    expect(ungroup(saved)).to.include('<p>A2</p>');
    expect(ungroup(saved)).to.include(code);
    expect(ungroup(saved)).to.include('<div>Two  spaces</div>');
  });

  it('keeps destination links exactly as authored on later rollouts', async () => {
    const link = '<p><a href="https://main--site--org.aem.page/local">Local</a></p>';
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage(`<p>A</p>${link}`, baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>A2</p><p>B</p>');
    expect(ungroup(saved)).to.include('<p>A2</p>');
    expect(ungroup(saved)).to.include('https://main--site--org.aem.page/local');
  });

  it('drops empty anchor paragraphs, as the editor does', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p id="anchor"></p><p>A</p><p>B</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>A</p><p>B2</p>');
    expect(flat(saved)).to.include('<main><div><p>A</p><p>B2</p></div></main>');
  });

  it('keeps upstream inserts next to a rejected one on consecutive rollouts', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B</p>', rejectedRow(getDiffHash('<p>R</p>'), `/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>A</p><p>N</p><p>R</p><p>B</p>');
    expect(ungroup(saved)).to.include('<p>A</p><p>N</p><p>B</p>');
    destHtml = saved;
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, '<p>A</p><p>N</p><p>R</p><p>B</p>');
    expect(again.outcome).to.equal('unchanged');
    expect(ungroup(saved)).to.be.undefined;
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>N2</p><p>R</p><p>B</p>');
    expect(ungroup(saved)).to.include('<p>A</p><p>N2</p><p>B</p>');
    expect(ungroup(saved)).to.not.include('<p>R</p>');
    expect(url.skipped).to.equal(0);
  });

  it('keeps a code block out that the author rejected in a merge review', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p>', rejectedRow(getDiffHash('<pre><code>R</code></pre>R'), `/org/site/apac/page.html|${base.join(',')}`));
    const unchanged = await rollout(smartOverwriteCopy, '<p>A</p><pre><code>R</code></pre><p>B</p><p>C</p>');
    expect(unchanged.outcome).to.equal('unchanged');
    expect(ungroup(saved)).to.be.undefined;
    await rollout(smartOverwriteCopy, '<p>A</p><pre><code>R</code></pre><p>B</p><p>C2</p>');
    expect(ungroup(saved)).to.include('<p>A</p><p>B</p><p>C2</p>');
    expect(ungroup(saved)).to.not.include('<pre>');
  });

  it('keeps a global change out that the author rejected in a merge review', async () => {
    const base = await hashesOf('<p>A2</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B</p>', rejectedRow(getDiffHash('<p>A2</p>'), `/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A2</p><p>B2</p>');
    expect(ungroup(saved)).to.include('<p>A</p><p>B2</p>');
    expect(ungroup(saved)).to.not.include('A2');
    expect(url.skipped).to.equal(0);
  });

  it('leaves rejected blocks out of a copy to an emptied page and keeps its rejections', async () => {
    const rejected = getDiffHash('<p>R</p>');
    destHtml = toPage('', `<div class="da-metadata"><div><div>rejectedhashes</div><div>${rejected}</div></div><div><div>acceptedhashes</div><div>0123456789ab</div></div></div>`);
    const url = { source: '/org/site/page', destination: DEST, sourceContent: '<body><main><div><p>A</p><p>R</p><p>B</p></div><div><p>R</p></div></main></body>' };
    await smartOverwriteCopy(url, 'Proj');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<main><div><p>A</p><p>B</p></div></main>');
    expect(ungroup(saved)).to.include(rejected);
    expect(ungroup(saved)).to.include('<div>acceptedhashes</div><div>0123456789ab</div>');
    const received = await hashesOf('<p>A</p><p>B</p>');
    expect(ungroup(saved)).to.include(syncRow(received));
    expect(ungroup(saved)).to.include(baseCell(received));
  });

  it('applies the rest of an upstream replacement that holds a rejected block', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>L</p>', rejectedRow(getDiffHash('<p>R</p>'), `/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>N</p><p>R</p><p>C</p>');
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(0);
    expect(ungroup(saved)).to.include('<p>A</p><p>N</p><p>C</p><p>L</p>');
    expect(ungroup(saved)).to.not.include('<p>R</p>');
  });

  it('honors rejections like merge: blocks, lists, list items, and block groups', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    const group = '<div class="block-group-start"></div><p>G</p><div class="block-group-end"></div>';
    const rejected = [
      getDiffHash('<ul><li>X</li><li>Y</li></ul>'),
      getDiffHash('<li>Z</li>'),
      getDiffHash('<p>G</p>'),
      getDiffHash('<div class="block-group-start"></div>'),
      getDiffHash(group),
    ].join(',');
    const source = `<p>A</p><ul><li>X</li><li>Y</li></ul><ol><li>Z</li><li>W</li></ol>${group}<p>B</p>`;
    destHtml = toPage('<p>A</p><p>B</p>', rejectedRow(rejected, `/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, source);
    expect(ungroup(saved)).to.not.include('<li>X</li>');
    expect(ungroup(saved)).to.include('<p>A</p><ol><li>W</li></ol><p>B</p>');
    expect(ungroup(saved)).to.not.include('<p>G</p>');
    expect(url.skipped).to.equal(0);
    expect(url.outcome).to.equal(undefined);
    destHtml = toPage('<p>A</p><p>B</p>', rejectedRow(getDiffHash('<li>Z</li>'), `/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, source);
    expect(ungroup(saved)).to.include('<ol><li>W</li></ol>');
    expect(ungroup(saved)).to.not.include('<li>Z</li>');
  });

  it('reads a baseline value wrapped in a paragraph or whitespace', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    const meta = `<div class="da-metadata"><div><div>rolloutbase</div><div>\n  <p>/org/site/apac/page.html|${base.join(',')}</p>\n</div></div></div>`;
    destHtml = toPage('<p>A local</p><p>B</p>', meta);
    await rollout(smartOverwriteCopy, '<p>A</p><p>B2</p>');
    expect(ungroup(saved)).to.include('<p>A local</p><p>B2</p>');
    expect(ungroup(saved)).to.not.include('da-diff');
  });

  it('drops section wrapper attributes, as the editor does', async () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<main><div><p>A</p></div><div><p>B</p></div></main>';
    const base = await getBlockHashes({ doc, site: 'site', config: {} });
    destHtml = `<body><main><div id="local"><p>A</p></div><div><p>B</p></div></main>${baseRow(`/org/site/apac/page.html|${base.join(',')}`)}</body>`;
    const url = { source: '/org/site/page', destination: DEST, sourceContent: '<body><main><div><p>A</p></div><div><p>B2</p></div></main></body>' };
    await smartOverwriteCopy(url, 'Proj');
    expect(flat(saved)).to.include('<main><div><p>A</p></div><div><p>B2</p></div></main>');
  });

  it('shows a merge review when unresolved deletions are the only content', async () => {
    destHtml = toPage('<da-diff-deleted><p>Old</p></da-diff-deleted>');
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>A</p></da-diff-deleted>');
    expect(ungroup(saved)).to.not.include('Old');
  });

  it('saves an identical page in the editor form on the first run', async () => {
    const page = '<body><main><div id="section"><p id="anchor"></p><p>A</p></div></main></body>';
    destHtml = page;
    const url = { source: '/org/site/page', destination: DEST, sourceContent: page };
    await smartOverwriteCopy(url, 'Proj');
    expect(url.status).to.equal('success');
    expect(flat(saved)).to.include('<main><div><p>A</p></div></main>');
    expect(ungroup(saved)).to.include('syncstate');
  });

  it('replaces old diff markers with a fresh review on the first run', async () => {
    destHtml = toPage('<p>A</p><p da-diff-added="">B local</p><da-diff-deleted><p>B old</p></da-diff-deleted>');
    await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    expect(ungroup(saved)).to.include('<p da-diff-added="">B local</p>');
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>B global</p></da-diff-deleted>');
    expect(ungroup(saved)).to.not.include('B old');
  });

  it('applies only new global changes when a base exists', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A local</p><p>B</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p><p>C global</p>');
    expect(ungroup(saved)).to.include('<p>A local</p><p>B</p><p>C global</p>');
    expect(ungroup(saved)).to.not.include('da-diff');
    expect(url.skipped).to.equal(0);
    const next = await hashesOf('<p>A</p><p>B</p><p>C global</p>');
    expect(ungroup(saved)).to.include(syncValue(next));
  });

  it('keeps the localized block and reports it as skipped, once', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(1);
    expect(url.outcome).to.equal(undefined);
    expect(mainOf(saved)).to.equal('<div><p>A</p><p>B local</p></div>');
    expect(saved).to.not.include('B global');
    destHtml = saved;
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    expect(again.outcome).to.equal('unchanged');
    expect(again.skipped).to.equal(0);
    expect(saved).to.be.undefined;
    const later = await rollout(smartOverwriteCopy, '<p>A</p><p>B global 2</p>');
    expect(later.skipped).to.equal(1);
    expect(later.outcome).to.equal(undefined);
    expect(mainOf(saved)).to.equal('<div><p>A</p><p>B local</p></div>');
  });

  it('falls back to a merge when the recorded base is for another page', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B local</p>', baseRow(`/org/site/page|${base.join(',')}`));
    await expectFirstMerge(await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>'), '<p>A</p><p>B global</p>');
  });

  it('uses an empty recorded base instead of falling back to a merge', async () => {
    destHtml = toPage('<p>Local</p>', baseRow('/org/site/apac/page.html|'));
    const url = await rollout(smartOverwriteCopy, '<p>New</p>');
    expect(ungroup(saved)).to.not.include('da-diff');
    expect(ungroup(saved)).to.include('<div><p>Local</p></div><div><p>New</p></div>');
    expect(url.skipped).to.equal(0);
  });

  it('falls back to a merge when the recorded base is malformed', async () => {
    destHtml = toPage('<p>A</p><p>B local</p>', baseRow('/org/site/apac/page.html|not-a-hash'));
    await expectFirstMerge(await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>'), '<p>A</p><p>B global</p>');
  });

  it('falls back to a merge when the recorded base is for an index page with the same base path', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B local</p>', baseRow(`/org/site/apac/page/index.html|${base.join(',')}`));
    await expectFirstMerge(await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>'), '<p>A</p><p>B global</p>');
  });

  [['a missing', 404, ''], ['an empty', 200, toPage('')]].forEach(([name, status, html]) => {
    it(`copies the source to ${name} destination and records the base for the next rollout`, async () => {
      destStatus = status;
      destHtml = html;
      const first = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p>');
      expect(first.status).to.equal('success');
      expect(ungroup(saved)).to.include('<p>A</p><p>B</p>');
      expect(ungroup(saved)).to.include(syncValue(await hashesOf('<p>A</p><p>B</p>')));

      destStatus = 200;
      destHtml = saved;
      const second = await rollout(smartOverwriteCopy, '<p>A2</p><p>B</p>');
      expect(ungroup(saved)).to.include('<p>A2</p><p>B</p>');
      expect(ungroup(saved)).to.not.include('da-diff');
      expect(second.skipped).to.equal(0);
    });
  });

  it('treats a whitespace-only destination as empty', async () => {
    destHtml = '<body><header></header><main>\n  <div>\n    <p></p>\n  </div>\n</main><footer></footer></body>';
    await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(ungroup(saved)).to.include('<p>A</p>');
    expect(ungroup(saved)).to.not.include('da-diff');
    expect(ungroup(saved)).to.include('syncstate');
  });

  it('keeps destination content without a main element for review', async () => {
    destHtml = '<html><body><p>Unexpected</p></body></html>';
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('success');
    expect(url.outcome).to.equal('review');
    expect(ungroup(saved)).to.include('<p da-diff-added="">Unexpected</p>');
  });

  it('keeps a destination emptied on purpose when the source is unchanged', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p>');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.be.undefined;
  });

  it('writes nothing and saves no version when nothing changed upstream since the last rollout', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A local</p><p>B</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p>');
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(0);
    expect(ungroup(saved)).to.be.undefined;
    expect(versionSaves).to.equal(0);
  });

  it('reports an upstream reorder it cannot apply over local edits once, recording only the order', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    const row = baseRow(`/org/site/apac/page.html|${base.join(',')}`);
    const page = '<p>A</p><p>B</p><p>C</p><p>D local</p>';
    destHtml = toPage(page, row);
    const url = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(0);
    expect(url.reordered).to.be.true;
    expect(ungroup(saved)).to.include(page);
    expect(ungroup(saved)).to.include(syncRow(base));
    expect(ungroup(saved)).to.include(baseCell(base));
    expect(ungroup(saved)).to.match(/<div>rolloutorder<\/div><div>\/org\/site\/apac\/page\.html\|[^<]+<\/div>/);
    expect(versionSaves).to.equal(0);

    destHtml = saved;
    saved = undefined;
    const repeat = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(repeat.reordered).to.be.undefined;
    expect(ungroup(saved)).to.be.undefined;

    const later = await rollout(smartOverwriteCopy, '<p>A</p><p>D</p><p>B</p><p>C</p>');
    expect(later.reordered).to.be.true;
  });

  it('writes the legacy baseline with the sync state, for the apps that only read it', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A local</p><p>B</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A2</p><p>B</p><p>C2</p>');
    expect(url.skipped).to.equal(1);
    expect(ungroup(saved)).to.include('<p>A local</p><p>B</p><p>C2</p>');
    const upstream = await hashesOf('<p>A2</p><p>B</p><p>C2</p>');
    const [section, a2, b, c2] = upstream;
    const local = (await hashesOf('<p>A local</p>'))[1];
    expect(ungroup(saved)).to.include(baseCell(upstream));
    expect(ungroup(saved)).to.include(syncRow([section, `${a2}:${local}`, b, c2], '', upstream));
    expect(saved.match(/rolloutbase/g)).to.have.length(1);
  });

  it('does not report a reported reorder again when upstream only edits text', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    destHtml = saved;
    saved = undefined;
    const edited = await rollout(smartOverwriteCopy, '<p>D</p><p>A2</p><p>B</p><p>C</p>');
    expect(edited.reordered).to.be.undefined;
    expect(ungroup(saved)).to.include('<p>A2</p><p>B</p><p>C</p><p>D local</p>');
    destHtml = saved;
    saved = undefined;
    const repeat = await rollout(smartOverwriteCopy, '<p>D</p><p>A2</p><p>B</p><p>C</p>');
    expect(repeat.reordered).to.be.undefined;
  });

  it('does not report a reported reorder again when upstream only adds a block', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    destHtml = saved;
    saved = undefined;
    const added = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p><p>E</p>');
    expect(added.reordered).to.be.undefined;
    expect(ungroup(saved)).to.include('<p>A</p><p>B</p><p>C</p><p>D local</p><p>E</p>');
    expect(ungroup(saved)).to.include('rolloutorder');
  });

  it('does not report a reported reorder again after upstream adds a block inside it', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    const upstream = '<p>D</p><p>E</p><p>A</p><p>B</p><p>C</p>';
    destHtml = saved;
    saved = undefined;
    const added = await rollout(smartOverwriteCopy, upstream);
    expect(added.reordered).to.be.undefined;
    destHtml = saved;
    saved = undefined;
    const repeat = await rollout(smartOverwriteCopy, upstream);
    expect(repeat.reordered).to.be.undefined;
    expect(ungroup(saved)).to.be.undefined;
  });

  it('clears the recorded order once the page matches upstream again', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(ungroup(saved)).to.include('rolloutorder');
    destHtml = saved.replace('<p>A</p><p>B</p><p>C</p><p>D local</p>', '<p>D local</p><p>A</p><p>B</p><p>C</p>');
    saved = undefined;
    const url = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(url.reordered).to.be.undefined;
    expect(ungroup(saved)).to.not.include('rolloutorder');
  });

  it('clears the recorded order when upstream reverts its reorder', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(ungroup(saved)).to.include('rolloutorder');
    destHtml = saved;
    saved = undefined;
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p><p>C</p><p>D</p>');
    expect(url.reordered).to.be.undefined;
    expect(ungroup(saved)).to.include('<p>A</p><p>B</p><p>C</p><p>D local</p>');
    expect(ungroup(saved)).to.not.include('rolloutorder');
  });

  it('reads the source before the destination, so the page is read last before saving', async () => {
    destHtml = toPage('<p>A</p>');
    sourceReads = [toPage('<p>A2</p>')];
    await smartOverwriteCopy({ source: '/org/site/live.html', destination: DEST }, 'Proj');
    const reads = globalThis.fetch.args.map(([href]) => href)
      .filter((href) => href.endsWith('/source/org/site/live.html') || href.endsWith(`/source${DEST}`));
    expect(reads).to.deep.equal([
      'https://admin.da.live/source/org/site/live.html',
      `https://admin.da.live/source${DEST}`,
      `https://admin.da.live/source${DEST}`,
    ]);
  });

  it('fails instead of reporting the reorder when recording the order cannot be saved', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    saveOk = false;
    const url = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(url.status).to.equal('error');
    expect(url.reordered).to.be.undefined;
  });

  it('records the order on the latest page so edits made during the rollout are kept', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    const row = baseRow(`/org/site/apac/page.html|${base.join(',')}`);
    destReads = [
      toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', row),
      toPage('<p>A</p><p>B</p><p>C</p><p>D edited meanwhile</p>', row),
    ];
    const url = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(url.reordered).to.be.true;
    expect(saved).to.include('<p>D edited meanwhile</p>');
    expect(saved).to.not.include('D local');
    expect(saved).to.include('rolloutorder');
  });

  it('fails instead of reporting the reorder when the page is gone before the order is recorded', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p><p>D</p>');
    const row = baseRow(`/org/site/apac/page.html|${base.join(',')}`);
    destReads = [toPage('<p>A</p><p>B</p><p>C</p><p>D local</p>', row), ''];
    const url = await rollout(smartOverwriteCopy, '<p>D</p><p>A</p><p>B</p><p>C</p>');
    expect(url.status).to.equal('error');
    expect(url.reordered).to.be.undefined;
    expect(saved).to.be.undefined;
  });

  it('keeps the page order and reports the reorder when applying a move would change the blocks kept', async () => {
    const p = (list) => list.split(' ').map((t) => `<p>${t}</p>`).join('');
    const base = await hashesOf(p('M R I L D'));
    destHtml = toPage(p('M R D I L'), baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, p('R Ls M'));
    expect(url.outcome).to.equal('review');
    expect(url.reordered).to.be.true;
    expect(ungroup(saved)).to.include(`${p('M R D')}<da-diff-deleted data-mdast="ignore"><p>Ls</p></da-diff-deleted><p da-diff-added="">I</p><p da-diff-added="">L</p>`);
    expect(ungroup(saved)).to.include('rolloutorder');
  });

  it('reports upstream deleting a block the page edited without asking for review', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>B local</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>C</p>');
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(1);
    expect(url.removedUpstream).to.equal(1);
    expect(url.outcome).to.not.equal('review');
    expect(mainOf(saved)).to.equal('<div><p>A</p><p>B local</p><p>C</p></div>');
    destHtml = saved;
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, '<p>A</p><p>C</p>');
    expect(again.outcome).to.equal('unchanged');
    expect(again).to.not.have.property('removedUpstream');
  });

  it('keeps a page the author emptied of a block upstream edited, as skipped', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B2</p><p>C</p>');
    expect(url.skipped).to.equal(1);
    expect(url.outcome).to.equal(undefined);
    expect(mainOf(saved)).to.equal('<div><p>A</p><p>C</p></div>');
  });

  it('marks the local copy for review when upstream moved and edited a block the page edited', async () => {
    const base = await hashesOf('<p>A</p><p>X</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>X local</p><p>B</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p><p>C</p><p>X2</p>');
    expect(url.status).to.equal('success');
    expect(url.outcome).to.equal('review');
    expect(url.skipped).to.equal(0);
    expect(mainOf(ungroup(saved))).to.equal('<div><p>A</p><p da-diff-added="">X local</p><p>B</p><p>C</p><p>X2</p></div>');
  });

  it('re-offers a conflict an older editor resolved, keeping its rejections, and an unresolved one', async () => {
    const p = (list) => list.split(' ').map((t) => `<p>${t}</p>`).join('');
    const base = await hashesOf(p('A B C D E F'));
    destHtml = toPage(p('L B C L2 E F'), baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    await rollout(smartOverwriteCopy, p('A2 Y B C D2 Z E F'));
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>A2</p><p>Y</p></da-diff-deleted><p da-diff-added="">L</p>');
    const rejected = [getDiffHash('<p>A2</p>'), getDiffHash('<p>Y</p>')].join(',');
    destHtml = saved.replace(/<da-diff-deleted[^>]*>[\s\S]*?<\/da-diff-deleted>/, '').replace(' da-diff-added=""', '')
      .replace('<div class="da-metadata">', `<div class="da-metadata"><div><div>rejectedhashes</div><div>${rejected}</div></div>`);
    saved = undefined;
    const url = await rollout(smartOverwriteCopy, p('A2 Y B C D2 Z E F'));
    expect(url.outcome).to.equal('review');
    expect(ungroup(saved)).to.not.include('<p>A2</p>');
    expect(ungroup(saved)).to.not.include('<p>Y</p>');
    expect(ungroup(saved)).to.include('<p da-diff-added="">L</p>');
    expect(ungroup(saved)).to.include('<p da-diff-added="">L2</p>');
    expect(flat(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>D2</p><p>Z</p></da-diff-deleted>');
  });

  it('marks the local copy for review when upstream removed one of two identical blocks', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>B</p><p>B local</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p><p>C</p>');
    expect(url.outcome).to.equal('review');
    expect(url.skipped).to.equal(0);
    expect(ungroup(saved)).to.include('<p>A</p><p>B</p><p da-diff-added="">B local</p><p>C</p>');
  });

  it('keeps the page and asks for review once when both inserted at one spot with a section break', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>N</p><p>B</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const source = '<p>A</p><p>Y</p></div><div><p>Z</p><p>B</p>';
    const url = await rollout(smartOverwriteCopy, source);
    expect(url.status).to.equal('success');
    expect(url.skipped).to.equal(0);
    expect(url.outcome).to.equal('review');
    expect(mainOf(flat(saved))).to.equal('<div><p>A</p><p>N</p><p>B</p></div>');
    destHtml = saved;
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, source);
    expect(again.outcome).to.equal('unchanged');
    expect(saved).to.be.undefined;
  });

  it('keeps the page and asks for review once when upstream adds a section break the page did not', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A</p><p>B local</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const source = '<p>A</p></div><div><p>B2</p><p>C</p>';
    const url = await rollout(smartOverwriteCopy, source);
    expect(url.skipped).to.equal(0);
    expect(url.outcome).to.equal('review');
    expect(mainOf(flat(saved))).to.equal('<div><p>A</p><p>B local</p><p>C</p></div>');
    destHtml = saved;
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, source);
    expect(again.outcome).to.equal('unchanged');
    expect(saved).to.be.undefined;
  });

  it('offers an upstream addition to a section the page removed for review until the review is committed', async () => {
    const sections = (...list) => list.map((items) => items.split(' ').map((t) => `<p>${t}</p>`).join('')).join('</div><div>');
    const base = await hashesOf(sections('A', 'B', 'C'));
    destHtml = toPage(sections('Al', 'C'), baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const source = sections('A', 'B N', 'C');
    const url = await rollout(smartOverwriteCopy, source);
    expect(url.outcome).to.equal('review');
    expect(url.skipped).to.equal(0);
    expect(saved).to.include('data-diff-kind="added"');
    expect(mainOf(ungroup(saved))).to.equal('<div><p>Al</p><da-diff-deleted data-mdast="ignore"><p>N</p></da-diff-deleted></div><div><p>C</p></div>');
    destHtml = saved.replace(/<da-diff-deleted[^>]*>[\s\S]*?<\/da-diff-deleted>/, '');
    saved = undefined;
    const again = await rollout(smartOverwriteCopy, source);
    expect(again.outcome).to.equal('review');
    expect(mainOf(ungroup(saved))).to.equal('<div><p>Al</p><da-diff-deleted data-mdast="ignore"><p>N</p></da-diff-deleted></div><div><p>C</p></div>');
  });

  it('applies an upstream move of a block the page left in place', async () => {
    const base = await hashesOf('<p>A</p><p>B</p><p>C</p>');
    destHtml = toPage('<p>A local</p><p>B</p><p>C</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>C</p><p>B</p>');
    expect(url.status).to.equal('success');
    expect(url.reordered).to.be.undefined;
    expect(mainOf(ungroup(saved))).to.equal('<div><p>A local</p><p>C</p><p>B</p></div>');
  });

  it('still shows the review when nothing changed upstream but the review is unresolved', async () => {
    const base = await hashesOf('<p>A</p><p>B global</p>');
    destHtml = toPage('<p>A</p><p da-diff-added="">B local</p><da-diff-deleted><p>B global</p></da-diff-deleted>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
    expect(url.outcome).to.equal('review');
    expect(saved).to.be.undefined;
    expect(versionSaves).to.equal(0);
  });

  it('reviews a source without a main element against the local page', async () => {
    destHtml = toPage('<p>A local</p>');
    const url = { source: '/org/site/page', destination: DEST, sourceContent: '<body><p>Unexpected</p></body>' };
    await smartOverwriteCopy(url, 'Proj');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('<p da-diff-added="">A local</p>');
    expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>Unexpected</p></da-diff-deleted>');
  });

  it('reports an error for an empty successful destination response', async () => {
    destHtml = '';
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('error');
    expect(ungroup(saved)).to.be.undefined;
  });

  it('reports an error for a whitespace-only destination response', async () => {
    destHtml = '  \n ';
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('error');
    expect(ungroup(saved)).to.be.undefined;
  });

  it('treats a textless authored block as content, not an empty page', async () => {
    destHtml = toPage('<div class="divider"><div><div></div></div></div>');
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('success');
    expect(ungroup(saved)).to.include('divider');
    expect(ungroup(saved)).to.include('da-diff');
  });

  it('puts content outside sections into sections without losing it', async () => {
    const base = await hashesOf('<p>A</p>');
    destHtml = toPage('<p>A</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}`));
    const sourceUrl = { source: '/org/site/page', destination: DEST, sourceContent: '<body><main><p>Upstream</p></main></body>' };
    await smartOverwriteCopy(sourceUrl, 'Proj');
    expect(sourceUrl.status).to.equal('success');
    expect(flat(saved)).to.include('<main><div><p>Upstream</p></div></main>');
    destHtml = '<body><main><p>Loose</p></main></body>';
    await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(flat(saved)).to.include('Loose');
    destHtml = '<body><main><div>Localized text<p>A</p></div></main></body>';
    await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(flat(saved)).to.include('Localized text');
  });

  it('refuses to lose a second main element in the destination and names the page to fix', async () => {
    destHtml = '<body><main><div><p>A</p></div></main><main><p>Localized</p></main></body>';
    const url = await rollout(smartOverwriteCopy, '<p>A2</p>');
    expect(url.status).to.equal('error');
    expect(saved).to.be.undefined;
    expect(url.error).to.include(`Open ${DEST} in the editor, save it, then copy again`);
  });

  it('keeps metadata values as authored', async () => {
    const meta = '<div class="da-metadata"><div><div>loc-images</div><div>https://Example.com/Img.PNG</div></div></div>';
    destHtml = toPage('<p>A</p>', meta);
    await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(ungroup(saved)).to.include('https://Example.com/Img.PNG');
  });

  it('falls back to a merge when the recorded base has extra fields', async () => {
    const base = await hashesOf('<p>A</p><p>B</p>');
    destHtml = toPage('<p>A</p><p>B local</p>', baseRow(`/org/site/apac/page.html|${base.join(',')}|junk`));
    await expectFirstMerge(await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>'), '<p>A</p><p>B global</p>');
  });

  it('reports an error when saving to a missing destination fails', async () => {
    destStatus = 404;
    saveOk = false;
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('error');
    expect(url.error).to.include(DEST);
  });

  it('reports an error when the save request is rejected', async () => {
    destStatus = 404;
    saveThrows = true;
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('error');
    expect(url.error).to.include(DEST);
  });

  it('never overwrites when the destination cannot be read', async () => {
    destStatus = 500;
    const url = await rollout(smartOverwriteCopy, '<p>A</p>');
    expect(url.status).to.equal('error');
    expect(url.error).to.include(DEST);
    expect(ungroup(saved)).to.be.undefined;
  });

  it('reports an error when the save fails', async () => {
    saveOk = false;
    destHtml = toPage('<p>A</p>');
    const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p>');
    expect(url.status).to.equal('error');
    expect(url.skipped).to.be.undefined;
  });

  it('does nothing on a site that no longer opts into smart overwrite', async () => {
    siteConfig = undefined;
    destHtml = toPage('<p>A</p>');
    const url = await rollout(smartOverwriteCopy, '<p>A2</p>');
    expect(url.status).to.equal('error');
    expect(ungroup(saved)).to.be.undefined;
  });

  it('does not change mergeCopy output', async () => {
    destHtml = toPage('<p>A</p><p>B local</p>');
    await rollout(mergeCopy, '<p>A</p><p>B</p>');
    expect(ungroup(saved)).to.include('da-diff-added');
    expect(ungroup(saved)).to.not.include('syncstate');
  });
  const optIn = () => {
    siteConfig = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'merge, overwrite, smart-overwrite' }] } };
  };
  const pageUrl = (sourceMain) => ({ source: '/org/site/page', destination: DEST, sourceContent: toPage(sourceMain) });
  const baseOf = async (main) => `/org/site/apac/page.html|${(await hashesOf(main)).join(',')}`;

  describe('outcome', () => {
    const withBase = async (main, baseMain) => toPage(main, baseRow(`/org/site/apac/page.html|${(await hashesOf(baseMain)).join(',')}`));

    it('reports a first run that differs as needing review', async () => {
      destHtml = toPage('<p>A</p><p>B local</p>');
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
      expect(url.outcome).to.equal('review');
    });

    it('keeps reporting review while the review is unresolved', async () => {
      destHtml = toPage('<p>A</p><p da-diff-added="">B local</p><da-diff-deleted><p>B global</p></da-diff-deleted>');
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
      expect(url.outcome).to.equal('review');
    });

    it('reports a page with nothing new upstream as unchanged', async () => {
      destHtml = await withBase('<p>A local</p><p>B</p>', '<p>A</p><p>B</p>');
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p>');
      expect(url.outcome).to.equal('unchanged');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('reports nothing when upstream changes are applied or a page is copied or kept', async () => {
      destHtml = await withBase('<p>A local</p><p>B</p>', '<p>A</p><p>B</p>');
      expect((await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>')).outcome).to.be.undefined;
      destHtml = toPage('<p>A</p>');
      expect((await rollout(smartOverwriteCopy, '<p>A</p>')).outcome).to.be.undefined;
      destStatus = 404;
      expect((await rollout(smartOverwriteCopy, '<p>A</p>')).outcome).to.be.undefined;
    });

    it('reports nothing once a stale review is cleared by upstream', async () => {
      destHtml = toPage('<p>A</p><p da-diff-added="">B local</p><da-diff-deleted><p>B global</p></da-diff-deleted>');
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B local</p>');
      expect(ungroup(saved)).to.not.include('da-diff');
      expect(url.outcome).to.be.undefined;
    });

    it('clears an earlier outcome, also when the next rollout fails', async () => {
      destHtml = await withBase('<p>A</p>', '<p>A</p>');
      const url = { source: '/org/site/page', destination: DEST, sourceContent: toPage('<p>A</p>') };
      await smartOverwriteCopy(url, 'Proj');
      expect(url.outcome).to.equal('unchanged');
      destStatus = 500;
      await smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('error');
      expect(url.outcome).to.be.undefined;
    });
  });

  describe('markInSync', () => {
    it('records the parent as the baseline without changing the page', async () => {
      optIn();
      destHtml = toPage('<p>A local</p><p>B</p>', '<div class="da-metadata"><div><div>label</div><div>Two  spaces</div></div></div>');
      const url = pageUrl('<p>A</p><p>B</p>');
      await engine.markInSync(url);
      expect(url).to.include({ status: 'success', sync: 'marked' });
      expect(ungroup(saved)).to.include('<main><div><p>A local</p><p>B</p></div></main>');
      expect(ungroup(saved)).to.include('<div>Two  spaces</div>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p><p>B</p>')));
      expect(versionLabels).to.deep.equal(['Sync point set']);
    });

    it('lets the next smart rollout apply only later parent edits', async () => {
      optIn();
      destHtml = toPage('<p>A local</p><p>B</p><p>C</p>');
      await engine.markInSync(pageUrl('<p>A</p><p>B</p><p>C</p>'));
      destHtml = saved;
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B</p><p>C2</p>');
      expect(ungroup(saved)).to.include('<p>A local</p><p>B</p><p>C2</p>');
      expect(ungroup(saved)).to.not.include('da-diff');
      expect(url.skipped).to.equal(0);
    });

    it('keeps an edit the author saved while the source was being checked', async () => {
      optIn();
      destReads = [toPage('<p>A local</p>'), toPage('<p>A local, edited</p>')];
      await engine.markInSync(pageUrl('<p>A</p>'));
      expect(ungroup(saved)).to.include('<p>A local, edited</p>');
      expect(ungroup(saved)).to.include('syncstate');
    });

    it('keeps a full document page as a full document', async () => {
      optIn();
      destHtml = '<!DOCTYPE html>\n<html lang="fr"><head><title>T</title></head><body><main><div><p>A local</p></div></main></body></html>';
      await engine.markInSync(pageUrl('<p>A</p>'));
      expect(saved.startsWith('<!DOCTYPE html>\n<html lang="fr"><head><title>T</title></head><body><main><div><p>A local</p></div></main>')).to.be.true;
      expect(ungroup(saved)).to.include('syncstate');
    });

    it('keeps head content when the html tag is omitted', async () => {
      optIn();
      destHtml = '<!doctype html><head><title>T</title></head><body><main><div><p>A local</p></div></main></body>';
      await engine.markInSync(pageUrl('<p>A</p>'));
      expect(ungroup(saved)).to.include('<title>T</title>');
      expect(saved.startsWith('<!DOCTYPE html>')).to.be.true;
    });

    it('keeps head content when the html and head tags are omitted', async () => {
      optIn();
      destHtml = '<title>Local title</title><body><main><div><p>A local</p></div></main></body>';
      await engine.markInSync(pageUrl('<p>A</p>'));
      expect(ungroup(saved)).to.include('<title>Local title</title>');
    });

    it('keeps everything else on the page exactly as authored', async () => {
      optIn();
      destHtml = '<body><header><p>H</p></header><main id="local"><div class="x"><p>A local</p></div></main><div class="da-metadata"><div><div>label</div><div><p>Keep</p></div></div></div><footer><p>F</p></footer></body>';
      await engine.markInSync(pageUrl('<p>A</p>'));
      const value = await hashesOf('<p>A</p>');
      expect(ungroup(saved)).to.equal(`<body><header><p>H</p></header><main id="local"><div class="x"><p>A local</p></div></main><div class="da-metadata"><div><div>label</div><div><p>Keep</p></div></div><div>${syncRow(value)}</div><div>${baseCell(value)}</div></div><footer><p>F</p></footer></body>`);
    });

    describe('smart rollouts into snapshot pages', () => {
      const SNAPSHOT = '/org/site/.snapshots/s1/apac/page.html';
      const toSnapshot = async (sourceContent) => {
        const url = { source: '/org/site/page', destination: SNAPSHOT, sourceContent };
        await engine.smartOverwriteCopy(url, 'Proj');
        return url;
      };

      it('review every difference, keep code as authored and keep the page sync point', async () => {
        optIn();
        destPath = SNAPSHOT;
        const base = await baseOf('<p>A</p><p>B</p>');
        const code = '<pre><code>const a = 1;\n  // note\nconst b = 2;</code></pre>';
        destHtml = toPage(`${code}<p>B local</p>`, baseRow(base));
        const url = await toSnapshot(toPage(`${code}<p>B global</p>`));
        expect(url.status).to.equal('success');
        expect(ungroup(saved)).to.include('<da-diff-deleted data-mdast="ignore"><p>B global</p></da-diff-deleted>');
        expect(ungroup(saved)).to.include(code);
        expect(ungroup(saved)).to.include(`<div>rolloutbase</div><div>${base}</div>`);
        expect(saved.match(/rolloutbase/g)).to.have.length(1);
      });

      it('keep the recorded upstream order exactly as stored', async () => {
        optIn();
        destPath = SNAPSHOT;
        const base = await baseOf('<p>A</p>');
        const order = '<div><div>rolloutorder</div><div>x&lt;img src=y&gt;</div></div>';
        destHtml = toPage('<p>A local</p>', baseRow(base).replace('</div></div></div>', `</div></div>${order}</div>`));
        await toSnapshot(toPage('<p>A2</p>'));
        expect(ungroup(saved)).to.include('<div>rolloutorder</div><div>x&lt;img src=y&gt;</div>');
        expect(ungroup(saved)).to.not.include('<img src=');
      });

      it('never copy the source page\'s recorded upstream order', async () => {
        optIn();
        destPath = SNAPSHOT;
        const base = await baseOf('<p>A</p>');
        destHtml = toPage('<p>A local</p>', baseRow(base));
        const order = '<div><div>rolloutorder</div><div>/org/site/page.html|abc</div></div>';
        await toSnapshot(toPage('<p>A2</p>', `<div class="da-metadata">${order}</div>`));
        expect(ungroup(saved)).to.not.include('rolloutorder');
      });

      it('keep the sync point and review decisions of an emptied snapshot page', async () => {
        optIn();
        destPath = SNAPSHOT;
        const base = await baseOf('<p>A</p>');
        const rejected = getDiffHash('<p>R</p>');
        destHtml = toPage('', rejectedRow(rejected, base));
        await toSnapshot('<body><main><div><p>A</p><p>R</p></div></main></body>');
        expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
        expect(ungroup(saved)).to.include(rejected);
        expect(ungroup(saved)).to.include(`<div>rolloutbase</div><div>${base}</div>`);
      });

      it('never merge against a sync point keyed to the snapshot path', async () => {
        optIn();
        destPath = SNAPSHOT;
        const stale = `${SNAPSHOT}|${(await hashesOf('<p>A</p>')).join(',')}`;
        destHtml = toPage('<p>A</p><p>L</p>', baseRow(stale));
        await toSnapshot(toPage('<p>A2</p>'));
        expect(ungroup(saved)).to.include('da-diff');
        expect(ungroup(saved)).to.include('<p da-diff-added="">L</p>');
      });

      it('carry the live page sync point into a new snapshot page without recording one', async () => {
        optIn();
        destPath = SNAPSHOT;
        destStatus = 404;
        await toSnapshot(toPage('<p>A</p>', baseRow('/org/site/page.html|0123456789ab')));
        expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
        expect(ungroup(saved)).to.include('<div>rolloutbase</div><div>/org/site/page.html|0123456789ab</div>');
        expect(ungroup(saved)).to.not.include(SNAPSHOT.toLowerCase());
      });
    });

    it('skips snapshot pages', async () => {
      optIn();
      const url = { source: '/org/site/.snapshots/s1/page.html', destination: '/org/site/.snapshots/s1/apac/page.html' };
      await engine.markInSync(url);
      expect(url.sync).to.equal('snapshot');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('replaces every stale baseline row with one', async () => {
      optIn();
      const stale = '<div><div>rolloutbase</div><div>stale</div></div>';
      destHtml = toPage('<p>A local</p><p>B</p>', `<div class="da-metadata">${stale}<div><div>label</div><div>L</div></div>${stale}</div>`);
      await engine.markInSync(pageUrl('<p>A</p><p>B</p>'));
      expect(saved.match(/rolloutbase/g)).to.have.length(1);
      expect(ungroup(saved)).to.include(baseCell(await hashesOf('<p>A</p><p>B</p>')));
      expect(saved.match(/syncstate/g)).to.have.length(1);
      expect(ungroup(saved)).to.include('<div><div>label</div><div>L</div></div>');
      destHtml = saved;
      const url = await rollout(smartOverwriteCopy, '<p>A</p><p>B2</p>');
      expect(ungroup(saved)).to.include('<p>A local</p><p>B2</p>');
      expect(ungroup(saved)).to.not.include('da-diff');
      expect(url.skipped).to.equal(0);
    });

    it('does not count a changed section wrapper as a local block', async () => {
      optIn();
      destHtml = '<body><main><div class="dark"><p>A</p></div></main></body>';
      const url = pageUrl('<p>A</p>');
      await engine.markInSync(url, { dryRun: true });
      expect(url).to.include({ sync: 'to-mark', differences: 0 });
    });

    it('counts repeated local blocks one for one in a dry run', async () => {
      optIn();
      destHtml = toPage('<p>A</p><p>A</p>');
      const url = pageUrl('<p>A</p>');
      await engine.markInSync(url, { dryRun: true });
      expect(url.differences).to.equal(1);
    });

    it('only counts in a dry run', async () => {
      optIn();
      destHtml = toPage('<p>A local</p><p>B</p>');
      const url = pageUrl('<p>A</p><p>B</p>');
      await engine.markInSync(url, { dryRun: true });
      expect(url).to.include({ status: 'success', sync: 'to-mark', differences: 1 });
      expect(ungroup(saved)).to.be.undefined;
      expect(versionSaves).to.equal(0);
    });

    [
      ['already has a baseline', async () => toPage('<p>A</p>', baseRow(await baseOf('<p>A</p>'))), 'in-sync'],
      ['has an unresolved review', async () => toPage('<p da-diff-added="">A</p><da-diff-deleted><p>B</p></da-diff-deleted>'), 'unresolved'],
      ['is empty', async () => toPage(''), 'missing'],
    ].forEach(([name, page, sync]) => {
      it(`skips a page that ${name}`, async () => {
        optIn();
        destHtml = await page();
        const url = pageUrl('<p>A2</p>');
        await engine.markInSync(url);
        expect(url).to.include({ status: 'success', sync });
        expect(ungroup(saved)).to.be.undefined;
      });
    });

    it('skips a missing page and a sheet', async () => {
      optIn();
      destStatus = 404;
      const missing = pageUrl('<p>A</p>');
      await engine.markInSync(missing);
      const sheet = { source: '/org/site/data.json', destination: '/org/site/apac/data.json' };
      await engine.markInSync(sheet);
      expect(missing.sync).to.equal('missing');
      expect(sheet.sync).to.equal('sheet');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('does nothing on a site that has not opted into smart overwrite', async () => {
      siteConfig = undefined;
      destHtml = toPage('<p>A</p>');
      const url = pageUrl('<p>A</p>');
      await engine.markInSync(url);
      expect(url.status).to.equal('error');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('marks a parent with content outside sections', async () => {
      optIn();
      destHtml = toPage('<p>A</p>');
      const url = { source: '/org/site/page', destination: DEST, sourceContent: '<body><main><p>Loose</p></main></body>' };
      await engine.markInSync(url);
      expect(url.sync).to.equal('marked');
      expect(ungroup(saved)).to.include('syncstate');
    });
  });

  describe('list item reviews', () => {
    const listPage = (items) => toPage(`<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`);

    it('report and keep an addition-only list review until it is resolved', async () => {
      optIn();
      destHtml = listPage(['A', 'B', 'Local']);
      const first = await rollout(smartOverwriteCopy, '<ul><li>A</li><li>B</li></ul>');
      expect(ungroup(saved)).to.include('<li><da-diff-added>Local</da-diff-added></li>');
      expect(first.outcome).to.equal('review');
      destHtml = saved;
      const second = await rollout(smartOverwriteCopy, '<ul><li>A2</li><li>B</li></ul>');
      expect(second.outcome).to.equal('review');
      expect(second.skipped).to.equal(0);
      expect(ungroup(saved)).to.include('A2');
      const doc = new DOMParser().parseFromString(saved, 'text/html');
      expect(doc.querySelectorAll('da-diff-added da-diff-added, [da-diff-added] da-diff-added')).to.have.length(0);
    });

    it('set no sync point on a page with an unresolved list review', async () => {
      optIn();
      destHtml = toPage('<ul><li>A</li><li><da-diff-added>Local</da-diff-added></li></ul>');
      const url = pageUrl('<ul><li>A</li></ul>');
      await engine.markInSync(url);
      expect(url.sync).to.equal('unresolved');
      expect(ungroup(saved)).to.be.undefined;
    });
  });

  describe('plain rollouts on opted-in sites', () => {
    const merge = (sourceMain) => {
      const url = pageUrl(sourceMain);
      return engine.mergeCopy(url, 'Proj', { recordBaseline: true }).then(() => url);
    };

    it('record the baseline with a merge review', async () => {
      optIn();
      destHtml = toPage('<p>A</p><p>B local</p>');
      await merge('<p>A</p><p>B global</p>');
      expect(ungroup(saved)).to.include('da-diff-added');
      const [section, a, b] = await hashesOf('<p>A</p><p>B global</p>');
      expect(ungroup(saved)).to.include(syncRow([section, a, '#g1'], `g1=${b}&gt;${b}`, [section, a, b]));
      expect(ungroup(saved)).to.include(baseCell([section, a, b]));
    });

    it('drop the recorded upstream order with the old sync point', async () => {
      optIn();
      const meta = '<div class="da-metadata"><div><div>rolloutbase</div><div>old</div></div><div><div>rolloutorder</div><div>old</div></div></div>';
      destHtml = toPage('<p>A</p><p>B local</p>', meta);
      await merge('<p>A</p><p>B global</p>');
      expect(ungroup(saved)).to.include('syncstate');
      expect(ungroup(saved)).to.not.include('rolloutorder');
    });

    it('drop the recorded upstream order with an overwrite, a sync point or a merge without a baseline', async () => {
      optIn();
      const meta = '<div class="da-metadata"><div><div>rolloutbase</div><div>old</div></div><div><div>rolloutorder</div><div>old</div></div></div>';
      const runs = [
        (url) => engine.overwriteCopy(url, 'Proj', { recordBaseline: true }),
        (url) => engine.markInSync(url),
        (url) => engine.mergeCopy(url, 'Proj', { recordBaseline: false }),
      ];
      await runs.reduce((done, run) => done.then(async () => {
        destHtml = toPage('<p>A</p><p>B local</p>', meta);
        saved = undefined;
        await run(pageUrl('<p>A</p><p>B global</p>'));
        expect(ungroup(saved)).to.not.include('rolloutorder');
      }), Promise.resolve());
    });

    it('record the baseline from the same source revision the merge used', async () => {
      optIn();
      destHtml = toPage('<p>A</p>');
      sourceReads = [toPage('<p>A</p>'), toPage('<p>B</p>')];
      const url = { source: '/org/site/live.html', destination: DEST };
      await engine.mergeCopy(url, 'Proj', { recordBaseline: true });
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
      expect(sourceReads).to.have.length(1);
    });

    it('write nothing when the source read is empty', async () => {
      optIn();
      destHtml = toPage('<p>A</p>');
      sourceReads = ['', toPage('<p>A</p>'), toPage('<p>B</p>')];
      const url = { source: '/org/site/live.html', destination: DEST };
      await engine.mergeCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('error');
      expect(ungroup(saved)).to.be.undefined;
      expect(sourceReads).to.have.length(2);
    });

    it('write nothing when the baseline on an unchanged page is already current', async () => {
      optIn();
      destHtml = toPage('<p>A</p>', baseRow(await baseOf('<p>A</p>')));
      await merge('<p>A</p>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
      expect(ungroup(saved)).to.include(baseCell(await hashesOf('<p>A</p>')));
      destHtml = saved;
      saved = undefined;
      const url = await merge('<p>A</p>');
      expect(url.status).to.equal('success');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('record the baseline on an unchanged page that has other metadata', async () => {
      optIn();
      destHtml = toPage('<p>A</p>', '<div class="da-metadata"><div><div>label</div><div>L</div></div></div>');
      await merge('<p>A</p>');
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.include('<div><div>label</div><div>L</div></div>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
      expect(versionSaves).to.equal(0);
    });

    it('record the baseline when a merge creates a missing page', async () => {
      optIn();
      destStatus = 404;
      await merge('<p>A</p>');
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
    });

    it('overwrite with a sync point when the source has content outside sections', async () => {
      optIn();
      destHtml = toPage('<p>A</p>');
      const sourceContent = '<body><main><p>Loose</p></main></body>';
      const url = { source: '/org/site/page', destination: DEST, sourceContent };
      await engine.overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(url).to.not.have.property('outcome');
      expect(flat(saved)).to.include('<main><div><p>Loose</p></div></main>');
      expect(ungroup(saved)).to.include('syncstate');
    });

    it('merge with a new sync point when the source has content outside sections', async () => {
      optIn();
      destHtml = toPage('<p>A</p>', baseRow(await baseOf('<p>Old</p>')));
      const url = { source: '/org/site/page', destination: DEST, sourceContent: '<body><main><div><p>A</p><p>B</p></div>Loose</main></body>' };
      await engine.mergeCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(url).to.not.have.property('outcome');
      expect(ungroup(saved)).to.include('da-diff');
      expect(ungroup(saved)).to.not.include(await baseOf('<p>Old</p>'));
      expect(ungroup(saved)).to.include('syncstate');
    });

    it('replace the old sync point on an unchanged page when the source has content outside sections', async () => {
      optIn();
      const main = '<div><p>A</p></div>Loose';
      destHtml = `<body><header></header><main>${main}</main>${baseRow(await baseOf('<p>Old</p>'))}<footer></footer></body>`;
      const url = { source: '/org/site/page', destination: DEST, sourceContent: `<body><main>${main}</main></body>` };
      await engine.mergeCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(url).to.not.have.property('outcome');
      expect(flat(saved)).to.include('<main><div><p>A</p><p>Loose</p></div></main>');
      expect(ungroup(saved)).to.not.include(await baseOf('<p>Old</p>'));
      expect(ungroup(saved)).to.include('syncstate');
      expect(versionSaves).to.equal(0);
    });

    it('fail without writing when hashing the sync point fails', async () => {
      optIn();
      destHtml = toPage('<p>B</p>');
      const hash = sinon.stub(globalThis, 'objectHash').throws(new Error('Hashing failed'));
      const merged = pageUrl('<p>B</p>');
      await engine.mergeCopy(merged, 'Proj', { recordBaseline: true });
      const overwritten = pageUrl('<p>B</p>');
      await engine.overwriteCopy(overwritten, 'Proj', { recordBaseline: true });
      hash.restore();
      [merged, overwritten].forEach((url) => {
        expect(url.status).to.equal('error');
        expect(url).to.not.have.property('outcome');
      });
      expect(ungroup(saved)).to.be.undefined;
    });

    it('keep the exact source on an overwrite without the opt-in', async () => {
      siteConfig = undefined;
      destHtml = toPage('<p>A</p>');
      const url = pageUrl('<p>B</p>');
      await engine.overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(flat(saved)).to.equal(toPage('<p>B</p>'));
    });

    it('save the source page in the editor form on an overwrite and only add the baseline', async () => {
      optIn();
      destHtml = toPage('<p>Old</p>');
      const sourceContent = '<body><header><p>H</p></header><main id="custom"><div><p>A</p></div></main><div class="da-metadata"><div><div>label</div><div>L</div></div><div><div>rejectedhashes</div><div>abc</div></div></div><footer></footer></body>';
      const url = { source: '/org/site/page', destination: DEST, sourceContent };
      await engine.overwriteCopy(url, 'Proj', { recordBaseline: true });
      const value = await hashesOf('<p>A</p>');
      expect(flat(saved)).to.equal(`<body><header></header><main><div><p>A</p></div></main><div class="da-metadata"><div><div>label</div><div>L</div></div><div>${syncRow(value)}</div><div>${baseCell(value)}</div></div><footer></footer></body>`);
    });

    it('write to the exact destination path', async () => {
      optIn();
      const destination = '/org/site/a.html/page.html';
      await engine.overwriteCopy({ source: '/org/site/page', destination, sourceContent: toPage('<p>A</p>') }, 'Proj', { recordBaseline: true });
      expect(postedTo).to.deep.equal(['https://admin.da.live/source/org/site/a.html/page.html']);
    });

    it('overwrite like a site without the opt-in when the site config cannot be read', async () => {
      optIn();
      siteConfigStatus = 500;
      destHtml = toPage('<p>A</p>');
      const url = pageUrl('<p>B</p>');
      await engine.overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(url).to.not.have.property('outcome');
      expect(flat(saved)).to.equal(toPage('<p>B</p>'));
    });

    it('accept a synchronous config loader, and overwrite plainly when it throws', async () => {
      destHtml = toPage('<p>A</p>');
      const overwriteWith = async (loadConfig) => {
        saved = undefined;
        const sync = createCopy({ fetch: (u, o) => globalThis.fetch(u, o), daOrigin: 'https://admin.da.live', loadConfig });
        const url = pageUrl('<p>B</p>');
        await sync.overwriteCopy(url, 'Proj', { recordBaseline: true });
        return url;
      };
      const optedIn = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'smart-overwrite' }] } };
      expect((await overwriteWith(() => optedIn)).status).to.equal('success');
      expect(ungroup(saved)).to.include('syncstate');
      expect((await overwriteWith(() => { throw new Error('Config failed'); })).status).to.equal('success');
      expect(flat(saved)).to.equal(toPage('<p>B</p>'));
    });

    it('fail a merge without writing when the site config cannot be read', async () => {
      optIn();
      siteConfigStatus = 500;
      destHtml = toPage('<p>A</p>');
      const url = pageUrl('<p>B</p>');
      await engine.mergeCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('error');
      expect(ungroup(saved)).to.be.undefined;
    });

    it('clear an obsolete review even when the content now matches', async () => {
      optIn();
      destHtml = toPage('<p da-diff-added="">A</p><da-diff-deleted><p>Old</p></da-diff-deleted>', baseRow(await baseOf('<p>Old</p>')));
      await merge('<p>A</p>');
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.not.include('da-diff');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
    });

    it('replace a stale baseline when the source has content outside sections', async () => {
      optIn();
      destHtml = toPage('<p>A</p><p>B</p>', baseRow(await baseOf('<p>A</p><p>B</p>')));
      const sourceContent = '<body><main>loose<div><p>A</p><p>B2</p></div></main></body>';
      await engine.mergeCopy({ source: '/org/site/page', destination: DEST, sourceContent }, 'Proj', { recordBaseline: true });
      expect(ungroup(saved)).to.include('da-diff');
      expect(ungroup(saved)).to.not.include(await baseOf('<p>A</p><p>B</p>'));
      expect(ungroup(saved)).to.include('syncstate');
    });

    it('keep code whitespace so later upstream code edits apply', async () => {
      optIn();
      const code = (text) => `<pre><code>${text}</code></pre>`;
      destHtml = toPage(`<h1>H local</h1>${code('npm i\nnpm test')}`);
      await merge(`<h1>H</h1>${code('npm i\nnpm test')}`);
      expect(ungroup(saved)).to.include(code('npm i\nnpm test'));
      destHtml = keepLocal(saved);
      const url = await rollout(smartOverwriteCopy, `<h1>H</h1>${code('npm ci\nnpm test')}`);
      expect(ungroup(saved)).to.include(code('npm ci\nnpm test'));
      expect(url.skipped).to.equal(0);
    });

    it('surface whitespace-only local code differences on an unchanged page', async () => {
      optIn();
      destHtml = toPage('<pre><code>print("a  b")</code></pre>');
      await merge('<pre><code>print("a b")</code></pre>');
      expect(ungroup(saved)).to.include('<pre da-diff-added=""><code>print("a  b")</code></pre>');
      expect(ungroup(saved)).to.include('da-diff');
    });

    it('clear an obsolete review on a page without metadata', async () => {
      optIn();
      destHtml = toPage('<p da-diff-added="">A</p><da-diff-deleted><p>Old</p></da-diff-deleted>');
      await merge('<p>A</p>');
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.not.include('da-diff');
    });

    it('record the baseline with an overwrite', async () => {
      optIn();
      destHtml = toPage('<p>A local</p>');
      const url = pageUrl('<p>A</p>');
      await engine.overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
    });

    it('record the baseline on an unchanged page without a new version', async () => {
      optIn();
      destHtml = toPage('<p>A</p>');
      const url = await merge('<p>A</p>');
      expect(url.status).to.equal('success');
      expect(ungroup(saved)).to.include('<main><div><p>A</p></div></main>');
      expect(ungroup(saved)).to.include(syncRow(await hashesOf('<p>A</p>')));
      expect(versionSaves).to.equal(0);
    });

    it('keep a change rejected in a plain merge out of the next smart rollout', async () => {
      optIn();
      destHtml = toPage('<p>A</p><p>B</p>', baseRow(await baseOf('<p>A</p><p>B</p>')));
      await merge('<p>A</p><p>B global</p>');
      destHtml = keepLocal(saved);
      saved = undefined;
      await rollout(smartOverwriteCopy, '<p>A</p><p>B global</p>');
      expect(ungroup(saved)).to.be.undefined;
      const url = await rollout(smartOverwriteCopy, '<p>A2</p><p>B global</p>');
      expect(ungroup(saved)).to.include('<p>A2</p><p>B</p>');
      expect(url.skipped).to.equal(0);
    });

    it('do not record a baseline on a site that has not opted in', async () => {
      siteConfig = undefined;
      destHtml = toPage('<p>A</p><p>B local</p>');
      await merge('<p>A</p><p>B</p>');
      expect(ungroup(saved)).to.include('da-diff-added');
      expect(ungroup(saved)).to.not.include('syncstate');
    });

    it('do not record a baseline without the rollout flag', async () => {
      optIn();
      destHtml = toPage('<p>A</p><p>B local</p>');
      await rollout(mergeCopy, '<p>A</p><p>B</p>');
      expect(ungroup(saved)).to.include('da-diff-added');
      expect(ungroup(saved)).to.not.include('syncstate');
    });
  });
});
