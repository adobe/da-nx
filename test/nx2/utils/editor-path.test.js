import { expect } from '@esm-bundle/chai';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';
import { installFetch, restoreFetch } from '../mocks/fetch.js';
import {
  EDITOR, getConfiguredEditor, getEditorName, toEditorName,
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
