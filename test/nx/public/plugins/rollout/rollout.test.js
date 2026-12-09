// Covers both nx and nx2 rollout plugins (parametrized below).
import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import nxGetPrefixDetails from '../../../../../nx/public/plugins/rollout/index.js';
import nx2GetPrefixDetails from '../../../../../nx2/public/plugins/rollout/index.js';

const CONFIG = {
  config: { data: [{ key: 'source.language', value: 'English' }] },
  languages: {
    data: [
      { name: 'English', location: '/', locales: '/en-us, /en-ca' },
      { name: 'French', location: '/fr-fr', locales: '/fr-ca' },
      { name: 'German', location: '/de' },
    ],
  },
};

/**
 * Build a translate config with the given languages.
 * @param {object[]} data - Language rows.
 * @param {object} [config] - Config sheet.
 * @returns {object} Translate config.
 */
const withLanguages = (data, config = CONFIG.config) => ({ config, languages: { data } });

describe('Rollout plugin getPrefixDetails', () => {
  const originalFetch = window.fetch;

  /**
   * Stub fetch to return the given config JSON.
   * @param {object} conf - Translate config.
   */
  const mockConf = (conf) => {
    window.fetch = async () => ({ json: async () => conf });
  };

  afterEach(() => {
    window.fetch = originalFetch;
  });

  [
    ['nx', nxGetPrefixDetails],
    ['nx2', nx2GetPrefixDetails],
  ].forEach(([name, getPrefixDetails]) => {
    describe(name, () => {
      const run = (path) => getPrefixDetails('org', 'repo', 'token', path);

      it('Returns null when the translate config cannot be fetched', async () => {
        window.fetch = async () => { throw new Error('network'); };
        expect(await run('/page')).to.be.null;
      });

      it('Lists the source language locales for a root page', async () => {
        mockConf(CONFIG);
        const details = await run('/page');
        expect(details.currPrefix).to.equal('/');
        expect(details.isSourceStore).to.be.false;
        expect(details.prefixes.map((p) => p.path)).to.deep.equal(['/en-us', '/en-ca']);
        expect(details.prefixes[0]).to.deep.include({
          active: true,
          source: '/org/repo/page.html',
          destination: '/org/repo/en-us/page.html',
          edit: '/org/repo/en-us/page',
        });
      });

      it('Targets the source language store for a root page', async () => {
        mockConf(withLanguages([{ name: 'English', location: '/langstore/en', locales: '/en-us' }]));
        const details = await run('/page');
        expect(details.currPrefix).to.equal('/');
        expect(details.isSourceStore).to.be.true;
        expect(details.prefixes).to.have.length(1);
        expect(details.prefixes[0]).to.deep.include({
          path: '/langstore/en',
          source: '/org/repo/page.html',
          destination: '/org/repo/langstore/en/page.html',
        });
      });

      it('Returns no prefixes for a root page when the source language has no locales', async () => {
        mockConf(withLanguages([{ name: 'English', location: '/' }]));
        expect(await run('/page')).to.deep.equal({
          currPrefix: '/',
          prefixes: [],
          isSourceStore: false,
          smartOverwrite: false,
        });
      });

      it('Returns no prefixes for a root page when the source language locales are empty', async () => {
        mockConf(withLanguages([{ name: 'English', location: '/', locales: '' }]));
        expect(await run('/page')).to.deep.equal({
          currPrefix: '/',
          prefixes: [],
          isSourceStore: false,
          smartOverwrite: false,
        });
      });

      it('Lists the language locales for a page under a language location', async () => {
        mockConf(CONFIG);
        const details = await run('/fr-fr/page');
        expect(details.currPrefix).to.equal('/fr-fr');
        expect(details.prefixes).to.have.length(1);
        expect(details.prefixes[0]).to.deep.include({
          path: '/fr-ca',
          source: '/org/repo/fr-fr/page.html',
          destination: '/org/repo/fr-ca/page.html',
        });
      });

      it('Returns no prefixes for a page under a language without locales', async () => {
        mockConf(CONFIG);
        expect(await run('/de/page')).to.deep.equal({ currPrefix: '/de', prefixes: [], smartOverwrite: false });
      });

      it('Flags a page under a locale', async () => {
        mockConf(CONFIG);
        expect(await run('/en-ca/page')).to.deep.equal({
          currPrefix: '/en-ca',
          prefixes: [],
          isLocale: true,
          smartOverwrite: false,
        });
      });

      it('Returns no prefixes when no source language is configured', async () => {
        mockConf({ ...CONFIG, config: { data: [] } });
        expect(await run('/page')).to.deep.equal({ currPrefix: null, prefixes: [], smartOverwrite: false });
      });

      it('Returns no prefixes when the source language is not in the languages sheet', async () => {
        mockConf(withLanguages([{ name: 'French', location: '/fr-fr', locales: '/fr-ca' }]));
        expect(await run('/page')).to.deep.equal({ currPrefix: null, prefixes: [], smartOverwrite: false });
      });
    });
  });
});

describe('rollout plugin report', () => {
  let DaRollout;

  before(async () => {
    const localFetch = window.fetch;
    sinon.stub(window, 'fetch').callsFake((resource, opts) => (String(resource).startsWith('https://da.live/')
      ? Promise.resolve(new Response(''))
      : localFetch(resource, opts)));
    ({ default: DaRollout } = await import('../../../../../nx/public/plugins/rollout/rollout.js'));
    customElements.define('test-da-rollout', class extends DaRollout {
      async getRolloutInfo() {
        this._prefixes = this.prefixes;
      }
    });
  });

  after(() => {
    sinon.restore();
  });

  it('links destinations where upstream reordered blocks', async () => {
    const el = document.createElement('test-da-rollout');
    el.prefixes = [{
      path: '/apac', active: true, status: 'success', keptLocal: 1, removedUpstream: 1, reordered: true, edit: '/org/site/apac/page',
    }];
    document.body.append(el);
    await el.updateComplete;
    const links = [...el.shadowRoot.querySelectorAll('.review-link')];
    expect(links.map((link) => link.textContent)).to.deep.equal(['upstream reordered blocks']);
    expect(links.every((link) => link.getAttribute('href') === 'https://da.live/edit#/org/site/apac/page')).to.be.true;
    el.remove();
  });

  it('reports kept-local and manual-review counts and an incomplete page', async () => {
    const el = document.createElement('test-da-rollout');
    el.prefixes = [{
      path: '/apac', active: true, status: 'success', keptLocal: 2, unmarkable: 1, outcome: 'incomplete', edit: '/org/site/apac/page',
    }];
    document.body.append(el);
    await el.updateComplete;
    const labels = [...el.shadowRoot.querySelectorAll('.skipped-count')].map((span) => span.textContent);
    expect(labels).to.deep.equal(['2 kept local (upstream changed)', '1 needs manual review', 'incomplete']);
    expect(el.shadowRoot.querySelector('.review-link')).to.be.null;
    el.remove();
  });
});
