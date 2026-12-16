import { expect } from '@esm-bundle/chai';
import { findFragments } from '../../nx/blocks/snapshot-admin/utils/fragments.js';
import { AEM_API, HLX_ADMIN } from '../../nx2/utils/utils.js';

function mockHtml(links = [], imgAlts = []) {
  const anchors = links.map((href) => `<a href="${href}">link</a>`).join('');
  const imgs = imgAlts.map((alt) => `<img alt="${alt}" />`).join('');
  return `<html><body>${anchors}${imgs}</body></html>`;
}

describe('findFragments', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = window.fetch;
  });

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('Discovers fragment URLs from anchor hrefs', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml(['https://example.com/fragments/header']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(1);
    expect(result[0].path).to.equal('/fragments/header');
    expect(result[0].selected).to.equal(true);
  });

  it('Discovers fragment URLs from image alt attributes', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml([], ['https://example.com/fragments/video-modal | Video | :play:']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(1);
    expect(result[0].path).to.equal('/fragments/video-modal');
  });

  it('Deduplicates against existing resource paths', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml(['https://example.com/fragments/header']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }, { path: '/fragments/header' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(0);
  });

  it('Deduplicates fragments found across multiple pages', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml(['https://example.com/fragments/shared']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }, { path: '/page2' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(1);
  });

  it('Recursively discovers nested fragments', async () => {
    const responses = {
      '/page1.html': mockHtml(['https://example.com/fragments/level1']),
      '/fragments/level1.html': mockHtml(['https://example.com/fragments/level2']),
      '/fragments/level2.html': mockHtml([]),
    };

    window.fetch = async (url) => {
      const urlStr = url.toString();
      if (urlStr.startsWith('/') || urlStr.startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      for (const [path, html] of Object.entries(responses)) {
        if (urlStr.includes(path)) {
          return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
        }
      }
      return new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(2);
    expect(result[0].path).to.equal('/fragments/level1');
    expect(result[1].path).to.equal('/fragments/level2');
  });

  it('Handles circular references without infinite loop', async () => {
    const responses = {
      '/page1.html': mockHtml(['https://example.com/fragments/a']),
      '/fragments/a.html': mockHtml(['https://example.com/fragments/b']),
      '/fragments/b.html': mockHtml(['https://example.com/fragments/a']),
    };

    window.fetch = async (url) => {
      const urlStr = url.toString();
      if (urlStr.startsWith('/') || urlStr.startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      for (const [path, html] of Object.entries(responses)) {
        if (urlStr.includes(path)) {
          return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
        }
      }
      return new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(2);
  });

  it('Returns empty array when no fragments found', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml([]);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(0);
  });

  it('Skips non-fragment URLs', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml(['https://example.com/about', 'https://example.com/contact']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(0);
  });

  it('Handles fetch errors gracefully', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      return new Response('', { status: 404, headers: new Headers() });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(0);
  });

  it('Strips .html extension from discovered paths', async () => {
    window.fetch = async (url) => {
      if (url.toString().startsWith('/') || url.toString().startsWith('http://localhost')) {
        return originalFetch.call(window, url);
      }
      const html = mockHtml(['https://example.com/fragments/header.html']);
      return new Response(html, { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
    };

    const resources = [{ path: '/page1' }];
    const { fragments: result } = await findFragments(resources, 'org', 'site');
    expect(result).to.have.length(1);
    expect(result[0].path).to.equal('/fragments/header');
  });

  it('Reads page sources straight from the API on a Helix 6 site', async () => {
    const urls = [];
    window.fetch = async (url) => {
      const href = url.toString();
      urls.push(href);
      if (href.startsWith(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      return new Response(mockHtml([]), { status: 200 });
    };

    await findFragments([{ path: '/page1' }], 'org', 'hlx6-fragments');
    localStorage.removeItem('hlx6-upgrade');
    const reads = urls.filter((href) => !href.startsWith(`${HLX_ADMIN}/ping/`));
    expect(reads).to.deep.equal([`${AEM_API}/org/sites/hlx6-fragments/source/page1.html`]);
  });

  it('Lists the pages it could not read', async () => {
    window.fetch = async (url) => {
      const href = url.toString();
      if (href.includes('/page1.html')) return new Response('', { status: 500 });
      if (href.includes('/page2.html')) throw new TypeError('Failed to fetch');
      if (href.includes('/page3.html')) return new Response('', { status: 404 });
      return new Response(mockHtml(['https://example.com/fragments/header']), { status: 200 });
    };

    const resources = [{ path: '/page1' }, { path: '/page2' }, { path: '/page3' }, { path: '/page4' }];
    const { fragments, failed } = await findFragments(resources, 'org', 'site');
    expect(fragments.map((f) => f.path)).to.deep.equal(['/fragments/header']);
    expect(failed).to.deep.equal(['/page1', '/page2']);
  });

  it('Passes the scan signal to each read', async () => {
    const controller = new AbortController();
    const signals = [];
    window.fetch = async (url, opts) => {
      if (!url.toString().startsWith(`${HLX_ADMIN}/ping/`)) signals.push(opts?.signal);
      return new Response(mockHtml([]), { status: 200 });
    };

    const resources = [{ path: '/page1' }, { path: '/page2' }];
    await findFragments(resources, 'org', 'site', { signal: controller.signal });
    expect(signals.length).to.equal(2);
    expect(signals.every((signal) => signal === controller.signal)).to.equal(true);
  });

  it('Waits out a rate limit on a Helix 6 site and says the site is busy', async () => {
    const site = `hlx6-wait-${Date.now()}`;
    let reads = 0;
    window.fetch = async (url) => {
      if (url.toString().startsWith(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      reads += 1;
      if (reads === 1) return new Response('', { status: 429, headers: { 'retry-after': '1' } });
      return new Response(mockHtml(['https://example.com/fragments/header']), { status: 200 });
    };
    let paused = false;
    const onPause = () => { paused = true; };

    const started = Date.now();
    const { fragments, failed } = await findFragments([{ path: '/page1' }], 'org', site, { onPause });
    localStorage.removeItem('hlx6-upgrade');
    expect(fragments.map((f) => f.path)).to.deep.equal(['/fragments/header']);
    expect(failed).to.deep.equal([]);
    expect(paused).to.equal(true);
    expect(Date.now() - started).to.be.at.least(990);
  });

  it('Says the site is busy when a scan starts during a pause', async () => {
    const site = `hlx6-busy-${Date.now()}`;
    let pauseSet;
    const pauseIsSet = new Promise((resolve) => { pauseSet = resolve; });
    window.fetch = async (url) => {
      const href = url.toString();
      if (href.startsWith(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      setTimeout(pauseSet);
      return new Response('', { status: 429, headers: { 'retry-after': '60' } });
    };
    const first = new AbortController();
    const firstScan = findFragments([{ path: '/page1' }], 'org', site, { signal: first.signal });
    await pauseIsSet;

    const second = new AbortController();
    let paused = false;
    const onPause = () => { paused = true; };
    const secondScan = findFragments([{ path: '/page2' }], 'org', site, {
      onPause, signal: second.signal,
    });
    first.abort();
    second.abort();
    await firstScan;
    const { failed } = await secondScan;
    localStorage.removeItem('hlx6-upgrade');
    expect(paused).to.equal(true);
    expect(failed).to.deep.equal([]);
  });

  it('Stops reading and reports no unread pages when the scan is cancelled', async () => {
    const site = `hlx6-cancel-${Date.now()}`;
    const controller = new AbortController();
    let reads = 0;
    let firstRead;
    const firstReadDone = new Promise((resolve) => { firstRead = resolve; });
    window.fetch = async (url) => {
      if (url.toString().startsWith(`${HLX_ADMIN}/ping/`)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      reads += 1;
      setTimeout(firstRead);
      return new Response('', { status: 429, headers: { 'retry-after': '60' } });
    };

    const resources = [{ path: '/page1' }, { path: '/page2' }];
    const scan = findFragments(resources, 'org', site, { signal: controller.signal });
    await firstReadDone;
    controller.abort();
    const { fragments, failed } = await scan;
    localStorage.removeItem('hlx6-upgrade');
    expect(reads).to.equal(1);
    expect(fragments).to.deep.equal([]);
    expect(failed).to.deep.equal([]);
  });
});
