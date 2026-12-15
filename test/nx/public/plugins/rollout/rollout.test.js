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
      const run = (path) => getPrefixDetails('org', 'repo', (...args) => window.fetch(...args), path);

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

  it('labels a destination left without a sync point', async () => {
    const el = document.createElement('test-da-rollout');
    el.prefixes = [{
      path: '/apac', active: true, status: 'success', outcome: 'no-sync-point',
    }];
    document.body.append(el);
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.skipped-count').textContent).to.equal('no sync point');
    el.remove();
  });

  describe('with the SDK fetch', () => {
    const CONF = {
      config: { data: [{ key: 'source.language', value: 'English' }] },
      languages: { data: [{ name: 'English', location: '/en', locales: '/apac' }] },
    };
    const mount = (respond) => {
      const seen = [];
      const el = document.createElement('da-rollout');
      el.org = 'wired-org';
      el.repo = 'wired-site';
      el.path = '/en/page';
      el.daFetch = async (url, opts = {}) => {
        seen.push(`${opts.method || 'GET'} ${new URL(url).pathname}`);
        return respond(String(url));
      };
      return { el, seen };
    };

    it('reads the translate config and the rollout source through it', async () => {
      const { el, seen } = mount((url) => {
        if (url.endsWith('/.da/translate.json')) return new Response(JSON.stringify(CONF));
        if (url.endsWith('/.da/rollout-placeholders.json')) return new Response(JSON.stringify({ data: [] }));
        return new Response('<body><main><p>{{x}}</p></main></body>');
      });
      document.body.append(el);
      await el.getRolloutInfo();
      expect(el._prefixes.map((prefix) => prefix.destination)).to.deep.equal(['/wired-org/wired-site/apac/page.html']);
      el.copy = { mergeCopy: async (prefix) => { prefix.status = 'success'; } };
      const form = document.createElement('form');
      form.innerHTML = '<input name="behavior" value="merge"><input name="label" value="">';
      await el.handleRollout({ preventDefault: () => {}, target: form });
      expect(seen).to.include.members([
        'GET /source/wired-org/wired-site/.da/translate.json',
        'GET /source/wired-org/wired-site/en/page.html',
      ]);
      el.remove();
    });

    it('shows no targets for a site without a translate config', async () => {
      const { el } = mount((url) => new Response('', { status: url.includes('/ping/') ? 200 : 404 }));
      el.connectedCallback = () => {};
      const error = await el.getRolloutInfo().then(() => null, (e) => e.message);
      expect(error).to.equal(null);
      expect(el._prefixes).to.equal(undefined);
    });
  });

  it('links destinations where upstream removed an edited block or reordered blocks', async () => {
    const el = document.createElement('test-da-rollout');
    el.prefixes = [{
      path: '/apac', active: true, status: 'success', skipped: 1, removedUpstream: 1, reordered: true, edit: '/org/site/apac/page',
    }];
    document.body.append(el);
    await el.updateComplete;
    const links = [...el.shadowRoot.querySelectorAll('.review-link')];
    expect(links.map((link) => link.textContent)).to.deep.equal(['upstream removed an edited block', 'upstream reordered blocks']);
    expect(links.every((link) => link.getAttribute('href') === 'https://da.live/edit#/org/site/apac/page')).to.be.true;
    el.remove();
  });
});
