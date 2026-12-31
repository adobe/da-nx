import { expect } from '@esm-bundle/chai';
import { sendKeys, sendMouse } from '@web/test-runner-commands';
import sinon from 'sinon';
import { getDedupeKey } from '../../../nx/blocks/media-library/core/urls.js';
import { buildMediaIndexStructures } from '../../../nx/blocks/media-library/ui/data.js';
import '../../../nx/blocks/media-library/ui/views/grid/grid.js';

const MEDIA = [
  { url: 'https://main--site--org.aem.page/media_1.png', name: 'one.png', type: 'img > png', usageCount: 2, originalPath: '["/images/one.png","/images/banner.png"]' },
  { url: 'https://main--site--org.aem.page/media_2.png', name: 'two.png', type: 'img > png', usageCount: 1, originalPath: '["/images/two.png","/images/alternate.png"]' },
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

  it('keeps the latest activity together across references and standalone entries', () => {
    const rows = [
      {
        url: '/media_abc.png', doc: '/a.md', timestamp: 10, modifiedTimestamp: 100, operation: 'ingest', user: 'Alex',
      },
      { url: '/media_abc.png', doc: '', timestamp: 30, operation: 'reuse', user: 'Sam' },
      { url: '/media_abc.png', doc: '/b.md', timestamp: 20, operation: 'ingest', user: 'Lee' },
    ];
    const { uniqueItems, usageIndex } = buildMediaIndexStructures(rows);
    expect(uniqueItems[0].lastActivity).to.deep.equal({
      timestamp: 30, operation: 'reuse', user: 'Sam',
    });
    expect(usageIndex.get('/media_abc.png')).to.have.length(2);
    expect(rows.every((row) => !Object.hasOwn(row, 'lastActivity'))).to.equal(true);
  });
});

describe('media result ordering', () => {
  it('sorts the displayed names naturally without mutating results', async () => {
    const { sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { url: '/media_a.png', name: 'a.png', displayName: 'Photo 10.png' },
      { url: '/media_z.png', name: 'z.png', displayName: 'photo 2.png' },
    ];
    expect(sortMediaResults({ mediaData, key: 'name', direction: 'asc' }))
      .to.deep.equal([mediaData[1], mediaData[0]]);
    expect(mediaData[0].name).to.equal('a.png');
  });

  it('uses Grid file formats and sorts them alphabetically in either direction', async () => {
    const { getMediaCategoryLabel, sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { url: '/media_photo.jpg', type: 'image' },
      { url: '/media_icon.svg', type: 'image' },
      { url: '/media_clip.mp4', type: 'video' },
      { url: '/guide.pdf', type: 'document' },
      { url: '/fragments/card', type: 'fragment' },
      { url: '/media_photo.PNG?width=96#preview', type: 'image' },
      { url: '/media_photo.jpeg', type: 'image' },
    ];
    expect(mediaData.map((media) => getMediaCategoryLabel({ media })))
      .to.deep.equal(['JPG', 'SVG', 'MP4', 'PDF', 'Fragment', 'PNG', 'JPEG']);
    const expected = [
      mediaData[4], mediaData[6], mediaData[0], mediaData[2],
      mediaData[3], mediaData[5], mediaData[1],
    ];
    expect(sortMediaResults({ mediaData, key: 'type', direction: 'asc' })).to.deep.equal(expected);
    expect(sortMediaResults({ mediaData, key: 'type', direction: 'desc' }))
      .to.deep.equal([...expected].reverse());
  });

  it('sorts reference counts numerically and keeps unknown values last in either direction', async () => {
    const { sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [{ usageCount: '2' }, { usageCount: 10 }, {}];
    expect(sortMediaResults({ mediaData, key: 'references', direction: 'desc' }))
      .to.deep.equal([mediaData[1], mediaData[0], mediaData[2]]);
    expect(sortMediaResults({ mediaData, key: 'references', direction: 'asc' }))
      .to.deep.equal(mediaData);
  });

  it('sorts by activity time rather than unrelated modified time and retains equal-value order', async () => {
    const { sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { timestamp: 30, modifiedTimestamp: 10 },
      { timestamp: 20 },
      { timestamp: 20 },
      {},
    ];
    expect(sortMediaResults({ mediaData, key: 'updated', direction: 'desc' }))
      .to.deep.equal(mediaData);
    expect(sortMediaResults({ mediaData, key: 'updated', direction: 'asc' }))
      .to.deep.equal([mediaData[1], mediaData[2], mediaData[0], mediaData[3]]);
  });

  it('distinguishes external types using the selected site rather than AEM domains alone', async () => {
    const { getMediaCategoryLabel, sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { url: 'https://example.com/image.jpg', type: 'image' },
      { url: 'https://main--other--org.aem.page/media_photo.jpg', type: 'image' },
      { url: 'https://main--site--org.preview.da.live/media_photo.jpg', type: 'image' },
      { url: '/guide.pdf', type: 'document' },
      { url: 'https://example.com/guide.pdf', type: 'document' },
      { url: 'https://vimeo.com/1084537', type: 'video' },
    ];
    expect(mediaData.map((media) => getMediaCategoryLabel({ media, org: 'org', repo: 'site' })))
      .to.deep.equal(['External JPG', 'External JPG', 'JPG', 'PDF', 'External PDF', 'External Video']);
    expect(sortMediaResults({
      mediaData, key: 'type', direction: 'asc', org: 'org', repo: 'site',
    })).to.deep.equal([
      mediaData[0], mediaData[1], mediaData[4], mediaData[5], mediaData[2], mediaData[3],
    ]);
  });

  it('keeps category fallbacks when a file format is unavailable', async () => {
    const { getMediaCategoryLabel } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { url: '/image', type: 'image' },
      { url: 'https://example.com/image', type: 'image' },
      { url: 'https://example.com/article', type: 'link' },
    ];
    expect(mediaData.map((media) => getMediaCategoryLabel({ media, org: 'org', repo: 'site' })))
      .to.deep.equal(['Image', 'External image', 'External asset']);
  });

  it('sorts by the compact external names shown in List without changing URLs', async () => {
    const { sortMediaResults } = await import('../../../nx/blocks/media-library/ui/sort.js');
    const mediaData = [
      { url: 'https://youtu.be/example?si=preserve', displayName: 'https://youtu.be/example?si=preserve', type: 'video' },
      { url: 'https://example.com/aaa/report.pdf?download=1', type: 'document' },
      { url: 'https://player.vimeo.com/video/1084537?h=preserve', type: 'video' },
      { url: 'https://example.com/splash.jpg', type: 'image' },
    ];
    expect(sortMediaResults({
      mediaData, key: 'name', direction: 'asc', org: 'org', repo: 'site',
    })).to.deep.equal([mediaData[1], mediaData[3], mediaData[2], mediaData[0]]);
    expect(mediaData[0].url).to.equal('https://youtu.be/example?si=preserve');
  });
});

async function waitForLayout(predicate) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
  }
  throw new Error('Virtualized layout did not reach the expected state');
}

function getContrast(foreground, background) {
  const luminance = (color) => color.match(/[\d.]+/g).slice(0, 3)
    .map((value) => Number(value) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

describe('nx-media-grid', () => {
  let el;
  let originalFetch;

  beforeEach(async () => {
    originalFetch = window.fetch;
    window.fetch = (href, options) => {
      if (typeof href === 'string'
        && /^https:\/\/main--site--org\.aem\.page\/media_[12]\.png(?:[?#]|$)/.test(href)) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return originalFetch(href, options);
    };
    el = document.createElement('nx-media-grid');
    el.org = 'org';
    el.repo = 'site';
    el.mediaData = MEDIA;
    el.style.height = '800px';
    document.body.append(el);
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-card').length === MEDIA.length);
  });

  afterEach(() => {
    sinon.stub(el, 'handleImageLoadError');
    el.remove();
    window.fetch = originalFetch;
  });

  it('adopts List-only styles lazily without duplicating them on switches or reconnects', async () => {
    const listSheets = () => el.shadowRoot.adoptedStyleSheets
      .filter((sheet) => [...sheet.cssRules].some((rule) => rule.selectorText === '.media-row'));
    expect(listSheets()).to.have.length(0);
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    expect(listSheets()).to.have.length(1);
    const [listSheet] = listSheets();
    expect(el.shadowRoot.adoptedStyleSheets.at(-1)).to.equal(listSheet);
    for (const mode of ['grid', 'list', 'grid', 'list']) {
      el.viewMode = mode;
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
    }
    el.remove();
    document.body.append(el);
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    expect(listSheets()).to.deep.equal([listSheet]);
    expect(el.shadowRoot.querySelector('.media-row').getBoundingClientRect().height).to.equal(76);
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

  it('shows Grid source names beside Copy and supports keyboard pinning without opening details', async () => {
    const card = el.shadowRoot.querySelector('.media-card');
    const source = card.querySelector('.source-info-button');
    expect(source).not.to.equal(null);
    expect(source.getAttribute('aria-label')).to.equal('File names for one.png');
    expect(source.nextElementSibling).to.equal(card.querySelector('.share-button'));
    expect(el.listView).to.equal(undefined);
    const opened = sinon.spy();
    el.addEventListener('mediaClick', opened);
    card.querySelector('.media-open').focus();
    await waitForLayout(() => getComputedStyle(source).visibility === 'visible');
    await sendKeys({ press: 'Tab' });
    expect(el.shadowRoot.activeElement).to.equal(source);
    await waitForLayout(() => el.shadowRoot.querySelector('nx-popover')?.open);
    const popover = el.shadowRoot.querySelector('nx-popover');
    expect(popover.querySelector('strong').textContent).to.equal('File names');
    expect([...popover.querySelectorAll('li')].map((item) => item.textContent))
      .to.deep.equal(['one.png', 'banner.png']);
    await sendKeys({ press: 'Enter' });
    source.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    expect(el._sourcePinned).to.equal(true);
    expect(popover.open).to.equal(true);
    expect(source.getAttribute('aria-expanded')).to.equal('true');
    expect(opened.called).to.equal(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(popover.open).to.equal(false);
    source.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await waitForLayout(() => popover.open);
    el.shadowRoot.querySelector('.media-main').dispatchEvent(new Event('scroll'));
    expect(popover.open).to.equal(false);
  });

  it('keeps Grid source actions limited to genuine aliases without changing references or Copy', async () => {
    el.mediaData = [{
      ...MEDIA[0],
      usageCount: 4,
      originalPath: '["/.page-one/one.png","/.page-two/one.png","/media_abc123.png"]',
    }, { url: 'https://youtu.be/example', type: 'video' }];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-card').length === 2);
    const cards = [...el.shadowRoot.querySelectorAll('.media-card')];
    expect(el.shadowRoot.querySelector('.media-card .source-info-button')).to.equal(null);
    expect(cards[0].querySelector('.media-used').textContent).to.equal('4');
    const copied = [];
    el.addEventListener('mediaCopy', (event) => copied.push(event.detail.media.url));
    cards[0].querySelector('.share-button').click();
    expect(copied).to.deep.equal([MEDIA[0].url]);
    el.mediaData = [...el.mediaData, MEDIA[1]];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-card').length === 3);
    expect(el.shadowRoot.querySelectorAll('.media-card .source-info-button')).to.have.length(1);
  });

  it('closes a pinned Grid source popup when switching views and reopens it from List', async () => {
    const source = el.shadowRoot.querySelector('.media-card .source-info-button');
    expect(source).not.to.equal(null);
    source.click();
    await waitForLayout(() => el.shadowRoot.querySelector('nx-popover')?.open);
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    const popover = el.shadowRoot.querySelector('nx-popover');
    expect(popover.open).to.equal(false);
    el.shadowRoot.querySelector('.media-row .source-info-button').focus();
    await waitForLayout(() => popover.open);
    expect([...popover.querySelectorAll('li')].map((item) => item.textContent))
      .to.deep.equal(['one.png', 'banner.png']);
    el.viewMode = 'grid';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-card').length === MEDIA.length);
    expect(popover.open).to.equal(false);
  });

  ['light', 'dark'].forEach((scheme) => {
    it(`keeps Grid source icons readable and aligned beside Copy in ${scheme} mode`, async () => {
      el.style.colorScheme = scheme;
      const card = el.shadowRoot.querySelector('.media-card');
      const source = card.querySelector('.source-info-button');
      expect(source).not.to.equal(null);
      card.querySelector('.media-open').focus();
      await waitForLayout(() => getComputedStyle(source).visibility === 'visible');
      await el.loadIcons();
      const originalStyles = document.adoptedStyleSheets;
      const tokens = el.shadowRoot.adoptedStyleSheets
        .find((sheet) => sheet.path?.endsWith('/nx2/styles/styles.css'));
      document.adoptedStyleSheets = [...originalStyles, tokens];
      try {
        const copyBounds = card.querySelector('.share-button').getBoundingClientRect();
        const sourceBounds = source.getBoundingClientRect();
        expect(sourceBounds.right).to.be.at.most(copyBounds.left);
        expect(sourceBounds.left).to.be.at.least(card.getBoundingClientRect().left);
        expect(copyBounds.right).to.be.at.most(card.getBoundingClientRect().right);
        expect(sourceBounds.bottom).to.be.closeTo(copyBounds.bottom, 0.5);
        const icon = source.querySelector('svg');
        expect(icon.getBBox().width).to.be.greaterThan(0);
        expect(getContrast(getComputedStyle(icon).color, getComputedStyle(source).backgroundColor))
          .to.be.at.least(3);
      } finally {
        document.adoptedStyleSheets = originalStyles;
      }
    });
  });

  it('renders List rows with small renditions and reuses open/copy events', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    const row = el.shadowRoot.querySelector('.media-row');
    expect(row).not.to.equal(null);
    expect(row.getBoundingClientRect().height).to.equal(76);
    expect(row.getBoundingClientRect().width).to.be.closeTo(el.shadowRoot.querySelector('.media-main').clientWidth, 0.5);
    expect(el.shadowRoot.querySelector('.media-card')).to.equal(null);
    expect(row.querySelector('img').sizes).to.equal('48px');
    expect(row.querySelector('img').src).to.include('?width=96&');
    expect(row.querySelector('source').srcset).to.include('width=48&');
    expect(row.querySelector('source').srcset).not.to.include('width=400&');
    expect(row.querySelector('.list-type').textContent.trim()).to.equal('PNG');
    expect(row.querySelector('.list-compact-meta').textContent.trim()).to.equal('PNG');
    expect(row.querySelector('.list-name-cell .source-info-button')).not.to.equal(null);
    expect(row.querySelector('.list-name-cell .share-button')).not.to.equal(null);
    expect(el.shadowRoot.querySelectorAll('[role="columnheader"]')).to.have.length(4);
    const opened = [];
    const copied = [];
    el.addEventListener('mediaClick', (e) => opened.push(e.detail.media));
    el.addEventListener('mediaCopy', (e) => copied.push(e.detail.media));
    row.querySelector('.media-open').click();
    row.querySelector('.share-button').click();
    expect(opened).to.deep.equal([MEDIA[0]]);
    expect(copied).to.deep.equal([MEDIA[0]]);
  });

  it('omits the reference count label when unknown while preserving zero counts', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.mediaData = MEDIA.map((media, index) => ({
      ...media, usageCount: index ? 0 : undefined,
    }));
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 2);
    const cells = [...el.shadowRoot.querySelectorAll('.media-row .list-references')];
    expect(cells[0].textContent.trim()).to.equal('-');
    expect(cells[0].hasAttribute('aria-label')).to.equal(false);
    expect(cells[1].textContent.trim()).to.equal('0');
    expect(cells[1].getAttribute('aria-label')).to.equal('0 references');
  });

  it('shows Last activity using matching event fields and honest fallbacks', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    const timestamp = Date.UTC(2026, 11, 10, 12);
    el.mediaData = [
      { url: '/media_1.png', timestamp, modifiedTimestamp: timestamp + 100000, operation: 'ingest', user: ' Alex ' },
      { url: '/media_2.png', timestamp, operation: 'reuse' },
      { url: '/activity/3', timestamp, operation: 'unrecognized', user: 'unknown' },
      { url: '/activity/4', modifiedTimestamp: timestamp, operation: 'ingest', user: 'Not the uploader' },
      { url: '/activity/5', timestamp: 'invalid', operation: 'reuse', user: 'Sam' },
    ];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 5);
    const cells = [...el.shadowRoot.querySelectorAll('.media-row .list-updated')];
    expect(el.shadowRoot.querySelector('[data-sort-key="updated"]').textContent.trim())
      .to.equal('Last activity');
    expect(cells.slice(0, 4).map((cell) => cell.querySelector('.list-activity-action').textContent))
      .to.deep.equal(['Uploaded by Alex', 'Reused', 'Activity logged', 'Activity logged']);
    expect(cells.slice(0, 4).map((cell) => cell.querySelector('time').dateTime))
      .to.deep.equal(Array(4).fill(new Date(timestamp).toISOString()));
    expect(cells[4].textContent.trim()).to.equal('No activity recorded');
    expect(cells[4].querySelector('time')).to.equal(null);
    expect(cells[4].title).to.equal('No activity recorded');
    expect(cells[3].title).not.to.include('Not the uploader');
    expect(cells[0].title).to.include('Uploaded by Alex');
  });

  [
    { width: 900, gap: 48, referenceGap: 4 },
    { width: 650, gap: 44, referenceGap: 0 },
    { width: 480 },
  ].forEach(({ width, gap, referenceGap }) => {
    it(`aligns List headers, columns and fixed actions with long names at ${width}px`, async () => {
      el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
      el.viewMode = 'list';
      el.style.width = `${width}px`;
      el.mediaData = [
        { ...MEDIA[0], displayName: 'short.png' },
        { ...MEDIA[1], displayName: `${'a-very-long-image-name-'.repeat(12)}.png` },
      ];
      await el.updateComplete;
      await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
      const [short, long] = [...el.shadowRoot.querySelectorAll('.media-row')];
      ['.source-info-button', '.share-button'].forEach((selector) => {
        const first = short.querySelector(selector).getBoundingClientRect();
        const second = long.querySelector(selector).getBoundingClientRect();
        expect(second.left).to.be.closeTo(first.left, 0.5);
        expect(second.width).to.equal(32);
        expect(second.right).to.be.at.most(long.querySelector('.list-name-cell')
          .getBoundingClientRect().right);
      });
      const name = long.querySelector('.list-name');
      expect(name.scrollWidth).to.be.greaterThan(name.clientWidth);
      expect(name.getBoundingClientRect().right).to.be.at.most(long
        .querySelector('.source-info-button').getBoundingClientRect().left);
      const references = long.querySelector('.list-references').getBoundingClientRect();
      const referencesHeading = el.shadowRoot.querySelector('[data-sort-key="references"]')
        .getBoundingClientRect();
      expect(referencesHeading.left).to.be.at.least(references.left);
      expect(referencesHeading.right).to.be.at.most(references.right);
      if (width === 480) {
        expect(references.left)
          .to.be.at.least(long.querySelector('.list-name-cell').getBoundingClientRect().right);
      } else {
        const type = long.querySelector('.list-type').getBoundingClientRect();
        const action = long.querySelector('.share-button').getBoundingClientRect();
        const typeHeading = el.shadowRoot.querySelector('[data-sort-key="type"]')
          .getBoundingClientRect();
        expect(type.left - action.right).to.be.closeTo(gap, 0.5);
        expect(type.width).to.be.at.least(99.5);
        expect(typeHeading.left).to.be.closeTo(type.left, 0.5);
        expect(references.width).to.be.closeTo(80, 0.5);
        expect(references.left - type.right).to.be.closeTo(referenceGap, 0.5);
      }
    });
  });

  [
    { scheme: 'light', legacy: false },
    { scheme: 'dark', legacy: false },
    { scheme: 'light', legacy: true },
    { scheme: 'dark', legacy: true },
  ].forEach(({ scheme, legacy }) => {
    it(`keeps List text and actions readable before and during interaction in ${scheme} mode${legacy ? ' with legacy tokens' : ''}`, async () => {
      el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
      el.viewMode = 'list';
      el.style.width = '900px';
      el.style.colorScheme = scheme;
      await el.updateComplete;
      await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
      const originalStyles = document.adoptedStyleSheets;
      const tokens = el.shadowRoot.adoptedStyleSheets
        .find((sheet) => sheet.path?.endsWith('/nx2/styles/styles.css'));
      const { loadStyle } = await import('../../../nx2/utils/utils.js');
      const legacyTokens = legacy
        ? [await loadStyle(new URL('../../../nx/public/sl/styles.css', import.meta.url).href)] : [];
      document.adoptedStyleSheets = [...originalStyles, tokens, ...legacyTokens];
      try {
        await sendMouse({ type: 'move', position: [0, 0] });
        const row = el.shadowRoot.querySelector('.media-row');
        const copy = row.querySelector('.share-button');
        const source = row.querySelector('.source-info-button');
        const checkContrast = () => {
          const background = getComputedStyle(row).backgroundColor;
          const header = el.shadowRoot.querySelector('.list-header');
          expect(getContrast(getComputedStyle(header).color, background), 'List header contrast')
            .to.be.at.least(4.5);
          ['.list-name', '.list-updated'].forEach((selector) => {
            expect(
              getContrast(getComputedStyle(row.querySelector(selector)).color, background),
              `${scheme} ${selector} contrast`,
            ).to.be.at.least(4.5);
          });
          const buttonBackground = getComputedStyle(copy).backgroundColor;
          expect(
            getContrast(
              getComputedStyle(copy.querySelector('svg')).color,
              buttonBackground === 'rgba(0, 0, 0, 0)' ? background : buttonBackground,
            ),
          `${scheme} Copy icon contrast`,
          ).to.be.at.least(3);
          const sourceBackground = getComputedStyle(source).backgroundColor;
          const sourceColor = getComputedStyle(source.querySelector('svg')).color;
          expect(
            getContrast(
              sourceColor,
              sourceBackground === 'rgba(0, 0, 0, 0)' ? background : sourceBackground,
            ),
            `${scheme} File names icon contrast`,
          ).to.be.at.least(3);
          expect(getContrast(sourceColor, background))
            .to.be.lessThan(getContrast(getComputedStyle(copy.querySelector('svg')).color, background));
        };
        checkContrast();
        row.querySelector('.media-open').focus();
        checkContrast();
        const bounds = copy.getBoundingClientRect();
        await sendMouse({
          type: 'move',
          position: [Math.round(bounds.x + bounds.width / 2),
            Math.round(bounds.y + bounds.height / 2)],
        });
        checkContrast();
        const sourceBounds = source.getBoundingClientRect();
        await sendMouse({
          type: 'move',
          position: [Math.round(sourceBounds.x + sourceBounds.width / 2),
            Math.round(sourceBounds.y + sourceBounds.height / 2)],
        });
        checkContrast();
      } finally {
        document.adoptedStyleSheets = originalStyles;
        await sendMouse({ type: 'move', position: [0, 0] });
      }
    });
  });

  it('exposes accessible sort directions and disables changes during progressive loading', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.sortKey = 'name';
    el.sortDirection = 'asc';
    await el.updateComplete;
    const changes = [];
    el.addEventListener('sort-change', (event) => changes.push(event.detail));
    const name = el.shadowRoot.querySelector('[data-sort-key="name"]');
    expect(name.parentElement.getAttribute('aria-sort')).to.equal('ascending');
    expect([...el.shadowRoot.querySelectorAll('.sort-icon')]
      .filter((icon) => getComputedStyle(icon).display !== 'none')).to.have.length(4);
    el.style.width = '665px';
    el.sortKey = 'updated';
    await el.updateComplete;
    expect([...el.shadowRoot.querySelectorAll('.sort-icon')]
      .filter((icon) => icon.getBoundingClientRect().width > 0)).to.have.length(3);
    expect(el.shadowRoot.querySelector('[data-sort-key="references"]').parentElement
      .getAttribute('aria-sort')).to.equal('none');
    el.sortKey = 'name';
    await el.updateComplete;
    name.click();
    el.shadowRoot.querySelector('[data-sort-key="references"]').click();
    expect(changes).to.deep.equal([
      { key: 'name', direction: 'desc' },
      { key: 'references', direction: 'desc' },
    ]);
    const headingOpacity = getComputedStyle(name).opacity;
    el.sortDisabled = true;
    await el.updateComplete;
    expect(name.disabled).to.equal(true);
    expect(getComputedStyle(name).opacity).to.equal(headingOpacity);
    name.click();
    expect(changes).to.have.length(2);
  });

  it('shows distinct cached source names on hover and click without opening media details', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.mediaData = [{
      ...MEDIA[0],
      originalPath: JSON.stringify([
        '/images/one.png', '/.page/one.png', '/alternate/banner.png', '/media/media_abc123.png',
      ]),
    }, MEDIA[1]];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    const opened = sinon.spy();
    el.addEventListener('mediaClick', opened);
    const info = el.shadowRoot.querySelector('.source-info-button');
    expect(info.getAttribute('aria-label')).to.equal('File names for one.png');
    await el.loadIcons();
    expect(info.querySelector('use').getAttribute('href')).to.equal('#Smock_Duplicate_18_N');
    expect(info.querySelector('svg').getBBox().width).to.be.greaterThan(0);
    info.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await el.updateComplete;
    const popover = el.shadowRoot.querySelector('nx-popover');
    await waitForLayout(() => popover.open);
    expect([...popover.querySelectorAll('li')].map((item) => item.textContent))
      .to.deep.equal(['one.png', 'banner.png']);
    expect(popover.querySelector('strong').textContent).to.equal('File names');
    info.click();
    info.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    expect(popover.open).to.equal(true);
    el.shadowRoot.querySelectorAll('.source-info-button')[1]
      .dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await el.updateComplete;
    expect([...popover.querySelectorAll('li')].map((item) => item.textContent))
      .to.deep.equal(['one.png', 'banner.png']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(popover.open).to.equal(false);
    info.focus();
    await waitForLayout(() => popover.open);
    el.shadowRoot.querySelector('.media-main').dispatchEvent(new Event('scroll'));
    expect(popover.open).to.equal(false);
    expect(opened.called).to.equal(false);
  });

  it('does not present repeated page-local filenames as aliases or change reference counts', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.mediaData = [{
      ...MEDIA[0],
      usageCount: 4,
      originalPath: JSON.stringify([
        '/.page-one/one.png', '/.page-two/one.png', '/.page-three/one.png', '/media/media_abc123.png',
      ]),
    }, MEDIA[1]];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 2);
    const [singleName, aliases] = el.shadowRoot.querySelectorAll('.media-row');
    expect(singleName.querySelector('.source-info-button')).to.equal(null);
    expect(singleName.querySelector('.list-references').textContent).to.equal('4');
    expect(aliases.querySelector('.source-info-button')).not.to.equal(null);
    expect(singleName.querySelector('.share-button').getBoundingClientRect().left)
      .to.be.closeTo(aliases.querySelector('.share-button').getBoundingClientRect().left, 0.5);
  });

  it('does not fetch original-only images or preload videos in List', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.mediaData = [
      { url: 'https://example.com/image.jpg', type: 'image' },
      { url: '/media_icon.svg', type: 'image' },
      { url: '/media_video.mp4', type: 'video' },
      { url: 'https://www.youtube.com/watch?v=example', type: 'video' },
    ];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 4);
    expect(el.shadowRoot.querySelectorAll('.media-row')).to.have.length(4);
    expect(el.shadowRoot.querySelector('img, video, iframe')).to.equal(null);
  });

  it('uses compact external names and keeps the original URL in source info and Copy', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    const media = {
      url: 'https://youtu.be/example?si=preserve',
      type: 'video',
      displayName: 'https://youtu.be/example?si=preserve',
    };
    el.mediaData = [
      media,
      { url: 'https://player.vimeo.com/video/1084537?h=preserve', type: 'video' },
      { url: 'https://example.com/images/sample-local-pdf.pdf', type: 'document' },
    ];
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 3);
    const rows = [...el.shadowRoot.querySelectorAll('.media-row')];
    expect(rows.map((row) => row.querySelector('.list-name').textContent.trim()))
      .to.deep.equal(['YouTube - example', 'Vimeo - 1084537', 'sample-local-pdf.pdf']);
    expect(rows.map((row) => row.querySelector('.list-type').textContent.trim()))
      .to.deep.equal(['External Video', 'External Video', 'External PDF']);
    const copied = [];
    el.addEventListener('mediaCopy', (event) => copied.push(event.detail.media.url));
    rows[0].querySelector('.share-button').click();
    expect(copied).to.deep.equal([media.url]);
    expect(rows[0].querySelector('.source-info-button use').getAttribute('href'))
      .to.equal('#S2_Icon_InfoCircle_20_N');
    rows[0].querySelector('.source-info-button').click();
    await el.updateComplete;
    const popover = el.shadowRoot.querySelector('nx-popover');
    await waitForLayout(() => popover.open);
    expect([...popover.querySelectorAll('li')].map((item) => item.textContent))
      .to.deep.equal([media.url]);
    expect(popover.querySelector('strong')?.textContent).to.equal('Source');
    expect(popover.textContent).not.to.include('YouTube - example');
    expect(popover.textContent).not.to.include('External asset');
    expect(el.shadowRoot.querySelector('img, video, iframe')).to.equal(null);
  });

  it('keeps keyed List rows during progressive updates and retains failed-thumbnail rows', async () => {
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === MEDIA.length);
    const row = el.shadowRoot.querySelector('.media-row');
    el.mediaData = [...MEDIA, { ...MEDIA[0], url: '/media_3.png', name: 'three.png' }];
    el.resultsBusy = true;
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 3);
    expect(el.shadowRoot.querySelector('.media-row')).to.equal(row);
    el._failedPreviewKeys.add('media_1.png');
    el.requestUpdate();
    await el.updateComplete;
    expect(el.getVisibleMediaData()).to.have.length(3);
    expect(row.querySelector('img')).to.equal(null);
    expect(el.shadowRoot.querySelector('[aria-busy="true"]')).not.to.equal(null);
  });

  it('paints active and inactive sort icons rather than empty SVG boxes', async () => {
    sinon.stub(el, 'renderMediaPreview').returns('');
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await el.loadIcons();
    const icons = [...el.shadowRoot.querySelectorAll('.sort-icon')];
    expect(icons).to.have.length(4);
    icons.forEach((icon) => {
      expect(icon.getBBox().width).to.be.greaterThan(0);
      expect(icon.getBBox().height).to.be.greaterThan(0);
    });
  });

  it('does not duplicate icon definitions across concurrent loads and view switches', async () => {
    sinon.stub(el, 'renderMediaPreview').returns('');
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await Promise.all([el.loadIcons(), el.loadIcons()]);
    el.viewMode = 'grid';
    await el.updateComplete;
    el.viewMode = 'list';
    await el.updateComplete;
    await el.loadIcons();
    expect(el.shadowRoot.querySelectorAll('#S2_Icon_ArrowDown_20_N')).to.have.length(1);
    expect(el.shadowRoot.querySelectorAll('#Smock_Copy_18_N')).to.have.length(1);
    expect(el.shadowRoot.querySelectorAll('#Smock_Duplicate_18_N')).to.have.length(1);
  });

  it('retains failed Grid resources instead of attempting the entire library', async () => {
    const attempted = new Set();
    sinon.stub(el, 'renderMediaPreview').callsFake((media) => {
      const key = getDedupeKey(media.url);
      if (!el._failedPreviewKeys.has(key)) {
        attempted.add(key);
        queueMicrotask(() => {
          el.handleImageLoadError(media, 'https://example.com/preview.png', 'data:image/png;base64,invalid');
        });
      }
      return '';
    });
    el.mediaData = Array.from({ length: 1553 }, (_, i) => ({
      ...MEDIA[0], url: `/media_failure-${i}.png`,
    }));
    await el.updateComplete;
    await waitForLayout(() => attempted.size > 100
      || (el._failedPreviewKeys.size > 0
        && el.getVisibleMediaData().length === 1553));
    expect(attempted.size).to.be.lessThan(100);
    expect(el.getVisibleMediaData()).to.have.length(1553);
    expect(el.shadowRoot.querySelector('.media-card')).not.to.equal(null);
  });

  it('replaces failed previews with placeholders without retrying on view switches', async () => {
    el.mediaData = [MEDIA[0]];
    await el.updateComplete;
    el._failedPreviewKeys.add('media_1.png');
    el.requestUpdate();
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.media-card .placeholder-full')).not.to.equal(null);
    expect(el.shadowRoot.querySelector('img')).to.equal(null);
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 1);
    expect(el.shadowRoot.querySelector('.media-row')).not.to.equal(null);
    expect(el.shadowRoot.querySelector('img')).to.equal(null);
    el.viewMode = 'grid';
    await el.updateComplete;
    await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-card').length === 1);
    expect(el.shadowRoot.querySelector('.media-card')).not.to.equal(null);
    expect(el.shadowRoot.querySelector('img')).to.equal(null);
  });

  ['sort', 'layout switch'].forEach((operation) => {
    it(`does not replay a completed ${operation} anchor when tabbing to source information`, async () => {
      sinon.stub(el, 'renderMediaPreview').returns('');
      el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
      el.viewMode = operation === 'sort' ? 'list' : 'grid';
      el.mediaData = Array.from({ length: 60 }, (_, i) => ({
        ...MEDIA[0], url: `/media_${i}.png`, name: `image-${i}.png`,
      }));
      await el.updateComplete;
      await waitForLayout(() => el.shadowRoot.querySelector('.media-open')
        ?.getAttribute('aria-label') === 'View details for image-0.png');
      if (operation === 'sort') {
        el.sortKey = 'name';
        el.sortDirection = 'asc';
      } else {
        el.viewMode = 'list';
      }
      await el.updateComplete;
      const scroller = el.shadowRoot.querySelector('.media-main');
      await waitForLayout(() => Math.abs(scroller.scrollHeight - el.mediaData.length * 76) < 2);
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      scroller.scrollTop = 472;
      const bounds = scroller.getBoundingClientRect();
      const row = [...el.shadowRoot.querySelectorAll('.media-row')].find((item) => {
        const rect = item.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
      expect(row).not.to.equal(undefined);
      row.querySelector('.media-open').focus();
      const info = row.querySelector('.source-info-button');
      const before = scroller.scrollTop;
      expect(before).to.be.greaterThan(0);
      await sendKeys({ press: 'Tab' });
      await el.updateComplete;
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      expect(el.shadowRoot.activeElement).to.equal(info);
      expect(scroller.scrollTop).to.be.closeTo(before, 1);
      expect(info.getBoundingClientRect().top).to.be.at.least(bounds.top);
      expect(info.getBoundingClientRect().bottom).to.be.at.most(bounds.bottom);
      el.viewMode = 'grid';
      await el.updateComplete;
      await waitForLayout(() => {
        const viewport = el.shadowRoot.querySelector('.media-main').getBoundingClientRect();
        return [...el.shadowRoot.querySelectorAll('.media-card')].some((item) => {
          const rect = item.getBoundingClientRect();
          return item.dataset.mediaKey === row.dataset.mediaKey
            && rect.bottom > viewport.top && rect.top < viewport.bottom;
        });
      });
    });
  });

  it('keeps a scrolled asset visible when switching between List and Grid', async () => {
    sinon.stub(el, 'renderMediaPreview').returns('');
    el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
    el.viewMode = 'list';
    el.mediaData = Array.from({ length: 60 }, (_, i) => ({
      ...MEDIA[0], url: `/media_${i}.png`, name: `image-${i}.png`,
    }));
    await el.updateComplete;
    const scroller = el.shadowRoot.querySelector('.media-main');
    await waitForLayout(() => Math.abs(scroller.scrollHeight - el.mediaData.length * 76) < 2);
    const pageScroll = document.scrollingElement.scrollTop;
    scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    scroller.scrollTop = 1596;
    await waitForLayout(() => [...el.shadowRoot.querySelectorAll('.media-row')]
      .some((row) => row.querySelector('.media-open').getAttribute('aria-label') === 'View details for image-21.png'));
    const bounds = scroller.getBoundingClientRect();
    const anchor = [...el.shadowRoot.querySelectorAll('.media-row')]
      .find((row) => row.getBoundingClientRect().bottom > bounds.top);
    const name = anchor.querySelector('.media-open').getAttribute('aria-label');
    expect(name).not.to.equal('View details for image-0.png');
    el.viewMode = 'grid';
    await el.updateComplete;
    await waitForLayout(() => {
      const viewport = el.shadowRoot.querySelector('.media-main').getBoundingClientRect();
      return [...el.shadowRoot.querySelectorAll('.media-card')].some((item) => {
        const rect = item.getBoundingClientRect();
        return item.querySelector('.media-open').getAttribute('aria-label') === name
          && rect.bottom > viewport.top && rect.top < viewport.bottom;
      });
    });
    const card = [...el.shadowRoot.querySelectorAll('.media-card')]
      .find((item) => item.querySelector('.media-open').getAttribute('aria-label') === name);
    expect(card, `Missing anchored asset: ${name}`).not.to.equal(undefined);
    const viewport = el.shadowRoot.querySelector('.media-main').getBoundingClientRect();
    expect(card.getBoundingClientRect().bottom).to.be.greaterThan(viewport.top);
    expect(card.getBoundingClientRect().top).to.be.lessThan(viewport.bottom);
    [0, 1, 2, 3].forEach((i) => el._failedPreviewKeys.add(`media_${i}.png`));
    el.requestUpdate();
    await el.updateComplete;
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    await waitForLayout(() => {
      const rect = card.getBoundingClientRect();
      return rect.bottom > viewport.top && rect.top < viewport.bottom;
    });
    el.viewMode = 'list';
    await el.updateComplete;
    await waitForLayout(() => {
      const { top } = el.shadowRoot.querySelector('.media-main').getBoundingClientRect();
      const first = [...el.shadowRoot.querySelectorAll('.media-row')]
        .find((row) => row.getBoundingClientRect().bottom > top);
      return first?.querySelector('.media-open').getAttribute('aria-label') === name;
    });
    expect(document.scrollingElement.scrollTop).to.equal(pageScroll);
  });

  it('does not scroll the surrounding page when ordering visible rows', async () => {
    const outer = document.createElement('div');
    outer.style.cssText = 'height: 400px; overflow: auto;';
    const spacer = document.createElement('div');
    spacer.style.height = '80px';
    document.body.append(outer);
    outer.append(spacer, el);
    try {
      sinon.stub(el, 'renderMediaPreview').returns('');
      el.listView = await import('../../../nx/blocks/media-library/ui/views/grid/list.js');
      el.viewMode = 'list';
      await el.updateComplete;
      await waitForLayout(() => el.shadowRoot.querySelectorAll('.media-row').length === 2);
      el.mediaData = [...MEDIA].reverse();
      el.sortKey = 'name';
      el.sortDirection = 'desc';
      await el.updateComplete;
      await waitForLayout(() => el.shadowRoot.querySelector('.media-row .media-open')
        ?.getAttribute('aria-label') === 'View details for two.png');
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      expect(outer.scrollTop).to.equal(0);
    } finally {
      document.body.append(el);
      outer.remove();
    }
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
});

describe('nx-media-grid image load errors', () => {
  let el;

  // No media: a real image that fails late would add its own check.
  beforeEach(() => {
    el = document.createElement('nx-media-grid');
    el.org = 'org';
    el.repo = 'site';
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

  it('requests a fresh access check if a later site image cannot be checked', async () => {
    const fetchStub = sinon.stub(window, 'fetch').rejects(new TypeError('Failed to fetch'));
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
