import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import decorate from '../../../../nx/blocks/shell/shell.js';

describe('nx1 fullscreen shell', () => {
  let originalUrl;
  let trustedApps;
  let block;
  let clock;

  beforeEach(() => {
    originalUrl = window.location.href;
    trustedApps = localStorage.getItem('trustedApps');
    localStorage.removeItem('trustedApps');
    history.replaceState(null, '', '/app/third-party/demo/tools/app?ref=local');
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    sinon.stub(HTMLIFrameElement.prototype, 'src').set(function setSrc(value) {
      this.dataset.appSrc = value;
    });
    block = document.createElement('div');
    block.className = 'nx-shell';
    document.body.append(block);
  });

  afterEach(() => {
    document.querySelectorAll('.disclaimer').forEach((el) => el.remove());
    block.remove();
    if (trustedApps === null) localStorage.removeItem('trustedApps');
    else localStorage.setItem('trustedApps', trustedApps);
    history.replaceState(null, '', originalUrl);
    sinon.restore();
  });

  it('requires approval before loading an untrusted app and remembers that branch', async () => {
    await decorate(block);
    expect(block.querySelector('iframe')).to.equal(null);
    expect(document.querySelector('.disclaimer')).to.exist;
    await clock.tickAsync(400);
    document.querySelector('sl-button[name="continue"]').click();
    expect(document.querySelector('.disclaimer')).to.equal(null);
    expect(block.querySelector('iframe').dataset.appSrc)
      .to.equal('http://localhost:3000/tools/app.html?ref=local');
    expect(JSON.parse(localStorage.getItem('trustedApps'))['third-party/demo/local']).to.equal(true);
    expect(document.querySelector('aside.panel')).to.equal(null);
  });

  it('loads a previously trusted app without creating nx2 panels', async () => {
    localStorage.setItem('trustedApps', JSON.stringify({ 'third-party/demo/local': true }));
    await decorate(block);
    expect(block.querySelector('iframe')).to.exist;
    expect(document.querySelector('.disclaimer')).to.equal(null);
    expect(document.querySelector('aside.panel')).to.equal(null);
  });

  [
    '/app/adobe/example/demo?ref=attacker.example%2F',
    '/app/adobe/example/demo?ref=attacker.example%5C',
    '/app/adobe/example/demo?ref=a%40attacker.example',
    '/app/adobe/ex.ample/demo?ref=main',
    '/app/ado.be/example/demo?ref=main',
    `/app/third-party/demo/tools/app?${new URLSearchParams({ ref: 'x</b><img src=x onerror="window.shellInjected=true">' })}`,
  ].forEach((url) => {
    it(`rejects an app URL that could change the app host: ${url}`, async () => {
      const fetch = sinon.stub(window, 'fetch').resolves(new Response(''));
      history.replaceState(null, '', url);

      await decorate(block);

      expect(block.textContent).to.equal('Invalid app URL.');
      expect(block.querySelector('iframe')).to.equal(null);
      expect(document.querySelector('.disclaimer')).to.equal(null);
      expect(fetch.called).to.equal(false);
    });
  });

  it('posts the handshake only to the app origin', async () => {
    localStorage.setItem('trustedApps', JSON.stringify({ 'third-party/demo/local': true }));
    await decorate(block);
    const iframe = block.querySelector('iframe');
    const send = sinon.stub(iframe.contentWindow, 'postMessage');
    iframe.dispatchEvent(new Event('load'));
    await clock.tickAsync(750);
    expect(send.calledOnce).to.equal(true);
    expect(send.firstCall.args[1]).to.equal('http://localhost:3000');
  });

  [
    'feature-1',
    'Main_2',
  ].forEach((ref) => {
    it(`shows a valid untrusted branch in the disclaimer: ${ref}`, async () => {
      history.replaceState(null, '', `/app/third-party/demo/tools/app?${new URLSearchParams({ ref })}`);

      await decorate(block);

      const disclaimer = document.querySelector('.disclaimer');
      const warning = [...disclaimer.querySelectorAll('p')]
        .find((paragraph) => paragraph.textContent.includes('development version'));
      expect(warning.querySelectorAll('b')[1].textContent).to.equal(ref);
      expect(block.querySelector('iframe')).to.equal(null);
      expect(localStorage.getItem('trustedApps')).to.equal(null);
      await clock.tickAsync(400);
    });
  });

  it('omits the development warning for the main branch', async () => {
    history.replaceState(null, '', '/app/third-party/demo/tools/app?ref=main');

    await decorate(block);

    const disclaimer = document.querySelector('.disclaimer');
    expect(disclaimer.textContent).not.to.include('development version');
    expect(disclaimer.textContent).to.include('app named app hosted by third-party/demo');
    expect(block.querySelector('iframe')).to.equal(null);
    await clock.tickAsync(400);
  });
});
