import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import loadQuickEdit, { claimBootstrap } from '../../../../../nx/public/plugins/quick-edit/quick-edit.js';
import {
  prepare, prepareDetached, getReloadEditable, createReload, getUtilHrefs, importLib,
  getReloadPipeline, loadInitialPage,
} from '../../../../../nx/public/plugins/quick-edit/quick-edit-init.js';
import { MESSAGE_TYPES } from '../../../../../nx/utils/message-types.js';

const query = (value) => `?quick-edit=${encodeURIComponent(value)}`;
const payloadOf = (search) => prepare(document.createElement('body'), search);

describe('prepare', () => {
  it('does nothing without the quick-edit param', () => {
    const body = document.createElement('body');
    expect(prepare(body, '?foo=bar')).to.equal(null);
    expect(body.classList.contains('quick-edit')).to.equal(false);
  });

  it('marks the body for quick-edit', () => {
    const body = document.createElement('body');
    prepare(body, '?quick-edit=on');
    expect(body.classList.contains('quick-edit')).to.equal(true);
  });

  it('defaults to an empty payload', () => {
    expect(payloadOf('?quick-edit=on')).to.deep.equal({});
    expect(payloadOf(query('{}'))).to.deep.equal({});
    expect(payloadOf(query('not json'))).to.deep.equal({});
    expect(payloadOf(query('null'))).to.deep.equal({});
  });

  it('keeps payload fields and unwraps detail', () => {
    expect(payloadOf(query('{"config":{"a":1}}')))
      .to.deep.equal({ config: { a: 1 } });
    expect(payloadOf(query('{"detail":{"config":{"canWrite":true}}}')))
      .to.deep.equal({ config: { canWrite: true } });
  });
});

describe('getUtilHrefs', () => {
  const origin = 'https://main--site--org.aem.page';
  const docWith = (...srcs) => {
    const doc = document.implementation.createHTMLDocument();
    doc.head.innerHTML = srcs.map((src) => `<script type="module" src="${src}"></script>`).join('');
    return doc;
  };

  it('reuses the URLs the page loads, including subfolder and query', () => {
    const doc = docWith(`${origin}/nx2/scripts/aem.js?v=2`, `${origin}/nx2/scripts/scripts.js?v=2`);
    expect(getUtilHrefs({ doc, origin })).to.deep.equal({
      aemHref: `${origin}/nx2/scripts/aem.js?v=2`,
      fallbackHref: undefined,
      scriptsHref: `${origin}/nx2/scripts/scripts.js?v=2`,
    });
  });

  it('uses lib-franklin.js from the head of projects from before aem.js', () => {
    const doc = docWith(`${origin}/scripts/lib-franklin.js`, `${origin}/scripts/scripts.js`);
    expect(getUtilHrefs({ doc, origin })).to.deep.equal({
      aemHref: `${origin}/scripts/lib-franklin.js`,
      fallbackHref: undefined,
      scriptsHref: `${origin}/scripts/scripts.js`,
    });
  });

  it('prefers aem.js when the head loads both libraries', () => {
    const doc = docWith(
      `${origin}/scripts/lib-franklin.js`,
      `${origin}/scripts/aem.js`,
      `${origin}/scripts/scripts.js`,
    );
    expect(getUtilHrefs({ doc, origin }).aemHref).to.equal(`${origin}/scripts/aem.js`);
  });

  it('tries aem.js, then lib-franklin.js, next to scripts.js when the page loads neither', () => {
    const doc = docWith(`${origin}/org/site/scripts/scripts.js`);
    expect(getUtilHrefs({ doc, origin })).to.deep.equal({
      aemHref: `${origin}/org/site/scripts/aem.js`,
      fallbackHref: `${origin}/org/site/scripts/lib-franklin.js`,
      scriptsHref: `${origin}/org/site/scripts/scripts.js`,
    });
  });

  it('falls back to the root scripts folder without a matching script', () => {
    const doc = docWith(
      `${origin}/scripts/myscripts.js`,
      `${origin}/loader.js?entry=/scripts/scripts.js`,
      'https://[invalid',
    );
    expect(getUtilHrefs({ doc, origin })).to.deep.equal({
      aemHref: `${origin}/scripts/aem.js`,
      fallbackHref: `${origin}/scripts/lib-franklin.js`,
      scriptsHref: `${origin}/scripts/scripts.js`,
    });
  });

  it('ignores scripts from other origins', () => {
    const doc = docWith('https://attacker.example/x/scripts.js');
    expect(getUtilHrefs({ doc, origin }).scriptsHref).to.equal(`${origin}/scripts/scripts.js`);
  });

  it('reads the real head even when body content clobbers document.head', () => {
    const { origin: pageOrigin } = window.location;
    const script = Object.assign(document.createElement('script'), {
      type: 'text/plain',
      src: `${pageOrigin}/site/scripts/scripts.js`,
    });
    const form = Object.assign(document.createElement('form'), { name: 'head' });
    form.innerHTML = `<script src="${pageOrigin}/upload/scripts.js"></script>`;
    document.querySelector('head').append(script);
    document.body.append(form);
    try {
      expect(document.head).to.equal(form);
      expect(getUtilHrefs({ doc: document, origin: pageOrigin }).scriptsHref)
        .to.equal(`${pageOrigin}/site/scripts/scripts.js`);
    } finally {
      script.remove();
      form.remove();
    }
  });
});

describe('importLib', () => {
  const moduleHref = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
  const missingHref = `${window.location.origin}/missing-quick-edit-lib.js`;

  it('uses aem.js without importing the fallback', async () => {
    const lib = await importLib({
      aemHref: moduleHref('export const lib = "aem";'),
      fallbackHref: moduleHref('globalThis.qeFallbackRan = true; export const lib = "franklin";'),
    });
    expect(lib.lib).to.equal('aem');
    expect(globalThis.qeFallbackRan).to.equal(undefined);
  });

  it('imports lib-franklin.js when aem.js fails to load', async () => {
    const lib = await importLib({
      aemHref: missingHref,
      fallbackHref: moduleHref('export const lib = "franklin";'),
    });
    expect(lib.lib).to.equal('franklin');
  });

  it('rethrows the aem.js error without a fallback', async () => {
    const error = await importLib({ aemHref: missingHref }).catch((e) => e);
    expect(error).to.be.instanceOf(TypeError);
  });
});

describe('prepareDetached', () => {
  it('wraps an element in a section inside a detached main', () => {
    const el = document.createElement('p');
    const main = prepareDetached(el);
    expect(main.tagName).to.equal('MAIN');
    expect(main.isConnected).to.equal(false);
    expect(el.parentElement.parentElement).to.equal(main);
  });

  it('puts a section directly into the detached main', () => {
    const section = document.createElement('div');
    expect(prepareDetached(section, { isSection: true })).to.equal(section.parentElement);
  });
});

describe('loadInitialPage', () => {
  let clock;
  let originalClass;

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    originalClass = document.body.className;
    document.body.classList.remove('appear');
  });

  afterEach(() => {
    document.body.className = originalClass;
    sinon.restore();
    clock.restore();
  });

  it('waits 1000ms before calling the exported loader and awaits its completion', async () => {
    const calls = [];
    const loadPage = sinon.stub().callsFake(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      calls.push('loaded');
    });
    const pending = loadInitialPage({ utils: { loadPage } }).then(() => calls.push('finished'));
    await clock.tickAsync(999);
    expect(loadPage.called).to.equal(false);
    await clock.tickAsync(1);
    expect(loadPage.calledOnce).to.equal(true);
    expect(calls).to.deep.equal([]);
    await clock.tickAsync(50);
    await pending;
    expect(calls).to.deep.equal(['loaded', 'finished']);
  });

  it('returns without waiting or loading when appear is already present', async () => {
    const loadPage = sinon.spy();
    document.body.classList.add('appear');
    const pending = loadInitialPage({ utils: { loadPage } });
    await clock.tickAsync(0);
    expect(clock.countTimers()).to.equal(0);
    await pending;
    expect(loadPage.called).to.equal(false);
  });

  it('skips loading when appear is added during the wait', async () => {
    const loadPage = sinon.spy();
    const pending = loadInitialPage({ utils: { loadPage } });
    await clock.tickAsync(999);
    document.body.classList.add('appear');
    await clock.tickAsync(1);
    await pending;
    expect(loadPage.called).to.equal(false);
  });

  it('prefers the exported loader over compat even with a partial reload pipeline', async () => {
    const loadPage = sinon.spy();
    const compatLoadPage = sinon.spy();
    const utils = { loadPage, reloadEditable: sinon.spy() };
    const pending = loadInitialPage({ utils, compat: { loadPage: compatLoadPage } });
    await clock.tickAsync(1000);
    await pending;
    expect(loadPage.calledOnce).to.equal(true);
    expect(compatLoadPage.called).to.equal(false);
    expect(utils.reloadEditable.called).to.equal(false);
  });

  it('uses the private compat loader even when partial reloading is available', async () => {
    const loadPage = sinon.spy();
    const compat = { loadPage, decorateMain: sinon.spy(), loadBlocks: sinon.spy() };
    const pending = loadInitialPage({ utils: { loadPage: true }, compat });
    await clock.tickAsync(1000);
    await pending;
    expect(loadPage.calledOnce).to.equal(true);
    expect(compat.decorateMain.called).to.equal(false);
    expect(compat.loadBlocks.called).to.equal(false);
    expect(getReloadPipeline({ utils: {}, compat }).reloadEditable).to.be.a('function');
  });

  it('warns when the page is hidden and no loader is accessible', async () => {
    const warn = sinon.stub(console, 'warn');
    const pending = loadInitialPage({ utils: {} });
    await clock.tickAsync(1000);
    await pending;
    expect(warn.calledOnceWithExactly('[quick-edit] page has not appeared and loadPage is unavailable.'))
      .to.equal(true);
  });

  ['throws', 'rejects'].forEach((failure) => {
    it(`logs the error and continues initialization when the loader ${failure}`, async () => {
      const error = new Error('page load failed');
      const warn = sinon.stub(console, 'warn');
      const loadPage = sinon.stub()[failure](error);
      const reloadEditable = sinon.spy();
      const utils = { loadPage, reloadEditable };
      const continueInit = sinon.spy(() => getReloadPipeline({ utils }));
      const pending = loadInitialPage({ utils }).then(continueInit);
      await clock.tickAsync(1000);
      expect(await pending).to.deep.equal({ reloadEditable });
      expect(continueInit.calledOnce).to.equal(true);
      expect(warn.calledOnceWithExactly('[quick-edit] initial loadPage failed; continuing initialization.', error))
        .to.equal(true);
    });
  });
});

describe('getReloadEditable', () => {
  it('prefers the page hook over decorateMain and loadSections', () => {
    const reloadEditable = async () => {};
    expect(getReloadEditable({
      reloadEditable,
      decorateMain: () => { throw new Error('unexpected decoration'); },
      loadSections: () => { throw new Error('unexpected loading'); },
    })).to.equal(reloadEditable);
    expect(getReloadEditable({ reloadEditable })).to.equal(reloadEditable);
  });

  it('awaits decorateMain before loadSections and passes the same main', async () => {
    const calls = [];
    const main = document.createElement('main');
    const reloadEditable = getReloadEditable({
      decorateMain: async (el) => {
        expect(el).to.equal(main);
        await Promise.resolve();
        calls.push('decorate');
      },
      loadSections: (el) => {
        expect(el).to.equal(main);
        calls.push('load');
      },
    });
    await reloadEditable(main);
    expect(calls).to.deep.equal(['decorate', 'load']);
  });

  it('falls back to loadBlocks for libraries without loadSections', async () => {
    const calls = [];
    const reloadEditable = getReloadEditable({
      decorateMain: () => calls.push('decorate'),
      loadBlocks: () => calls.push('blocks'),
    });
    await reloadEditable(document.createElement('main'));
    expect(calls).to.deep.equal(['decorate', 'blocks']);
  });

  it('prefers loadSections over loadBlocks', async () => {
    const calls = [];
    const reloadEditable = getReloadEditable({
      decorateMain: () => {},
      loadSections: () => calls.push('sections'),
      loadBlocks: () => calls.push('blocks'),
    });
    await reloadEditable(document.createElement('main'));
    expect(calls).to.deep.equal(['sections']);
  });

  it('waits for the block promises the earliest loadBlocks returns', async () => {
    let loaded = false;
    const reloadEditable = getReloadEditable({
      decorateMain: () => {},
      loadBlocks: () => [new Promise((resolve) => {
        setTimeout(() => {
          loaded = true;
          resolve();
        });
      })],
    });
    await reloadEditable(document.createElement('main'));
    expect(loaded).to.equal(true);
  });

  it('requires both default exports when there is no hook', () => {
    expect(getReloadEditable({ decorateMain: () => {} })).to.equal(undefined);
    expect(getReloadEditable({ loadSections: () => {} })).to.equal(undefined);
    expect(getReloadEditable({ loadBlocks: () => {} })).to.equal(undefined);
    expect(getReloadEditable({ reloadEditable: true })).to.equal(undefined);
    expect(getReloadEditable({ loadPage: () => {} })).to.equal(undefined);
  });
});

describe('getReloadPipeline', () => {
  const fn = () => {};

  it('keeps exported functions ahead of the compat global', () => {
    const reloadEditable = () => {};
    const compat = { decorateMain: fn, loadBlocks: fn, loadPage: fn };
    expect(getReloadPipeline({ utils: { reloadEditable }, compat }))
      .to.deep.equal({ reloadEditable });
    const loadPage = () => {};
    expect(getReloadPipeline({ utils: { loadPage }, compat })).to.deep.equal({ loadPage });
  });

  it('decorates with the compat decorateMain and loadBlocks, awaiting each step', async () => {
    const calls = [];
    const compat = {
      decorateMain: async (main) => { await Promise.resolve(); calls.push(['decorate', main]); },
      loadBlocks: (main) => { calls.push(['load', main]); },
      loadPage: () => calls.push('page'),
    };
    const { reloadEditable, loadPage } = getReloadPipeline({ utils: {}, compat });
    expect(loadPage).to.equal(undefined);
    const main = document.createElement('main');
    await reloadEditable(main);
    expect(calls).to.deep.equal([['decorate', main], ['load', main]]);
  });

  it('uses loadSections or loadBlocks from the imported library with the compat decorateMain', async () => {
    const calls = [];
    const compat = { decorateMain: () => calls.push('decorate') };
    const utils = {
      loadSections: () => calls.push('sections'),
      loadBlocks: () => calls.push('blocks'),
    };
    await getReloadPipeline({ utils, compat }).reloadEditable(document.createElement('main'));
    await getReloadPipeline({ utils: { loadBlocks: utils.loadBlocks }, compat })
      .reloadEditable(document.createElement('main'));
    expect(calls).to.deep.equal(['decorate', 'sections', 'decorate', 'blocks']);
  });

  it('falls back to the compat loadPage, then to nothing', () => {
    const loadPage = () => {};
    expect(getReloadPipeline({ utils: {}, compat: { decorateMain: fn, loadPage } }))
      .to.deep.equal({ loadPage });
    expect(getReloadPipeline({ utils: {}, compat: undefined }))
      .to.deep.equal({ loadPage: undefined });
  });
});

describe('createReload element scope', () => {
  const element = () => {
    const p = document.createElement('p');
    p.setAttribute('data-prose-index', '3');
    p.innerHTML = '<strong><a href="/a">Buy</a></strong>';
    return p;
  };
  const reloadElement = (utils, el) => {
    const reload = createReload(getReloadEditable(utils));
    return reload(document, { type: 'element', el });
  };

  it('runs the shared page hook on a detached main without requiring a return value', async () => {
    const el = element();
    const result = await reloadElement({
      reloadEditable: async (main) => {
        expect(main.tagName).to.equal('MAIN');
        expect(main.isConnected).to.equal(false);
        const p = main.querySelector('p');
        const replacement = p.cloneNode(true);
        replacement.className = 'custom';
        p.replaceWith(replacement);
      },
    }, el);
    expect(result).not.to.equal(el);
    expect(result.className).to.equal('custom');
    expect(result.getAttribute('data-prose-index')).to.equal('3');
  });

  it('decorates a detached main and returns the indexed element', async () => {
    const result = await reloadElement({
      decorateMain: async (main) => {
        const p = main.querySelector('p');
        const wrapper = document.createElement('div');
        wrapper.className = 'default-content-wrapper';
        p.replaceWith(wrapper);
        wrapper.append(p);
        p.className = 'button-wrapper';
      },
      loadSections: async () => {},
    }, element());
    expect(result.getAttribute('data-prose-index')).to.equal('3');
    expect(result.className).to.equal('button-wrapper');
  });
});

describe('createReload', () => {
  const decorateMain = (main) => {
    [...main.children].forEach((section) => {
      section.classList.add('section');
      [...section.children].forEach((block) => {
        const wrapper = document.createElement('div');
        wrapper.className = `${block.className}-wrapper`;
        block.replaceWith(wrapper);
        wrapper.append(block);
        block.classList.add('block');
      });
    });
  };
  const loadSections = async () => {};

  beforeEach(() => {
    document.body.innerHTML = '<main><div class="section"><div class="hero-wrapper"><div class="hero"></div></div></div></main>';
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('decorates a replaced section detached by default', async () => {
    const reloadEditable = getReloadEditable({ decorateMain, loadSections });
    const reload = createReload(reloadEditable);
    const el = document.createElement('div');
    el.innerHTML = '<div class="cards"></div>';
    document.querySelector('main').append(el);
    await reload(document, { type: 'section', el });
    expect(document.querySelector('main > div.section:last-child > .cards-wrapper > .cards.block')).to.exist;
  });

  it('decorates a replaced block into a fresh wrapper by default', async () => {
    const reloadEditable = getReloadEditable({ decorateMain, loadSections });
    const reload = createReload(reloadEditable);
    const el = document.createElement('div');
    el.className = 'columns';
    document.querySelector('.hero').replaceWith(el);
    await reload(document, { type: 'block', el });
    expect(document.querySelector('.hero-wrapper')).to.equal(null);
    expect(document.querySelector('main > .section > .columns-wrapper > .columns.block')).to.exist;
  });

  it('inserts a block the page hook replaced instead of the original node', async () => {
    const reload = createReload(getReloadEditable({
      reloadEditable: async (main) => {
        const block = main.querySelector('.columns');
        const wrapper = document.createElement('div');
        wrapper.className = 'columns-wrapper';
        wrapper.innerHTML = '<div class="columns block custom"></div>';
        block.replaceWith(wrapper);
      },
    }));
    const el = document.createElement('div');
    el.className = 'columns';
    document.querySelector('.hero').replaceWith(el);
    await reload(document, { type: 'block', el });
    const section = document.querySelector('main > .section');
    expect(section.textContent).to.equal('');
    expect(section.children.length).to.equal(1);
    expect(section.querySelector(':scope > .columns-wrapper > .columns.block.custom')).to.exist;
  });

  it('uses the shared page hook for every scope without default exports', async () => {
    const calls = [];
    const reloadEditable = getReloadEditable({
      reloadEditable: async (main) => {
        calls.push(main.isConnected);
        decorateMain(main);
        await loadSections(main);
      },
    });
    const reload = createReload(reloadEditable);
    document.querySelector('main').innerHTML = '<div><div class="hero"></div></div>';
    await reload(document);
    const section = document.createElement('div');
    section.innerHTML = '<div class="cards"></div>';
    document.querySelector('main').append(section);
    await reload(document, { type: 'section', el: section });
    const block = document.createElement('div');
    block.className = 'columns';
    document.querySelector('.hero').replaceWith(block);
    await reload(document, { type: 'block', el: block });
    const el = document.createElement('p');
    el.setAttribute('data-prose-index', '3');
    const result = await reload(document, { type: 'element', el });

    expect(calls).to.deep.equal([true, false, false, false]);
    expect(result).to.equal(el);
    expect(document.querySelector('.cards-wrapper > .cards.block')).to.exist;
    expect(document.querySelector('.columns-wrapper > .columns.block')).to.exist;
    expect(document.querySelector('.hero-wrapper')).to.equal(null);
  });
});

describe('claimBootstrap', () => {
  const originalUrl = new URL(window.location.href);

  afterEach(() => {
    window.history.replaceState({}, '', originalUrl);
    document.body.classList.remove('appear');
    document.body.innerHTML = '';
  });

  function sendInit(onReady = () => {}) {
    const channel = new MessageChannel();
    const ready = new Promise((resolve) => {
      channel.port2.onmessage = () => resolve(true);
      setTimeout(() => resolve(false), 200);
    });
    const init = new MessageEvent('message', {
      data: { type: MESSAGE_TYPES.INIT, payload: { config: { canWrite: false } } },
      ports: [channel.port1],
    });
    Object.defineProperty(init, 'source', { value: window.parent });
    window.dispatchEvent(init);
    return ready.then(async (connected) => {
      if (connected) await onReady(channel.port2);
      return connected;
    }).finally(() => {
      channel.port1.close();
      channel.port2.close();
    });
  }

  it('ignores other loaders once quick-edit-init owns loading and preserves full-body rerenders', async () => {
    const url = new URL(originalUrl);
    url.searchParams.set('controller', 'parent');
    window.history.replaceState({}, '', url);
    claimBootstrap();

    loadQuickEdit({}, () => {}, { partialReload: true });
    expect(await sendInit()).to.equal(false);

    const loadPage = sinon.stub().callsFake(() => document.body.classList.add('appear'));
    const clock = sinon.useFakeTimers();
    try {
      const initial = loadInitialPage({ utils: { loadPage } });
      await clock.tickAsync(1000);
      await initial;
    } finally {
      clock.restore();
    }
    expect(loadPage.calledOnce).to.equal(true);
    const pipeline = getReloadPipeline({ utils: { loadPage } });
    loadQuickEdit({}, () => pipeline.loadPage(), { bootstrap: true });
    expect(await sendInit(async (port) => {
      for (const text of ['first', 'second']) {
        await new Promise((resolve) => {
          loadPage.callsFake(() => {
            expect(document.body.classList.contains('appear')).to.equal(true);
            expect(document.querySelector('main').textContent).to.equal(text);
            resolve();
          });
          port.postMessage({
            type: MESSAGE_TYPES.SET_BODY,
            payload: { body: `<body><main>${text}</main></body>` },
          });
        });
      }
    })).to.equal(true);
    expect(loadPage.calledThrice).to.equal(true);
  });
});
