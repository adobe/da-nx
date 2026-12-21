import { expect } from '@esm-bundle/chai';
import { connect } from '../../../../nx/public/sc-preview/v1/index.js';
import { createPreviewHost, STATUS } from '../../../../nx/public/sc-preview/v1/host.js';
import {
  isMessage, isTrustedOrigin, message, normalizePath,
} from '../../../../nx/public/sc-preview/v1/protocol.js';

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
    app.onRecord('/roasts/decaf', (data) => seen.push(data.name));
    app.onRecord('/roasts/other', () => seen.push('wrong'));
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
    app.onRecord('/other', () => {});
    host.sendRecord({ path: '/a', data: {} });
    await until(() => host.status === STATUS.LAGGING);

    const off = app.onRecord('/a', () => Promise.reject(new Error('render failed')));
    host.sendRecord({ path: '/a', data: {} });
    await wait(60);
    expect(host.status).to.equal(STATUS.LAGGING);

    off();
    app.onRecord('/a', () => {});
    host.sendRecord({ path: '/a', data: {} });
    await until(() => host.status === STATUS.LIVE);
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

  it('overlays the edited record on a fetched list', async () => {
    start();
    host.sendRecord({ path: '/roasts/b', data: { name: 'B edited' } });
    app = await connectInFrame();
    await until(() => app.record);
    const items = [{ path: '/roasts/a', name: 'A' }, { path: '/roasts/b.json', name: 'B' }];
    expect(app.overlay(items).map((item) => item.name)).to.deep.equal(['A', 'B edited']);
    expect(items[1].name).to.equal('B');
  });
});
