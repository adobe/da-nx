import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setImsDetails } from '../../../nx/utils/daFetch.js';
import '../../../nx/blocks/loc/project/views/translate.js';
import { MAX_CONCURRENT_READS } from '../../../nx/blocks/loc/project/index.js';

describe('project translate getSourceContent DNT path', () => {
  let originalFetch;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    globalThis.fetch = sinon.stub().resolves({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '<p>hello</p>',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  const setup = (urls) => {
    const el = document.createElement('nx-loc-translate');
    const addDnt = sinon.stub().callsFake(async (text) => `dnt:${text}`);
    el.urls = urls;
    el._service = { dnt: { addDnt } };
    el.getSiteConfig = async () => ({ dnt: { data: [] } });
    return { el, addDnt };
  };

  it('passes the language-agnostic basePath and file type to addDnt', async () => {
    const { el, addDnt } = setup([
      { srcPath: '/org/site/en/products/prices.json', basePath: '/products/prices.json' },
    ]);

    const ok = await el.getSourceContent();

    expect(ok).to.be.true;
    expect(addDnt.calledOnce).to.be.true;
    expect(addDnt.firstCall.args[1]).to.deep.equal({ dnt: { data: [] } });
    expect(addDnt.firstCall.args[2]).to.deep.equal({
      fileType: 'json',
      path: '/products/prices.json',
    });
    expect(el.urls[0].content).to.equal('dnt:<p>hello</p>');
  });

  it('passes each document its own path', async () => {
    const { el, addDnt } = setup([
      { srcPath: '/org/site/en/a.json', basePath: '/a.json' },
      { srcPath: '/org/site/en/b.html', basePath: '/b.html' },
    ]);

    await el.getSourceContent();

    const opts = addDnt.args.map((args) => args[2]).sort((x, y) => x.path.localeCompare(y.path));
    expect(opts).to.deep.equal([
      { fileType: 'json', path: '/a.json' },
      { fileType: 'html', path: '/b.html' },
    ]);
  });

  it('marks a document whose DNT fails and keeps the others', async () => {
    const { el, addDnt } = setup([
      { srcPath: '/org/site/en/a.json', basePath: '/a.json' },
      { srcPath: '/org/site/en/b.html', basePath: '/b.html' },
    ]);
    addDnt.callsFake(async (text, config, { fileType }) => {
      if (fileType === 'json') throw new Error('Structured content needs its schema to be translated.');
      return `dnt:${text}`;
    });

    const ok = await el.getSourceContent();

    expect(ok).to.equal(false);
    expect(el.urls[0].error).to.equal('Structured content needs its schema to be translated.');
    expect(el.urls[1].error).to.equal(undefined);
    expect(el.urls[1].content).to.equal('dnt:<p>hello</p>');
  });

  it('reads at most MAX_CONCURRENT_READS documents at a time', async () => {
    let active = 0;
    let most = 0;
    globalThis.fetch = sinon.stub().callsFake(async (url) => {
      if (`${url}`.includes('/source/')) {
        active += 1;
        most = Math.max(most, active);
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        active -= 1;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => '<p>hello</p>',
      };
    });
    const urls = Array.from({ length: 25 }, (_, i) => ({
      srcPath: `/org/site/en/page-${i}.html`, basePath: `/page-${i}.html`,
    }));
    const { el } = setup(urls);

    const ok = await el.getSourceContent();

    expect(ok).to.equal(true);
    expect(el.urls.every(({ content }) => content === 'dnt:<p>hello</p>')).to.equal(true);
    expect(most).to.equal(MAX_CONCURRENT_READS);
  });
});
