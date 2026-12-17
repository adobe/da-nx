import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../../nx/blocks/loc/views/complete/complete.js';

const project = {
  org: 'adobe',
  site: 'geo',
  sourceLocations: ['/en'],
  options: { 'source.language': { location: '/en' } },
  urls: [
    { suppliedPath: '/en/foo', basePath: '/foo' },
    { suppliedPath: '/en/bar', basePath: '/bar' },
  ],
  langs: [
    { code: 'de', name: 'German', location: '/de', action: 'translate', translation: { status: 'complete', saved: 2 } },
    { code: 'fr', name: 'French', location: '/fr', action: 'translate', translation: { status: 'complete', saved: 2 } },
  ],
};

const toggle = async (el, details, open) => {
  const toggled = new Promise((resolve, reject) => {
    details.addEventListener('toggle', resolve, { once: true });
    setTimeout(() => reject(new Error('toggle event did not fire')), 1000);
  });
  details.open = open;
  await toggled;
  await el.updateComplete;
};

describe('nx-loc-complete', () => {
  let el;

  beforeEach(async () => {
    sinon.stub(customElements.get('nx-loc-complete').prototype, 'loadConfetti');
    el = document.createElement('nx-loc-complete');
    el.project = project;
    document.body.append(el);
    await el.updateComplete;
  });

  afterEach(() => {
    el.remove();
    sinon.restore();
  });

  it('renders groups collapsed without page rows', () => {
    const groups = el.shadowRoot.querySelectorAll('.page-group');
    expect(groups.length).to.equal(2);
    expect([...groups].every((group) => !group.open)).to.be.true;
    expect(el.shadowRoot.querySelectorAll('nx-loc-url-details').length).to.equal(0);
  });

  it('mounts rows only for the opened group', async () => {
    const [de] = el.shadowRoot.querySelectorAll('.page-group');
    await toggle(el, de, true);

    expect(el._openGroups.has('de-translate')).to.be.true;
    const rows = de.querySelectorAll('nx-loc-url-details');
    expect([...rows].map((row) => row.path)).to.deep.equal(['/adobe/geo/de/foo', '/adobe/geo/de/bar']);
    expect([...de.querySelectorAll('.page-path')].map((p) => p.textContent)).to.deep.equal(['/de/foo', '/de/bar']);
    expect(el.shadowRoot.querySelectorAll('nx-loc-url-details').length).to.equal(2);
  });

  it('removes rows when the group closes', async () => {
    const [de] = el.shadowRoot.querySelectorAll('.page-group');
    await toggle(el, de, true);
    await toggle(el, de, false);

    expect(el._openGroups.has('de-translate')).to.be.false;
    expect(el.shadowRoot.querySelectorAll('nx-loc-url-details').length).to.equal(0);
  });
});
