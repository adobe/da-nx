import { expect } from '@esm-bundle/chai';
import { connect } from '../../../../nx/public/sc-preview/v1/index.js';
import { createPreviewHost, STATUS } from '../../../../nx/public/sc-preview/v1/host.js';
import {
  isMessage, isTrustedOrigin, message, normalizePath, TYPES,
} from '../../../../nx/public/sc-preview/v1/protocol.js';
import { closestPointer, sc } from '../../../../nx/public/sc-preview/v1/selection.js';
import { createInlineEditor } from '../../../../nx/public/sc-preview/v1/editing.js';

const { origin } = window.location;
const wait = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (check, ms = 1000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(5);
  }
};

describe('sc-preview protocol', () => {
  it('normalizes paths to site relative and extensionless', () => {
    expect(normalizePath('roasts/decaf.json')).to.equal('/roasts/decaf');
    expect(normalizePath('/roasts/decaf/?x=1')).to.equal('/roasts/decaf');
    expect(normalizePath('')).to.equal('');
  });

  it('trusts exact origins and patterns only', () => {
    const hosts = ['https://da.live', /^https:\/\/[a-z0-9-]+--da-live--adobe\.aem\.live$/];
    expect(isTrustedOrigin('https://da.live', hosts)).to.equal(true);
    expect(isTrustedOrigin('https://main--da-live--adobe.aem.live', hosts)).to.equal(true);
    expect(isTrustedOrigin('https://da.live.evil.com', hosts)).to.equal(false);
    expect(isTrustedOrigin('null', hosts)).to.equal(false);
  });

  it('recognizes only its own messages', () => {
    expect(isMessage(message('hello'), 'hello')).to.equal(true);
    expect(isMessage({ ...message('hello'), v: 2 })).to.equal(false);
    expect(isMessage({ ready: true })).to.equal(false);
  });

  it('finds the element showing a pointer, or its nearest parent field', () => {
    const available = ['/name', '/notes', '/notes/1'];
    expect(closestPointer(available, '/notes/1')).to.equal('/notes/1');
    expect(closestPointer(available, '/notes/3')).to.equal('/notes');
    expect(closestPointer(available, '/names')).to.equal(null);
  });

  it('tags elements with attributes', () => {
    expect(sc.record('/roasts/decaf')).to.deep.equal({ 'data-sc-path': '/roasts/decaf' });
    expect(sc.field('/name')).to.deep.equal({ 'data-sc-pointer': '/name' });
  });
});

describe('sc-preview host and app', () => {
  let frame;
  let host;
  let app;
  let statuses;
  let selected;

  const start = (hostOptions = {}) => {
    statuses = [];
    selected = [];
    host = createPreviewHost({
      frame,
      origin,
      onStatus: (status) => statuses.push(status),
      onSelect: (selection) => selected.push(selection),
      ...hostOptions,
    });
  };

  // The SDK runs inside the frame, as on a real website: postMessage takes its sender from
  // the calling realm, so calling the parent realm's module would look like the parent.
  const connectInFrame = (options) => frame.contentWindow.sdk
    .connect({ hosts: [origin], ...options });

  beforeEach(async () => {
    const sdkUrl = new URL('../../../../nx/public/sc-preview/v1/index.js', import.meta.url).href;
    frame = document.createElement('iframe');
    frame.srcdoc = `<script type="module">
      import * as sdk from '${sdkUrl}';
      window.sdk = sdk;
    </script>`;
    document.body.append(frame);
    await until(() => frame.contentWindow?.sdk);
  });

  afterEach(() => {
    app?.close();
    host?.destroy();
    frame.remove();
    app = null;
    host = null;
  });

  it('resolves null when the page is not framed', async () => {
    const top = { addEventListener() {}, removeEventListener() {} };
    top.parent = top;
    expect(await connect({ win: top })).to.equal(null);
  });

  it('connects, streams records and acks them', async () => {
    start();
    expect(host.status).to.equal(STATUS.CONNECTING);
    host.sendRecord({ path: '/roasts/decaf.json', schema: 'roast', data: { name: 'Decaf' } });
    app = await connectInFrame();
    expect(app.origin).to.equal(origin);

    const seen = [];
    app.onRecord((data) => seen.push(data.name), { path: '/roasts/decaf' });
    app.onRecord(() => seen.push('wrong'), { path: '/roasts/other' });
    await until(() => seen.length === 1);
    expect(seen).to.deep.equal(['Decaf']);

    host.sendRecord({ path: '/roasts/decaf', schema: 'roast', data: { name: 'Decaf 2' } });
    await until(() => seen.length === 2);
    expect(seen[1]).to.equal('Decaf 2');
    await until(() => host.status === STATUS.LIVE);
  });

  it('ignores welcomes from untrusted hosts', async () => {
    start();
    const result = await connectInFrame({ hosts: ['https://da.live'], timeout: 100 });
    expect(result).to.equal(null);
  });

  it('gives overlapping connects each their own channel (React StrictMode)', async () => {
    start();
    const first = connectInFrame();
    const second = connectInFrame();
    const [stale, live] = await Promise.all([first, second]);
    stale.close();
    app = live;
    const seen = [];
    app.onRecord((data) => seen.push(data.name));
    host.sendRecord({ path: '/a', data: { name: 'A' } });
    await until(() => seen.length === 1);
    await until(() => host.status === STATUS.LIVE);
  });

  it('answers only a hello with an id, and takes only the welcome with its own id', async () => {
    start({ helloTimeout: 100 });
    const welcomes = [];
    frame.contentWindow.addEventListener('message', (event) => welcomes.push(event.data));
    // Sent from the frame's realm, so the host sees the frame as the sender.
    frame.contentWindow.Function('hello', 'parent.postMessage(hello, "*")')(message(TYPES.HELLO));
    await wait(50);
    expect(welcomes).to.deep.equal([]);
    host.destroy();
    host = null;

    // A welcome without the hello's id is not for this page.
    const pending = connectInFrame({ timeout: 150 });
    const { port2 } = new MessageChannel();
    frame.contentWindow.postMessage(message(TYPES.WELCOME), origin, [port2]);
    expect(await pending).to.equal(null);
  });

  it('ignores hellos from other origins', async () => {
    start({ origin: 'https://example.com', helloTimeout: 100 });
    const result = await connectInFrame({ timeout: 150 });
    expect(result).to.equal(null);
    await until(() => host.status === STATUS.NOT_LISTENING);
  });

  it('reports lagging while a record is not shown', async () => {
    start({ lagAfter: 30 });
    app = await connectInFrame();
    let release;
    app.onRecord(() => new Promise((resolve) => { release = resolve; }));
    host.sendRecord({ path: '/a', data: { n: 1 } });
    await until(() => host.status === STATUS.LAGGING);
    release();
    await until(() => host.status === STATUS.LIVE);
  });

  it('is live only once the page shows the record, not when it connects', async () => {
    start({ lagAfter: 50 });
    host.sendRecord({ path: '/a', data: { n: 1 } });
    app = await connectInFrame();
    await wait(10);
    expect(host.status).to.equal(STATUS.CONNECTING);
    expect(statuses).to.not.include(STATUS.LIVE);
    app.onRecord(() => {});
    await until(() => host.status === STATUS.LIVE);
  });

  it('reports lagging while edits keep arriving faster than the page shows them', async () => {
    start({ lagAfter: 40 });
    app = await connectInFrame();
    app.onRecord(() => new Promise(() => {}));
    const timer = setInterval(() => host.sendRecord({ path: '/a', data: {} }), 10);
    try {
      await until(() => host.status === STATUS.LAGGING);
    } finally {
      clearInterval(timer);
    }
  });

  it('does not ack a record no listener showed or a render that failed', async () => {
    start({ lagAfter: 30 });
    app = await connectInFrame();
    app.onRecord(() => {}, { path: '/other' });
    host.sendRecord({ path: '/a', data: {} });
    await until(() => host.status === STATUS.LAGGING);

    const off = app.onRecord(() => Promise.reject(new Error('render failed')), { path: '/a' });
    host.sendRecord({ path: '/a', data: {} });
    await wait(60);
    expect(host.status).to.equal(STATUS.LAGGING);

    off();
    app.onRecord(() => {}, { path: '/a' });
    host.sendRecord({ path: '/a', data: {} });
    await until(() => host.status === STATUS.LIVE);
  });

  it('needs a callback first, with the path as an option', async () => {
    start();
    app = await connectInFrame();
    expect(() => app.onRecord('/a', () => {})).to.throw('needs a callback');
  });

  it('relays selection both ways', async () => {
    start();
    app = await connectInFrame();
    const selections = [];
    app.onSelection((selection) => selections.push(selection));
    host.sendSelection({ path: '/a', pointer: '/name' });
    await until(() => selections.length === 1);
    expect(selections[0]).to.deep.equal({ path: '/a', pointer: '/name' });

    app.select({ path: '/a.json', pointer: '/tastingNotes/0' });
    await until(() => selected.length === 1);
    expect(selected[0]).to.deep.equal({ path: '/a', pointer: '/tastingNotes/0' });
  });

  it('resends the latest record when the page says hello again', async () => {
    start();
    host.sendRecord({ path: '/a', data: { n: 1 } });
    host.sendRecord({ path: '/a', data: { n: 2 } });
    app = await connectInFrame();
    app.close();
    app = await connectInFrame();
    const seen = [];
    app.onRecord((data) => seen.push(data.n));
    await until(() => seen.length === 1);
    expect(seen).to.deep.equal([2]);
  });

  it('keeps the page connected when its load event comes long after its hello', async () => {
    start({ helloTimeout: 50 });
    app = await connectInFrame();
    app.enableSelection();
    await until(() => host.selectable && host.status === STATUS.LIVE);
    // Images and fonts can hold the load event back well past the hello.
    await wait(80);
    frame.dispatchEvent(new Event('load'));
    await wait(100);
    expect(host.status).to.equal(STATUS.LIVE);
    expect(host.selectable).to.equal(true);
  });

  it('drops a page that goes away and waits for the next one from when it loads', async () => {
    start({ helloTimeout: 60 });
    app = await connectInFrame();
    app.enableSelection();
    await until(() => host.selectable && host.status === STATUS.LIVE);
    // The page reloads or moves to another page.
    frame.contentWindow.dispatchEvent(new Event('pagehide'));
    await until(() => host.status === STATUS.CONNECTING);
    expect(host.selectable).to.equal(false);
    // A slow next page: the wait for its hello counts from its load event.
    await wait(40);
    frame.dispatchEvent(new Event('load'));
    await wait(40);
    expect(host.status).to.equal(STATUS.CONNECTING);
    await until(() => host.status === STATUS.NOT_LISTENING);
    // It says hello late, and is live again.
    app = await connectInFrame();
    app.onRecord(() => {});
    await until(() => host.status === STATUS.LIVE);
  });

  it('overlays the edited record on a fetched list', async () => {
    start();
    host.sendRecord({ path: '/roasts/b', data: { name: 'B edited' } });
    app = await connectInFrame();
    await until(() => app.record);
    const items = [{ path: '/roasts/a', name: 'A' }, { path: '/roasts/b.json', name: 'B' }];
    expect(app.overlay(items).map((item) => item.name)).to.deep.equal(['A', 'B edited']);
    expect(items[1].name).to.equal('B');
  });

  describe('click to edit', () => {
    let doc;
    let siteClicks;

    const page = async () => {
      doc = frame.contentDocument;
      doc.body.innerHTML = `
        <article data-sc-path="/roasts/a">
          <h1 data-sc-pointer="/name">A</h1>
          <ul data-sc-pointer="/notes"><li data-sc-pointer="/notes/0">Nutty</li></ul>
        </article>
        <p data-sc-pointer="/price">12</p>`;
      siteClicks = 0;
      doc.body.addEventListener('click', () => { siteClicks += 1; });
      start();
      app = await connectInFrame();
      host.sendRecord({ path: '/roasts/b', data: {} });
      await until(() => app.record);
    };
    const $ = (selector) => doc.querySelector(selector);

    it('reports the page selectable and selects only in select mode', async () => {
      const selectable = [];
      await page();
      host.destroy();
      start({ onSelectable: (value) => selectable.push(value) });
      app.close();
      app = await connectInFrame();
      host.sendRecord({ path: '/roasts/b', data: {} });
      await until(() => app.record);
      expect(app.mode).to.equal('browse');
      app.enableSelection({ root: doc.body });
      await until(() => host.selectable);
      expect(selectable).to.deep.equal([true]);

      $('h1').click();
      await wait(20);
      expect(selected).to.deep.equal([]);
      expect(siteClicks).to.equal(1);

      host.setMode('select');
      await until(() => app.mode === 'select');
      expect(doc.documentElement.dataset.scMode).to.equal('select');
      $('li').click();
      await until(() => selected.length === 1);
      expect(selected[0]).to.deep.equal({ path: '/roasts/a', pointer: '/notes/0' });
      expect(siteClicks).to.equal(1);

      // A field outside any record element belongs to the record being edited.
      $('p').click();
      await until(() => selected.length === 2);
      expect(selected[1]).to.deep.equal({ path: '/roasts/b', pointer: '/price' });
    });

    it('outlines the selected field, its parent as a fallback, and again after renders', async () => {
      await page();
      app.enableSelection({ root: doc.body });
      host.sendSelection({ path: '/roasts/a', pointer: '/notes/0' });
      await until(() => $('li').hasAttribute('data-sc-selected'));

      host.sendSelection({ path: '/roasts/a', pointer: '/notes/4' });
      await until(() => $('ul').hasAttribute('data-sc-selected'));
      expect($('li').hasAttribute('data-sc-selected')).to.equal(false);

      $('ul').innerHTML = '<li>Fresh</li>';
      $('h1').replaceWith(Object.assign(doc.createElement('h1'), { textContent: 'A2' }));
      host.sendSelection({ path: '/roasts/a', pointer: '/name' });
      await wait(20);
      expect(doc.querySelectorAll('[data-sc-selected]').length).to.equal(0);
      const title = doc.createElement('h2');
      title.dataset.scPointer = '/name';
      $('article').append(title);
      await until(() => title.hasAttribute('data-sc-selected'));
    });

    it('marks only the field under the pointer while inspecting', async () => {
      await page();
      app.enableSelection({ root: doc.body });
      const layer = () => $('sc-preview-overlay').shadowRoot;
      const boxes = (kind) => [...layer().querySelectorAll(`.box.${kind}:not([hidden])`)];
      host.setMode('select');
      await wait(50);
      expect(layer().querySelectorAll('.box:not([hidden])')).to.have.length(0);

      $('h1').dispatchEvent(new frame.contentWindow.PointerEvent('pointerover', { bubbles: true }));
      await until(() => boxes('hover').length === 1);
      expect(layer().querySelectorAll('.box:not([hidden])')).to.have.length(1);
      expect(boxes('hover')[0].textContent).to.equal('Name');

      $('li').dispatchEvent(new frame.contentWindow.PointerEvent('pointerover', { bubbles: true }));
      await until(() => boxes('hover')[0]?.textContent === 'Notes 1');

      host.setMode('browse');
      await until(() => boxes('hover').length === 0);
    });

    it('undoes everything when turned off', async () => {
      await page();
      const off = app.enableSelection({ root: doc.body });
      host.setMode('select');
      host.sendSelection({ path: '/roasts/a', pointer: '/name' });
      await until(() => $('h1').hasAttribute('data-sc-selected'));
      const sheets = doc.adoptedStyleSheets.length;
      off();
      expect($('h1').hasAttribute('data-sc-selected')).to.equal(false);
      expect(doc.documentElement.hasAttribute('data-sc-mode')).to.equal(false);
      expect(doc.adoptedStyleSheets.length).to.equal(sheets - 1);
      expect($('sc-preview-overlay')).to.equal(null);
      $('h1').click();
      await wait(20);
      expect(selected).to.deep.equal([]);
      expect(siteClicks).to.equal(1);
    });
  });

  describe('edit in place', () => {
    let doc;
    let edits;
    let renders;
    const $ = (selector) => doc.querySelector(selector);

    // A page that renders the open record like a framework: it updates its own text nodes.
    const page = async () => {
      doc = frame.contentDocument;
      doc.body.innerHTML = `
        <h1 data-sc-pointer="/name">Morning</h1>
        <h2 data-sc-pointer="/origin">Brazil</h2>
        <p data-sc-pointer="/price">€12.00</p>`;
      edits = [];
      renders = [];
      let data = { name: 'Morning', origin: 'Brazil', price: 12 };
      start({
        // Like the editor: a selection made on the page comes back as the editor's selection.
        onSelect: (selection) => {
          selected.push(selection);
          host.sendSelection({ path: selection.path, pointer: selection.pointer });
        },
        onEdit: (edit) => {
          edits.push(edit);
          data = { ...data, [edit.pointer.slice(1)]: edit.value };
          host.sendRecord({ path: '/roasts/a', data });
        },
      });
      app = await connectInFrame();
      const text = $('h1').firstChild;
      const originText = $('h2').firstChild;
      app.onRecord((record) => {
        renders.push(record.name);
        text.nodeValue = record.name;
        originText.nodeValue = record.origin;
      });
      host.sendRecord({ path: '/roasts/a', data });
      await until(() => renders.length === 1);
      app.enableSelection({ root: doc.body });
      await until(() => host.selectable);
      host.setMode('edit');
      await until(() => app.mode === 'edit');
    };

    const type = (el, text) => {
      el.firstChild.nodeValue = text;
      el.dispatchEvent(new frame.contentWindow.InputEvent('input', { bubbles: true }));
    };
    const key = (el, name) => el.dispatchEvent(new frame.contentWindow.KeyboardEvent('keydown', {
      key: name, bubbles: true, cancelable: true,
    }));

    it('edits a text field on the page and keeps the page renderer in charge', async () => {
      await page();
      const h1 = $('h1');
      const text = h1.firstChild;
      expect(h1.hasAttribute('data-sc-editable')).to.equal(true);
      h1.click();
      expect(h1.getAttribute('contenteditable')).to.equal('plaintext-only');
      // The form shows the field, but the focus stays on the page.
      await until(() => selected.length === 1);
      expect(selected[0]).to.deep.equal({ path: '/roasts/a', pointer: '/name', focus: false });
      // The field being edited keeps its name, and the field under the pointer gets its own box.
      const hover = () => [...$('sc-preview-overlay').shadowRoot
        .querySelectorAll('.box.hover:not([hidden])')].map((box) => box.textContent);
      $('p').dispatchEvent(new frame.contentWindow.PointerEvent('pointerover', { bubbles: true }));
      await until(() => hover().length === 2);
      expect(hover()).to.deep.equal(['Name', 'Price']);

      type(h1, 'Evening ');
      await until(() => edits.length === 1);
      expect(edits[0]).to.deep.equal({ path: '/roasts/a', pointer: '/name', value: 'Evening' });
      // The record comes back while the author types: it waits, but is acknowledged.
      await wait(30);
      expect(renders).to.deep.equal(['Morning']);
      expect(statuses.at(-1)).to.equal('live');

      key(h1, 'Enter');
      await until(() => renders.length === 2);
      expect(renders[1]).to.equal('Evening');
      expect(h1.hasAttribute('contenteditable')).to.equal(false);
      expect(h1.firstChild).to.equal(text);
      expect(text.nodeValue).to.equal('Evening');
    });

    it('reverts on Escape and only edits fields shown as is', async () => {
      await page();
      const h1 = $('h1');
      h1.click();
      type(h1, 'Oops');
      key(h1, 'Escape');
      await wait(30);
      expect(edits).to.deep.equal([]);
      expect(h1.textContent).to.equal('Morning');
      expect(h1.hasAttribute('contenteditable')).to.equal(false);

      const price = $('p');
      expect(price.hasAttribute('data-sc-editable')).to.equal(false);
      price.click();
      expect(price.hasAttribute('contenteditable')).to.equal(false);
      await until(() => selected.length === 2);
      expect(selected[1]).to.deep.equal({ path: '/roasts/a', pointer: '/price' });
    });

    it('selects a field pressed while editing, even when no click follows', async () => {
      await page();
      const h1 = $('h1');
      h1.click();
      await until(() => selected.length === 1);
      // The press ends the edit, the site re-renders the pressed element, and no click arrives.
      $('p').dispatchEvent(new frame.contentWindow.PointerEvent('pointerdown', {
        bubbles: true, button: 0,
      }));
      await until(() => selected.length === 2);
      expect(selected[1]).to.deep.equal({ path: '/roasts/a', pointer: '/price', focus: false });
      // Other buttons and presses on the text being edited don't select.
      $('p').dispatchEvent(new frame.contentWindow.PointerEvent('pointerdown', {
        bubbles: true, button: 2,
      }));
      h1.dispatchEvent(new frame.contentWindow.PointerEvent('pointerdown', {
        bubbles: true, button: 0,
      }));
      await wait(30);
      expect(selected.length).to.equal(2);
    });

    it('keeps the first edit, reverts the one in progress and clears the selection on Escape', async () => {
      await page();
      const h1 = $('h1');
      const h2 = $('h2');
      h1.click();
      type(h1, 'Evening');
      // Moving to another text field ends the first edit and sends it.
      h2.click();
      await until(() => edits.length === 1);
      expect(edits[0]).to.deep.equal({ path: '/roasts/a', pointer: '/name', value: 'Evening' });
      expect(h2.getAttribute('contenteditable')).to.equal('plaintext-only');
      type(h2, 'Kenya');
      await until(() => edits.length === 2);
      key(h2, 'Escape');
      await until(() => edits.length === 3);
      expect(edits[2]).to.deep.equal({ path: '/roasts/a', pointer: '/origin', value: 'Brazil' });
      await wait(30);
      expect(h1.textContent).to.equal('Evening');
      expect(h2.textContent).to.equal('Brazil');
      expect(h2.hasAttribute('contenteditable')).to.equal(false);
      expect(selected.at(-1)).to.deep.equal({ path: '/roasts/a', pointer: '', focus: false });
      await until(() => !doc.querySelector('[data-sc-selected]'));
    });

    it('shows the first edit while the next field is edited', async () => {
      await page();
      const h1 = $('h1');
      const h2 = $('h2');
      h1.click();
      type(h1, 'Evening');
      h2.click();
      await until(() => edits.length === 1);
      // The site renders nothing while h2 is edited, yet h1 shows its new text.
      await until(() => h1.textContent === 'Evening');
      expect(renders).to.deep.equal(['Morning']);
      key(h2, 'Escape');
    });

    it('leaves Enter and Escape to an IME composition, and never follows a link', async () => {
      await page();
      const h1 = $('h1');
      const link = doc.createElement('a');
      link.href = '#followed';
      h1.replaceWith(link);
      link.append(h1);
      const click = () => h1.dispatchEvent(new frame.contentWindow.MouseEvent('click', {
        bubbles: true, cancelable: true, button: 0,
      }));
      // false: the click was cancelled, so the link is not followed.
      expect(click()).to.equal(false);
      const composing = (target, name, ime) => {
        const event = new frame.contentWindow.KeyboardEvent('keydown', {
          key: name, bubbles: true, cancelable: true, isComposing: !!ime.isComposing,
        });
        // Safari ends a composition with keyCode 229 and isComposing false.
        if (ime.keyCode) Object.defineProperty(event, 'keyCode', { value: ime.keyCode });
        target.dispatchEvent(event);
      };
      [{ isComposing: true }, { keyCode: 229 }].forEach((ime) => {
        composing(h1, 'Enter', ime);
        composing(h1, 'Escape', ime);
      });
      expect(h1.getAttribute('contenteditable')).to.equal('plaintext-only');
      expect(click()).to.equal(false);
      key(h1, 'Escape');
      expect(h1.hasAttribute('contenteditable')).to.equal(false);
    });

    it('clears the selection on Escape when no text is being edited', async () => {
      await page();
      const h1 = $('h1');
      h1.click();
      type(h1, 'Evening');
      $('p').dispatchEvent(new frame.contentWindow.PointerEvent('pointerdown', {
        bubbles: true, button: 0,
      }));
      h1.blur();
      await until(() => edits.length === 1);
      await until(() => $('p').hasAttribute('data-sc-selected'));
      $('p').dispatchEvent(new frame.contentWindow.PointerEvent('pointerover', { bubbles: true }));
      expect($('p').hasAttribute('data-sc-hover')).to.equal(true);
      key(doc.body, 'Escape');
      expect($('p').hasAttribute('data-sc-hover')).to.equal(false);
      await until(() => selected.at(-1).pointer === '');
      expect(selected.at(-1)).to.deep.equal({ path: '/roasts/a', pointer: '', focus: false });
      await until(() => !$('p').hasAttribute('data-sc-selected'));
      expect(edits.length).to.equal(1);
      expect(h1.textContent).to.equal('Evening');
      const count = selected.length;
      key(doc.body, 'Escape');
      await wait(30);
      expect(selected.length).to.equal(count);
    });

    it('stops editing when the editor leaves edit mode', async () => {
      await page();
      const h1 = $('h1');
      h1.click();
      host.setMode('select');
      await until(() => app.mode === 'select');
      expect(h1.hasAttribute('contenteditable')).to.equal(false);
      expect(h1.hasAttribute('data-sc-editable')).to.equal(false);
      h1.click();
      await until(() => selected.length === 1);
    });
  });
});

describe('sc-preview edit in place, when the edit ends', () => {
  const SETTLE = 60;
  let el;
  let held;
  let sent;
  let inline;
  const record = (data) => ({ path: '/roasts/a', data });
  const echo = (data) => held(record(data));

  beforeEach(() => {
    el = document.createElement('h1');
    el.textContent = 'Morning';
    document.body.append(el);
    sent = [];
    held = null;
    inline = createInlineEditor(document, {
      hold: (onHeld) => {
        held = onHeld;
        return () => { held = null; };
      },
      send: (edit) => sent.push(edit.value),
    }, { settle: SETTLE });
    inline.start(el, { path: '/roasts/a', pointer: '/name', value: 'Morning' });
  });

  afterEach(() => {
    inline.destroy();
    el.remove();
  });

  // Types `text` and waits until the editor has it.
  const type = async (text) => {
    el.firstChild.nodeValue = text;
    el.dispatchEvent(new InputEvent('input'));
    await until(() => sent.at(-1) === text);
  };

  it('shows the start text when the author types and then undoes it', async () => {
    await type('Evening');
    echo({ name: 'Evening' });
    await type('Morning');
    inline.end();
    expect(el.textContent).to.equal('Morning');
  });

  it('shows the start text on Escape after an edit was sent', async () => {
    await type('Evening');
    echo({ name: 'Evening' });
    inline.cancel();
    expect(sent).to.deep.equal(['Evening', 'Morning']);
    expect(el.textContent).to.equal('Morning');
  });

  it('keeps a cleared field empty: the editor drops an empty value', async () => {
    await type('');
    inline.end();
    echo({});
    expect(el.textContent).to.equal('');
    await wait(SETTLE * 2);
    expect(el.textContent).to.equal('');
  });

  it('shows what the editor has when it does not answer in time', async () => {
    await type('Evening');
    inline.end();
    expect(el.textContent).to.equal('Evening');
    await wait(SETTLE * 2);
    expect(el.textContent).to.equal('Morning');
  });
});
