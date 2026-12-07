import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
import sinon from 'sinon';
import { buildMediaIndexStructures } from '../../../nx/blocks/media-library/ui/data.js';
import '../../../nx/blocks/media-library/ui/views/grid/grid.js';

const MEDIA = [
  { url: 'https://main--site--org.aem.page/media_1.png', name: 'one.png', type: 'img > png', usageCount: 2 },
  { url: 'https://main--site--org.aem.page/media_2.png', name: 'two.png', type: 'img > png', usageCount: 1 },
];

describe('media reference counts', () => {
  it('counts distinct documents across URL variants and ignores standalone rows', () => {
    const rows = [
      { url: 'https://main--site--org.aem.live/media_abc.svg#width=1200&height=300', doc: '/a.md', timestamp: 1 },
      { url: 'https://main--site--org.preview.da.live/media_abc.svg', doc: '/a.md', timestamp: 2 },
      { url: 'https://main--site--org.aem.page/media_abc.svg', doc: '/b.md', timestamp: 3 },
      { url: 'https://main--site--org.aem.page/media_abc.svg', doc: '', timestamp: 4 },
    ];
    const { uniqueItems, usageIndex } = buildMediaIndexStructures(rows);
    expect(uniqueItems).to.have.length(1);
    expect(usageIndex.get('media_abc.svg').map((row) => row.doc)).to.deep.equal(['/a.md', '/b.md']);
    expect(usageIndex.get('media_abc.svg')[0].timestamp).to.equal(2);
  });
});

async function waitForCards(el, count = MEDIA.length) {
  for (let i = 0; i < 50; i += 1) {
    if (i > 0 && el.shadowRoot.querySelectorAll('.media-open').length === count) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
  }
}

describe('nx-media-grid', () => {
  let el;

  beforeEach(async () => {
    el = document.createElement('nx-media-grid');
    el.org = 'org';
    el.repo = 'site';
    el.mediaData = MEDIA;
    el.style.height = '800px';
    document.body.append(el);
    await el.updateComplete;
    await waitForCards(el);
  });

  afterEach(() => {
    el.remove();
  });

  it('renders a labelled button to open media details on each card', () => {
    const buttons = el.shadowRoot.querySelectorAll('.media-card .media-open');
    expect(buttons.length).to.equal(MEDIA.length);
    const [first] = buttons;
    expect(first.tagName).to.equal('BUTTON');
    expect(first.getAttribute('type')).to.equal('button');
    expect(first.getAttribute('aria-label')).to.equal('View details for one.png');
  });

  it('opens media details with the keyboard', async () => {
    const opened = [];
    el.addEventListener('mediaClick', (e) => opened.push(e.detail.media));

    const btn = el.shadowRoot.querySelector('.media-open');
    btn.focus();
    await sendKeys({ press: 'Enter' });
    await sendKeys({ press: 'Space' });

    expect(opened).to.have.length(2);
    expect(opened[0]).to.equal(MEDIA[0]);
  });

  it('opens media details with the mouse', () => {
    const opened = [];
    el.addEventListener('mediaClick', (e) => opened.push(e.detail.media));
    el.shadowRoot.querySelector('.media-open').click();
    expect(opened).to.deep.equal([MEDIA[0]]);
  });

  it('logs the first protected thumbnail success and failure without exposing the URL', () => {
    const originalHref = window.location.href;
    const log = sinon.spy(console, 'log');
    try {
      window.history.replaceState({}, '', '/apps/media-library?debug=auth');
      el.usePreviewDaLive = true;
      const url = 'https://main--site--org.preview.da.live/media_1.png?private=value';
      el.logPreviewLoad(url, true);
      el.logPreviewLoad(url, true);
      el.logPreviewLoad(url, false);
      el.logPreviewLoad('https://example.com/image.jpg', false);
      const calls = log.getCalls().filter((call) => call.args[0].includes('protected preview image'));
      expect(calls).to.have.lengthOf(2);
      expect(calls[0].args[1]).to.deep.equal({ host: 'main--site--org.preview.da.live' });
      expect(calls[1].args[1]).to.deep.equal({ host: 'main--site--org.preview.da.live' });
    } finally {
      window.history.replaceState({}, '', originalHref);
      log.restore();
    }
  });

  it('reports a confirmed later protected-image denial, but not a missing or external image', async () => {
    const fetchStub = sinon.stub(window, 'fetch');
    try {
      fetchStub.onFirstCall().resolves(new Response(null, { status: 404 }));
      fetchStub.onSecondCall().resolves(new Response(null, { status: 401 }));
      el.usePreviewDaLive = true;
      const events = [];
      el.addEventListener('preview-access-error', (event) => events.push(event.detail));
      const first = 'https://main--site--org.preview.da.live/one.png';
      const second = 'https://main--site--org.preview.da.live/two.png';
      el.handleImageLoadError({ url: 'https://main--site--org.aem.page/one.png' }, first, first);
      el.handleImageLoadError({ url: 'https://main--site--org.aem.page/two.png' }, second, second);
      el.handleImageLoadError({ url: 'https://example.com/image.jpg' }, 'https://example.com/image.jpg', 'https://example.com/image.jpg');
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(fetchStub.callCount).to.equal(2);
      expect(events).to.deep.equal([{ authFailed: true, status: 401 }]);
    } finally {
      fetchStub.restore();
    }
  });

  it('requests a fresh access check if a later site image becomes protected', async () => {
    const fetchStub = sinon.stub(window, 'fetch').resolves(new Response(null, { status: 403 }));
    try {
      const events = [];
      el.addEventListener('preview-access-error', (event) => events.push(event.detail));
      const media = { url: 'https://main--site--org.aem.page/other.png' };
      el.handleImageLoadError(media, media.url, media.url);
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(events).to.deep.equal([{ recheckMedia: media }]);
    } finally {
      fetchStub.restore();
    }
  });
});
