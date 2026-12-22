import { expect } from '@esm-bundle/chai';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';
import { installFetch, restoreFetch } from '../mocks/fetch.js';
import {
  EDITOR, compileEditorPathRules, getConfiguredEditor, getEditorName, parseEditorPathRule,
  toEditorName,
} from '../../../nx2/utils/editor-path.js';

// fetchDaConfigs caches configs per org/site, so every test uses a fresh pair.
let counter = 0;
const uniq = (label) => {
  counter += 1;
  return `editor-path-${label}-${counter}`;
};

const sheet = (data) => JSON.stringify({ ':type': 'sheet', data });
const rule = (value) => ({ key: 'editor.path', value });

describe('getConfiguredEditor', () => {
  it('returns the editor of the longest matching prefix', () => {
    const confs = ['/org/site=/edit#', '/org/site/forms=/form#'];
    expect(getConfiguredEditor('/org/site/forms/doc', confs)).to.equal('/form#');
    expect(getConfiguredEditor('/org/site/docs/doc', confs)).to.equal('/edit#');
  });

  it('returns the default editor when no prefix matches', () => {
    expect(getConfiguredEditor('/org/other/doc', ['/org/site=/form#'], '/edit#')).to.equal('/edit#');
    expect(getConfiguredEditor('/org/site/doc', undefined, '/edit#')).to.equal('/edit#');
  });

  it('keeps the legacy literal prefix match and the first rule on a tie', () => {
    expect(getConfiguredEditor('/org/site/formsx/doc', ['/org/site/forms=/form#'])).to.equal('/form#');
    expect(getConfiguredEditor('/org/site/doc', ['/org/site=/a#', '/org/site=/b#'])).to.equal('/a#');
  });

  it('returns only the editor URL of a rule with an icon and label', () => {
    expect(getConfiguredEditor('/org/site/doc', ['/org/site=/form#|/icons/a.svg#x|Product'])).to.equal('/form#');
  });

  it('returns the default editor when the winning rule has no editor', () => {
    expect(getConfiguredEditor('/org/site/doc', ['/org/site=|/icons/a.svg#x'], '/edit#')).to.equal('/edit#');
  });
});

describe('parseEditorPathRule', () => {
  it('parses the pattern, editor, icon and label', () => {
    expect(parseEditorPathRule(' /org/site/** = https://x.com/e#?a=b | /i.svg#s | A | B ')).to.deep.equal({
      pattern: '/org/site/**', editor: 'https://x.com/e#?a=b', icon: '/i.svg#s', label: 'A | B',
    });
  });

  it('leaves missing fields undefined', () => {
    expect(parseEditorPathRule('/org=/form#')).to.deep.equal({
      pattern: '/org', editor: '/form#', icon: undefined, label: undefined,
    });
    expect(parseEditorPathRule('/org=/form#||Label')).to.include({ icon: undefined, label: 'Label' });
  });

  it('returns undefined for a value without "="', () => {
    expect(parseEditorPathRule('/org/site')).to.equal(undefined);
    expect(parseEditorPathRule(undefined)).to.equal(undefined);
  });
});

describe('compileEditorPathRules', () => {
  const editorOf = (confs, path) => compileEditorPathRules(confs)(path)?.editor;

  it('matches * within one segment and the end of the pattern as a prefix', () => {
    const confs = ['/o/*/log=/form#'];
    ['/o/s/log', '/o/s/log.html', '/o/s/logbook', '/o/s/log/doc'].forEach((path) => {
      expect(editorOf(confs, path), path).to.equal('/form#');
    });
    expect(editorOf(confs, '/o/a/b/log.html')).to.equal(undefined);
    const contact = ['/o/s/forms/contact*=/form#'];
    expect(editorOf(contact, '/o/s/forms/contact')).to.equal('/form#');
    expect(editorOf(contact, '/o/s/forms/contact-us/doc')).to.equal('/form#');
    expect(editorOf(contact, '/o/s/forms/info')).to.equal(undefined);
  });

  it('requires at least one more segment for a trailing /*', () => {
    const confs = ['/o/s/forms/*=/form#'];
    expect(editorOf(confs, '/o/s/forms/doc')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/forms/a/doc')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/forms')).to.equal(undefined);
    expect(editorOf(confs, '/o/s/forms/')).to.equal(undefined);
  });

  it('matches zero or more segments with ** and keeps a trailing /** segment-aware', () => {
    const confs = ['/o/s/forms/**=/form#'];
    expect(editorOf(confs, '/o/s/forms')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/forms/a/b/doc')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/formsx')).to.equal(undefined);
    const mid = ['/o/**/forms/*=/form#'];
    expect(editorOf(mid, '/o/forms/doc')).to.equal('/form#');
    expect(editorOf(mid, '/o/a/b/forms/doc')).to.equal('/form#');
    expect(editorOf(mid, '/o/a/forms')).to.equal(undefined);
  });

  it('treats a trailing slash of a wildcard pattern like one of a literal prefix', () => {
    const confs = ['/o/*/log/=/form#'];
    expect(editorOf(confs, '/o/s/log/doc')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/log.html')).to.equal(undefined);
    expect(editorOf(confs, '/o/s/log')).to.equal(undefined);
    const forms = ['/o/s/forms/**/=/form#'];
    expect(editorOf(forms, '/o/s/forms/a/doc')).to.equal('/form#');
    expect(editorOf(forms, '/o/s/forms')).to.equal(undefined);
    expect(editorOf(['/o/s/forms/**//=/form#'], '/o/s/forms/doc')).to.equal('/form#');
  });

  it('counts a trailing slash of a wildcard pattern as a literal character', () => {
    expect(editorOf(['/o/s/forms=/x#', '/o/s/forms/**/=/y#'], '/o/s/forms/doc')).to.equal('/y#');
    expect(editorOf(['/o/s/forms/**/=/x#', '/o/s/forms/=/y#'], '/o/s/forms/doc')).to.equal('/y#');
  });

  it('keeps the trailing slash of a literal prefix', () => {
    const confs = ['/o/s/forms/=/form#'];
    expect(editorOf(confs, '/o/s/forms/doc')).to.equal('/form#');
    expect(editorOf(confs, '/o/s/formsx/doc')).to.equal(undefined);
    expect(editorOf(confs, '/o/s/forms')).to.equal(undefined);
  });

  it('treats ** inside a segment as *', () => {
    expect(editorOf(['/org/a**b=/form#'], '/org/axyb')).to.equal('/form#');
    expect(editorOf(['/org/a**b=/form#'], '/org/ax/yb')).to.equal(undefined);
  });

  it('matches regex characters in patterns literally', () => {
    const confs = ['/org/site/(a|b).+/*=/form#'];
    expect(editorOf(confs, '/org/site/(a|b).+/doc')).to.equal('/form#');
    expect(editorOf(confs, '/org/site/a/doc')).to.equal(undefined);
    expect(editorOf(['/org/s.te/*=/form#'], '/org/site/doc')).to.equal(undefined);
  });

  it('picks the most specific rule regardless of order', () => {
    const confs = [
      '/org/site/**=/a#',
      '/org/site=/b#',
      '/org/site/*/forms/**=/c#',
      '/org/site/en/forms/**=/d#',
      '/org/site/en/forms/*=/e#',
      '/org/site/en/forms/contact*=/f#',
      '/org/site/en/forms/contact-us=/g#',
    ];
    const resolve = compileEditorPathRules(confs);
    expect(resolve('/org/site/de/doc').editor).to.equal('/b#');
    expect(resolve('/org/site/de/forms/a/doc').editor).to.equal('/c#');
    expect(resolve('/org/site/en/forms').editor).to.equal('/d#');
    expect(resolve('/org/site/en/forms/a/doc').editor).to.equal('/e#');
    expect(resolve('/org/site/en/forms/doc').editor).to.equal('/e#');
    expect(resolve('/org/site/en/forms/contact-form').editor).to.equal('/f#');
    expect(resolve('/org/site/en/forms/contact-us').editor).to.equal('/g#');
  });

  it('prefers fewer ** and then fewer * at equal literal length', () => {
    const resolve = compileEditorPathRules(['/o/**/a/**=/x#', '/o/*/a/**=/y#']);
    expect(resolve('/o/s/a/doc').editor).to.equal('/y#');
    expect(compileEditorPathRules(['/o/*x*/a=/x#', '/o/*x/a=/y#'])('/o/zx/a').editor).to.equal('/y#');
  });

  it('prefers a longer literal part over fewer wildcards', () => {
    const resolve = compileEditorPathRules(['/o/*/a/**=/x#', '/o/*/a/*=/y#']);
    expect(resolve('/o/s/a/doc').editor).to.equal('/y#');
  });

  it('returns the winning rule with its pattern, icon and label', () => {
    const resolve = compileEditorPathRules(['/org/site/products/**=/form#|/icons/p.svg#product|Product']);
    expect(resolve('/org/site/products/shoe')).to.deep.equal({
      pattern: '/org/site/products/**', editor: '/form#', icon: '/icons/p.svg#product', label: 'Product',
    });
    expect(resolve('/org/site/docs/a')).to.equal(undefined);
    expect(resolve(undefined)).to.equal(undefined);
  });

  it('ignores invalid rule values and missing configs', () => {
    expect(compileEditorPathRules(['/org/site', null, '/org=/edit#'])('/org/site/doc').editor).to.equal('/edit#');
    expect(compileEditorPathRules(undefined)('/org/site')).to.equal(undefined);
  });
});

describe('toEditorName', () => {
  it('returns the editor name of a relative or absolute editor URL', () => {
    expect(toEditorName('/form#')).to.equal(EDITOR.FORM);
    expect(toEditorName('https://da.live/form#')).to.equal(EDITOR.FORM);
    expect(toEditorName('/sheet#')).to.equal(EDITOR.SHEET);
  });

  it('returns undefined for an unknown or missing editor', () => {
    expect(toEditorName('/formy#')).to.equal(undefined);
    expect(toEditorName('https://example.com/custom#')).to.equal(undefined);
    expect(toEditorName(undefined)).to.equal(undefined);
  });
});

describe('getEditorName', () => {
  let org;
  let site;

  const serveConfigs = ({ orgRows = [], siteRows = [], status = 200 }) => {
    installFetch();
    window.fetch = async (url) => {
      const u = url.toString();
      if (u.includes(`${HLX_ADMIN}/ping/`)) return new Response('', { status: 200 });
      if (status !== 200) return new Response('', { status });
      return new Response(sheet(u.includes(`/${org}/${site}`) ? siteRows : orgRows), { status: 200 });
    };
  };

  beforeEach(() => {
    org = uniq('org');
    site = uniq('site');
  });

  afterEach(() => restoreFetch());

  it('returns the editor of the matching editor.path rule', async () => {
    serveConfigs({
      siteRows: [rule(`/${org}/${site}=/canvas#`), rule(`/${org}/${site}/forms=https://example.com/form#`)],
    });
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(EDITOR.FORM);
    expect(await getEditorName({ org, site, path: '/forms/doc' })).to.equal(EDITOR.FORM);
    expect(await getEditorName({ org, site, path: 'docs/doc' })).to.equal(EDITOR.CANVAS);
  });

  it('uses the org rule when the site has no rule', async () => {
    serveConfigs({ orgRows: [rule(`/${org}/${site}/forms=/form#`)] });
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(EDITOR.FORM);
  });

  it('prefers the site rule over an org rule with the same prefix', async () => {
    serveConfigs({
      orgRows: [rule(`/${org}/${site}/forms=/form#`)],
      siteRows: [rule(`/${org}/${site}/forms=/edit#`)],
    });
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(EDITOR.EDIT);
  });

  it('returns undefined when no rule matches a known editor', async () => {
    serveConfigs({ siteRows: [rule(`/${org}/${site}/apps=https://example.com/custom#`)] });
    expect(await getEditorName({ org, site, path: 'apps/doc' })).to.equal(undefined);
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(undefined);
  });

  it('reads only the site config on Helix 6', async () => {
    installFetch();
    window.fetch = async (url) => {
      const u = url.toString();
      if (u.includes(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { status: 200, headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (u.includes(`/${org}/sites/${site}/config/editor/da.json`)) {
        return new Response(JSON.stringify({ data: [rule(`/${org}/${site}/forms=/form#`)] }), { status: 200 });
      }
      return new Response(sheet([rule(`/${org}/${site}/apps=/form#`)]), { status: 200 });
    };
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(EDITOR.FORM);
    expect(await getEditorName({ org, site, path: 'apps/doc' })).to.equal(undefined);
  });

  it('returns undefined when the configs fail to load', async () => {
    serveConfigs({ status: 404 });
    expect(await getEditorName({ org, site, path: 'forms/doc' })).to.equal(undefined);
  });
});
