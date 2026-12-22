import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { render } from 'da-lit';
import { setImsDetails } from '../../../../nx/utils/daFetch.js';
import { saveErrorsToError } from '../../../../nx/blocks/loc/views/translate/translate.js';
import * as google from '../../../../nx/blocks/loc/connectors/google/index.js';
import { copy } from '../../../../nx/blocks/loc/utils/utils.js';
import '../../../../nx/blocks/loc/views/actions/actions.js';

function createTranslateEl() {
  const el = document.createElement('nx-loc-translate');
  // Stand-in for renderRoot, avoiding connectedCallback's service setup.
  el.renderRoot = document.createElement('div');
  return el;
}

describe('NxLocTranslate - update() message guard', () => {
  it('keeps a local connector error visible through an incidental parent message prop change', () => {
    const el = createTranslateEl();
    el._message = { text: 'Failed to save/start GlobalLink submission.', type: 'error' };
    el.message = undefined;

    el.update(new Map([['message', { text: 'Saving...' }]]));

    expect(el._message).to.deep.equal({ text: 'Failed to save/start GlobalLink submission.', type: 'error' });
  });

  it('keeps a local error through the parent transient "Saving..." message', () => {
    const el = createTranslateEl();
    el._message = { text: 'Connector failed.', type: 'error' };
    el.message = { text: 'Saving...', transient: true };

    el.update(new Map([['message', undefined]]));

    expect(el._message).to.deep.equal({ text: 'Connector failed.', type: 'error' });
  });

  it('replaces a local error with a non-error parent message', () => {
    const el = createTranslateEl();
    el._message = { text: 'Connector failed.', type: 'error' };
    el.message = { text: 'Project loaded.' };

    el.update(new Map([['message', undefined]]));

    expect(el._message).to.deep.equal({ text: 'Project loaded.' });
  });

  it('still applies a newer error pushed down from the parent', () => {
    const el = createTranslateEl();
    el._message = { text: 'Failed to save/start GlobalLink submission.', type: 'error' };
    el.message = { text: 'A different error occurred.', type: 'error' };

    el.update(new Map([['message', { text: 'Saving...' }]]));

    expect(el._message).to.deep.equal({ text: 'A different error occurred.', type: 'error' });
  });

  it('syncs down the parent message as usual when there is no local error', () => {
    const el = createTranslateEl();
    el._message = { text: 'Saving...' };
    el.message = undefined;

    el.update(new Map([['message', { text: 'Saving...' }]]));

    expect(el._message).to.equal(undefined);
  });
});

describe('NxLocTranslate - Send All retry', () => {
  it('keeps source errors visible when Google has nothing to send', async () => {
    const el = createTranslateEl();
    const lang = { code: 'fr', name: 'French' };
    const source = { suppliedPath: '/page', error: '/page has unmerged changes.' };
    el._service = { connector: google };
    el._translateLangs = [lang];
    el._urls = [source];
    el._options = {};
    el.getBaseTranslationConf = async () => ({
      langs: [lang],
      urls: [source],
      langsWithUrls: [{ ...lang, urls: [source] }],
      options: el._options,
    });

    await el.handleSendAll();

    expect(el._urlErrors).to.deep.equal([source]);
    expect(lang.translation).to.equal(undefined);
  });

  [false, true].forEach((managed) => {
    it(`clears the previous error before retrying with managed status ${managed}`, async () => {
      const el = createTranslateEl();
      el._service = { connector: { supportsManagedStatus: managed } };
      el._message = { text: 'Previous submission failed.', type: 'error' };
      const state = {};
      const failure = new Error('Could not prepare translation.');
      el.getBaseTranslationConf = async () => {
        state.message = el._message;
        state.busy = el._sendAllBusy;
        throw failure;
      };

      await el.handleSendAll();

      expect(state.message).to.equal(undefined);
      expect(state.busy).to.equal(true);
      expect(el._sendAllBusy).to.equal(false);
      expect(el._message).to.deep.equal({ text: failure.message, type: 'error' });
    });
  });
});

describe('NxLocTranslate - Send All saves finished languages', () => {
  [false, true].forEach((managed) => {
    it(`waits for the save and shows its errors with managed status ${managed}`, async () => {
      const el = createTranslateEl();
      el._service = {
        connector: { supportsManagedStatus: managed, sendAllLanguages: async () => {} },
      };
      el.getBaseTranslationConf = async () => ({ langs: [], langsWithUrls: [], urls: [] });
      let saveDone = false;
      el.checkAndSaveLangs = async () => {
        await new Promise((resolve) => { setTimeout(resolve, 10); });
        saveDone = true;
        throw saveErrorsToError([{ text: 'Error saving French (/a): 500' }]);
      };

      await el.handleSendAll();

      expect(saveDone).to.equal(true);
      expect(el._sendAllBusy).to.equal(false);
      expect(el._message).to.deep.equal({ text: 'Error saving French (/a): 500', type: 'error' });
    });
  });
});

describe('saveErrorsToError', () => {
  const errors = (count) => Array.from({ length: count }, (_, i) => ({ text: `Error ${i + 1}` }));

  it('uses the only error as the message', () => {
    const error = saveErrorsToError(errors(1));
    expect(error.message).to.equal('Error 1');
    expect(error.items).to.equal(undefined);
  });

  it('lists up to five errors', () => {
    const error = saveErrorsToError(errors(5));
    expect(error.message).to.equal('5 items failed to save:');
    expect(error.items).to.deep.equal(['Error 1', 'Error 2', 'Error 3', 'Error 4', 'Error 5']);
  });

  it('summarizes errors past the first five', () => {
    const error = saveErrorsToError(errors(100));
    expect(error.message).to.equal('100 items failed to save:');
    expect(error.items).to.have.length(6);
    expect(error.items[5]).to.equal('…and 95 more.');
  });
});

describe('NxLocTranslate - Get status errors', () => {
  const setup = (statusMessage, saveMessage) => {
    const el = createTranslateEl();
    el._service = {
      connector: { getStatusAll: async () => el.handleMessage(statusMessage) },
    };
    el.getBaseTranslationConf = async () => ({ langs: [], urls: [] });
    el.checkAndSaveLangs = async () => {
      el.handleMessage({ text: 'Checking for languages to save' });
      el.handleMessage(saveMessage);
    };
    el.handleSaveLangs = () => {};
    return el;
  };

  it('keeps a status error visible after checking languages to save', async () => {
    const error = { type: 'error', text: 'Translated reported 2 failures:', items: ['a', 'b'] };
    const el = setup(error, undefined);

    await el.handleGetStatus();

    expect(el._message).to.equal(error);
  });

  it('shows both the connector error and a newer error from saving languages', async () => {
    const saveError = { type: 'error', text: 'Save failed.' };
    const el = setup({ type: 'error', text: 'Status failed.' }, saveError);

    await el.handleGetStatus();

    expect(el._message).to.deep.equal({
      text: 'Status failed.',
      type: 'error',
      items: ['Save failed.'],
    });
  });

  it('clears the message when status had no error', async () => {
    const el = setup(undefined, undefined);

    await el.handleGetStatus();

    expect(el._message).to.equal(undefined);
  });

  it('shows save errors and still persists the status', async () => {
    const el = setup(undefined, undefined);
    el.checkAndSaveLangs = async () => {
      throw saveErrorsToError([{ text: 'Error saving French (/a): 500' }, { text: 'Error saving German (/a): 500' }]);
    };
    let persisted = 0;
    el.handleSaveLangs = () => { persisted += 1; };

    await el.handleGetStatus();

    expect(el._message).to.deep.equal({
      text: '2 items failed to save:',
      type: 'error',
      items: ['Error saving French (/a): 500', 'Error saving German (/a): 500'],
    });
    expect(el._getStatusBusy).to.equal(false);
    expect(persisted).to.equal(1);
  });
});

describe('NxLocTranslate - combined status messages', () => {
  [false, true].forEach((managed) => {
    ['error', 'warning'].forEach((type) => {
      it(`keeps a new ${type} callback with managed status ${managed}`, async () => {
        const el = createTranslateEl();
        const status = { text: 'Connector feedback.', type };
        el._message = { ...status };
        el._service = {
          connector: {
            supportsManagedStatus: managed,
            getStatusAll: async () => el.handleMessage(status),
          },
        };
        el.getBaseTranslationConf = async () => ({
          langs: [],
          actions: { saveState: async () => {} },
        });
        el.checkAndSaveLangs = async () => el.handleMessage(undefined);
        el.handleSaveLangs = async () => {};

        await el.handleGetStatus();

        expect(el._message).to.equal(status);
      });

      it(`keeps a connector ${type} alongside waiting errors with managed status ${managed}`, async () => {
        const el = createTranslateEl();
        const status = {
          text: type === 'error' ? 'Video delivery failed.' : 'GLaaS rate limit (HTTP 429). Try again later.',
          type,
          items: ['Connector detail.'],
        };
        const waiting = {
          text: '8 source page errors are blocking dependent languages:',
          type: 'error',
          items: ['Waiting page 1', 'Waiting page 2', 'Waiting page 3', 'Waiting page 4', 'Waiting page 5', '…and 3 more.'],
        };
        const saveState = sinon.stub().resolves();
        el._service = {
          connector: {
            supportsManagedStatus: managed,
            getStatusAll: async () => {
              if (managed) return { message: status };
              el.handleMessage(status);
              return undefined;
            },
          },
        };
        el.getBaseTranslationConf = async () => ({ langs: [], actions: { saveState } });
        el.checkAndSaveLangs = async () => el.handleMessage(waiting);
        el.handleSaveLangs = saveState;

        await el.handleGetStatus();

        expect(el._message).to.deep.equal({
          text: status.text,
          type: 'error',
          items: [...status.items, waiting.text, ...waiting.items],
        });
        expect(saveState.calledOnce).to.be.true;
        expect(el._getStatusBusy).to.be.false;
      });

      it(`keeps a connector ${type} when saving succeeds with managed status ${managed}`, async () => {
        const el = createTranslateEl();
        const status = { text: 'Connector feedback.', type };
        el._service = {
          connector: {
            supportsManagedStatus: managed,
            getStatusAll: async () => {
              if (managed) return { message: status };
              el.handleMessage(status);
              return undefined;
            },
          },
        };
        el.getBaseTranslationConf = async () => ({
          langs: [],
          actions: { saveState: async () => {} },
        });
        el.checkAndSaveLangs = async () => el.handleMessage(undefined);
        el.handleSaveLangs = async () => {};

        await el.handleGetStatus();

        expect(el._message).to.equal(status);
      });
    });

    it(`shows connector feedback when saving throws with managed status ${managed}`, async () => {
      const el = createTranslateEl();
      const status = { text: 'Connector delivery failed.', type: 'error' };
      el._service = {
        connector: {
          supportsManagedStatus: managed,
          getStatusAll: async () => {
            if (managed) return { message: status };
            el.handleMessage(status);
            return undefined;
          },
        },
      };
      el.getBaseTranslationConf = async () => ({
        langs: [],
        actions: { saveState: async () => {} },
      });
      el.checkAndSaveLangs = async () => { throw new Error('Save failed.'); };
      el.handleSaveLangs = async () => {};

      await el.handleGetStatus();

      expect(el._message).to.deep.equal({
        text: status.text,
        type: 'error',
        items: ['Save failed.'],
      });
    });
  });
});

describe('NxLocTranslate - service link', () => {
  const renderLink = (service) => {
    const el = createTranslateEl();
    el._options = { service };
    const target = document.createElement('p');
    render(el.renderServiceLink(), target);
    return target;
  };

  it('links the service name when the connector set a link', () => {
    const target = renderLink({ name: 'Translated', link: 'https://os.translated.com/orgs/1/request-groups/id_order_group/g' });
    const a = target.querySelector('a');
    expect(a.textContent).to.equal('Translated');
    expect(a.href).to.equal('https://os.translated.com/orgs/1/request-groups/id_order_group/g');
    expect(a.target).to.equal('_blank');
  });

  it('shows the plain service name without a link', () => {
    const target = renderLink({ name: 'Translated' });
    expect(target.querySelector('a')).to.equal(null);
    expect(target.textContent).to.equal('Translated');
  });
});

describe('NxLocTranslate - waiting language errors', () => {
  let originalFetch;

  beforeEach(() => {
    setImsDetails('test-token');
    originalFetch = globalThis.fetch;
    window.location.hash = '#/org/site';
    globalThis.fetch = sinon.stub().callsFake(async (url) => {
      if (url.includes('/.da/translate')) {
        const json = async () => ({ config: { data: [] } });
        return { ok: true, status: 200, headers: new Headers(), json };
      }
      const text = async () => '<p class="da-diff-added">hola</p>';
      return { ok: true, status: 200, headers: new Headers(), text };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sinon.restore();
  });

  [false, true].forEach((managed) => {
    it(`clears a waiting error after pages are fixed with managed status ${managed}`, async () => {
      const el = createTranslateEl();
      const connector = {
        supportsManagedStatus: managed,
        getStatusAll: sinon.stub().resolves(),
        dnt: { addDnt: async (c) => c },
        sendAllLanguages: sinon.stub().resolves(),
      };
      const urls = [{ suppliedPath: '/en/page' }];
      const catalan = {
        name: 'Catalan',
        code: 'ca',
        waitingFor: { name: 'Spanish', code: 'es', location: '/es' },
        translation: { status: 'waiting' },
      };
      const conf = {
        org: 'org',
        site: 'site',
        urls,
        langs: [{ name: 'Spanish', code: 'es', translation: { status: 'complete', saved: 1 } }, catalan],
        options: {},
        sourceLocations: ['/en'],
        actions: { sendMessage: el.handleMessage.bind(el), saveState: async () => {} },
      };
      el._service = { connector };
      el._translateLangs = [];
      el._options = {};
      el._urls = urls;
      el.getBaseTranslationConf = async () => conf;
      el.handleSaveLangs = async () => {};

      await el.checkAndSaveLangs(conf);

      const waiting = {
        text: 'Catalan is waiting on Spanish: /es/page.html has unmerged changes. Please resolve before translating.',
        type: 'error',
      };
      expect(connector.sendAllLanguages.called).to.be.false;
      expect(el._message).to.deep.equal(waiting);

      await el.handleGetStatus();

      expect(el._message).to.deep.equal(waiting);
      expect(connector.sendAllLanguages.called).to.be.false;

      globalThis.fetch.callsFake(async (url) => {
        if (url.includes('/.da/translate')) {
          const json = async () => ({ config: { data: [] } });
          return { ok: true, status: 200, headers: new Headers(), json };
        }
        return { ok: true, status: 200, headers: new Headers(), text: async () => '<p>hola</p>' };
      });

      await el.handleGetStatus();

      expect(el._message).to.equal(undefined);
      expect(connector.sendAllLanguages.calledOnce).to.be.true;
      expect(catalan.waitingFor).to.equal(undefined);
      expect(catalan.translation.status).to.equal('not started');
    });
  });

  [
    { pageCount: 5, languageCount: 1 },
    { pageCount: 20, languageCount: 2 },
  ].forEach(({ pageCount, languageCount }) => {
    it(`lists at most five of ${pageCount * languageCount} waiting errors`, async () => {
      const el = createTranslateEl();
      const connector = {
        dnt: { addDnt: async (content) => content },
        sendAllLanguages: sinon.stub().resolves(),
      };
      const urls = Array.from({ length: pageCount }, (_, i) => ({ suppliedPath: `/en/page-${i}` }));
      const dependents = [
        { name: 'Catalan', code: 'ca' },
        { name: 'Galician', code: 'gl' },
      ].slice(0, languageCount).map((lang) => ({
        ...lang,
        waitingFor: { name: 'Spanish', code: 'es', location: '/es' },
        translation: { status: 'waiting' },
      }));
      const conf = {
        org: 'org',
        site: 'site',
        urls,
        langs: [{ name: 'Spanish', code: 'es', translation: { status: 'complete', saved: pageCount } }, ...dependents],
        options: {},
        sourceLocations: ['/en'],
      };
      el._service = { connector };
      el._translateLangs = [];
      el._options = {};
      el._urls = urls;

      await el.checkAndSaveLangs(conf);

      const total = pageCount * languageCount;
      const items = Array.from({ length: 5 }, (_, i) => (
        `Catalan is waiting on Spanish: /es/page-${i}.html has unmerged changes. Please resolve before translating.`
      ));
      if (total > 5) items.push(`…and ${total - 5} more.`);
      expect(el._message).to.deep.equal({
        text: `${total} source page errors are blocking dependent languages:`,
        type: 'error',
        items,
      });
      expect(connector.sendAllLanguages.called).to.be.false;
      expect(dependents.every((lang) => lang.translation.status === 'waiting')).to.be.true;

      const actions = document.createElement('nx-loc-actions');
      actions.message = el._message;
      const root = document.createElement('div');
      render(actions.renderMessage(), root);

      expect(root.querySelector('.message > p').textContent).to.equal(el._message.text);
      expect([...root.querySelectorAll('li')].map((li) => li.textContent)).to.deep.equal(items);
    });
  });

  it('keeps dependent submission failures alongside blocked source errors', async () => {
    const el = createTranslateEl();
    globalThis.fetch.callsFake(async (url) => {
      if (url.includes('/.da/translate')) {
        const json = async () => ({ config: { data: [] } });
        return { ok: true, status: 200, headers: new Headers(), json };
      }
      const html = url.includes('/es/') ? '<p>hola</p>' : '<p class="da-diff-added">bonjour</p>';
      return { ok: true, status: 200, headers: new Headers(), text: async () => html };
    });
    const connector = {
      dnt: { addDnt: async (content) => content },
      sendAllLanguages: sinon.stub().callsFake(async ({ actions }) => {
        actions.sendMessage({ text: 'Unable to submit Catalan.', type: 'error', items: ['Upload failed.'] });
        actions.sendMessage({ text: 'Checking remaining languages' });
      }),
    };
    const urls = [{ suppliedPath: '/en/page' }];
    const catalan = {
      name: 'Catalan',
      code: 'ca',
      waitingFor: { name: 'Spanish', code: 'es', location: '/es' },
      translation: { status: 'waiting' },
    };
    const canadianFrench = {
      name: 'Canadian French',
      code: 'fr-ca',
      waitingFor: { name: 'French', code: 'fr', location: '/fr' },
      translation: { status: 'waiting' },
    };
    const conf = {
      org: 'org',
      site: 'site',
      urls,
      langs: [
        { name: 'Spanish', code: 'es', translation: { status: 'complete', saved: 1 } },
        { name: 'French', code: 'fr', translation: { status: 'complete', saved: 1 } },
        catalan,
        canadianFrench,
      ],
      options: {},
      sourceLocations: ['/en'],
      actions: { sendMessage: el.handleMessage.bind(el), saveState: async () => {} },
    };
    el._service = { connector };
    el._translateLangs = [];
    el._options = {};
    el._urls = urls;

    await el.checkAndSaveLangs(conf);

    expect(connector.sendAllLanguages.calledOnce).to.be.true;
    expect(catalan.translation.status).to.equal('waiting');
    expect(canadianFrench.translation.status).to.equal('waiting');
    expect(el._message).to.deep.equal({
      text: 'Unable to submit Catalan.',
      type: 'error',
      items: [
        'Upload failed.',
        'Canadian French is waiting on French: /fr/page.html has unmerged changes. Please resolve before translating.',
      ],
    });
  });
});

describe('NxLocTranslate - checkAndSaveLangs serialization', () => {
  it('runs overlapping calls one at a time', async () => {
    const el = createTranslateEl();
    const events = [];
    el.runCheckAndSaveLangs = async (conf) => {
      events.push(`start-${conf}`);
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      events.push(`end-${conf}`);
    };

    await Promise.all([el.checkAndSaveLangs('a'), el.checkAndSaveLangs('b')]);

    expect(events).to.deep.equal(['start-a', 'end-a', 'start-b', 'end-b']);
  });

  it('keeps running later calls after a rejection', async () => {
    const el = createTranslateEl();
    const calls = [];
    el.runCheckAndSaveLangs = async (conf) => {
      calls.push(conf);
      if (conf === 'a') throw new Error('boom');
    };

    const first = el.checkAndSaveLangs('a');
    const second = el.checkAndSaveLangs('b');

    let caught;
    try {
      await first;
    } catch (e) {
      caught = e;
    }
    await second;

    expect(caught.message).to.equal('boom');
    expect(calls).to.deep.equal(['a', 'b']);
  });
});

/**
 * Creates an unattached translate element with the collaborators of
 * `handleGetStatus` stubbed out.
 * @param {Object} params
 * @param {Function} params.getStatusAll - Stub for the connector's getStatusAll.
 * @returns {{ el: HTMLElement, calls: { saved: number } }} The element and call counters.
 */
function createEl({ getStatusAll }) {
  const el = document.createElement('nx-loc-translate');
  const calls = { saved: 0 };
  el._service = { connector: { getStatusAll } };
  el.getBaseTranslationConf = async () => ({ langs: [] });
  el.checkAndSaveLangs = async () => {};
  el.handleSaveLangs = () => { calls.saved += 1; };
  return { el, calls };
}

describe('Translate view handleGetStatus', () => {
  it('ignores a second call while a status check is in flight', async () => {
    let release;
    let started = 0;
    const getStatusAll = () => {
      started += 1;
      return new Promise((resolve) => { release = resolve; });
    };
    const { el, calls } = createEl({ getStatusAll });

    const first = el.handleGetStatus();
    await new Promise((resolve) => { setTimeout(resolve); });
    await el.handleGetStatus();
    expect(started).to.equal(1);

    release();
    await first;
    expect(calls.saved).to.equal(1);
  });

  it('allows another check once the previous one finishes', async () => {
    let started = 0;
    const { el } = createEl({ getStatusAll: async () => { started += 1; } });

    await el.handleGetStatus();
    await el.handleGetStatus();

    expect(started).to.equal(2);
  });

  it('clears the busy flag when the status check throws', async () => {
    let started = 0;
    const getStatusAll = async () => {
      started += 1;
      if (started === 1) throw new Error('boom');
    };
    const { el } = createEl({ getStatusAll });
    const messages = [];
    el.handleMessage = (message) => { messages.push(message); };

    await el.handleGetStatus();
    expect(messages).to.deep.equal([{ text: 'boom', type: 'error' }]);

    await el.handleGetStatus();
    expect(started).to.equal(2);
  });
});

describe('NxLocTranslate - Get status visibility', () => {
  const elWith = (translations) => {
    const el = document.createElement('nx-loc-translate');
    el._translateLangs = translations.map((translation, i) => ({ code: `l${i}`, translation }));
    return el;
  };

  it('offers Get status while a lang is still translating', () => {
    expect(elWith([{ status: '40% translated' }]).canGetStatus).to.equal(true);
  });

  it('offers Get status when every remaining lang has a pending cancel', () => {
    const el = elWith([{ status: 'cancelling', cancelPending: true }, { status: 'complete' }]);
    expect(el.incompleteLangs).to.equal(0);
    expect(el.canGetStatus).to.equal(true);
  });

  it('hides Get status when nothing is left to check', () => {
    expect(elWith([{ status: 'complete' }, { status: 'cancelled' }]).canGetStatus).to.equal(false);
  });
});

describe('NxLocTranslate - Google page errors', () => {
  const page = (idx) => ({ suppliedPath: `/page-${idx}`, basePath: `/page-${idx}` });
  const failedTranslation = {
    ...page(1), code: 'fr', status: 'error', error: 'Error translating /page-1 to fr - 500',
  };

  const setup = ({ pageErrors = [failedTranslation], saved, status = 'translated' } = {}) => {
    const el = createTranslateEl();
    const french = { code: 'fr', name: 'French', location: '/fr', translation: { status } };
    const urls = [page(0), page(1), page(2)];
    el._service = {
      connector: { getPageErrors: () => pageErrors, saveItems: async () => saved },
    };
    el._translateLangs = [french];
    el._urls = urls;
    el._options = { 'translate.conflict.behavior': 'overwrite', 'copy.conflict.behavior': 'overwrite' };
    const conf = {
      org: 'org', site: 'site', langs: [french], urls, actions: {},
    };
    return { el, conf };
  };

  const listedErrors = (el) => {
    const target = document.createElement('div');
    render(el.renderUrlErrors(), target);
    return [...target.querySelectorAll('.error-list p')].map((p) => p.textContent);
  };

  afterEach(() => {
    sinon.restore();
  });

  it('lists a failed translation once, not again as a save error', async () => {
    const { el, conf } = setup({
      saved: [{ ...page(0), status: 'success' }, failedTranslation, { ...page(2), status: 'success' }],
    });

    await el.runCheckAndSaveLangs(conf);

    expect(el._message).to.equal(undefined);
    expect(listedErrors(el)).to.deep.equal(['Error translating /page-1 to fr - 500']);
  });

  it('reports only real save failures as save errors', async () => {
    const { el, conf } = setup({
      saved: [
        { ...page(0), status: 'success' },
        failedTranslation,
        { ...page(2), status: 'error', error: 'Save failed (500)' },
      ],
    });

    let thrown;
    try {
      await el.runCheckAndSaveLangs(conf);
    } catch (error) {
      thrown = error;
    }

    expect(thrown.message).to.equal('Error saving French (/page-2): Save failed (500)');
    expect(listedErrors(el)).to.deep.equal(['Error translating /page-1 to fr - 500']);
  });

  it('keeps copy errors when Get status lists the page errors', async () => {
    const { el, conf } = setup({
      pageErrors: [],
      saved: [0, 1, 2].map((idx) => ({ ...page(idx), status: 'success' })),
    });
    el._urlErrors = [{ ...page(0), error: 'Error fetching content from /page-0 - 404' }];

    await el.runCheckAndSaveLangs(conf);

    expect(listedErrors(el)).to.deep.equal(['Error fetching content from /page-0 - 404']);
  });

  it('copies all after a page failed to translate', async () => {
    const { el, conf } = setup({ status: 'error' });
    await el.runCheckAndSaveLangs(conf);
    const german = { code: 'de', name: 'German', location: '/de', action: 'copy' };
    el._copyLangs = [german];
    el.project = {
      org: 'org', site: 'site', title: 'Proj', options: el._options, urls: el._urls, langs: [german],
    };
    const urls = el._urls.map((url) => ({ ...url, content: '<p>hi</p>' }));
    el.fetchUrls = async () => ({ langsWithUrls: [{ ...german, urls }], urls });
    const overwrite = sinon.stub(copy, 'overwriteCopy').resolves({ ok: true });

    await el.handleCopyAll();

    expect(overwrite.args.map(([url]) => url.destination)).to.deep.equal([
      '/org/site/de/page-0.html', '/org/site/de/page-1.html', '/org/site/de/page-2.html',
    ]);
    expect(german.copy).to.deep.equal({ saved: 3, status: 'complete' });
    expect(listedErrors(el)).to.deep.equal(['Error translating /page-1 to fr - 500']);
  });

  it('copies all once an earlier source error is fixed', async () => {
    const { el } = setup();
    const german = { code: 'de', name: 'German', location: '/de', action: 'copy' };
    el._copyLangs = [german];
    el.project = {
      org: 'org', site: 'site', title: 'Proj', options: el._options, urls: el._urls, langs: [german],
    };
    const fetched = (error) => {
      const urls = el._urls.map((url) => ({ ...url, content: '<p>hi</p>', ...(error ? { error } : {}) }));
      return async () => ({ langsWithUrls: [{ ...german, urls }], urls });
    };
    const overwrite = sinon.stub(copy, 'overwriteCopy').resolves({ ok: true });

    el.fetchUrls = fetched('Error fetching content - 404');
    await el.handleCopyAll();
    expect(overwrite.called).to.equal(false);
    expect(listedErrors(el)).to.have.lengthOf(3);

    el.fetchUrls = fetched();
    await el.handleCopyAll();
    expect(overwrite.callCount).to.equal(3);
    expect(listedErrors(el)).to.deep.equal([]);
  });

  it('clears earlier source errors when Translate all runs again', async () => {
    const { el, conf } = setup();
    el._urlErrors = [{ ...page(0), error: 'Error fetching content from /page-0 - 404' }];
    el._service.connector.sendAllLanguages = async () => {};
    el.getBaseTranslationConf = async () => ({ ...conf, langsWithUrls: [{ code: 'fr', urls: conf.urls }] });
    el.checkAndSaveLangs = async () => {};

    await el.handleSendAll();

    expect(el._message?.type).to.not.equal('error');
    expect(el._urlErrors).to.equal(undefined);
  });

  it('shows the message of a status check', async () => {
    const { el, conf } = setup();
    const message = { text: 'Duplicate the project.', type: 'error' };
    el._service.connector.getStatusAll = async () => ({ message });
    el.getBaseTranslationConf = async () => conf;
    el.checkAndSaveLangs = async () => {};
    el.handleSaveLangs = async () => {};

    await el.handleGetStatus();

    expect(el._message).to.deep.equal(message);
  });

  it('lists page errors next to the reason a dependent language is waiting', async () => {
    const { el, conf } = setup({ saved: [{ ...page(0), status: 'success' }, failedTranslation] });
    conf.langs.push(
      { code: 'es', name: 'Spanish', translation: { status: 'complete', saved: 3 } },
      {
        code: 'ca',
        name: 'Catalan',
        waitingFor: { name: 'Spanish', code: 'es', location: '/es' },
        translation: { status: 'waiting' },
      },
    );
    el._service.connector.dnt = { addDnt: async (content) => content };
    setImsDetails('test-token');
    sinon.stub(globalThis, 'fetch').callsFake(async (url) => {
      const json = async () => ({ config: { data: [] } });
      const text = async () => (url.includes('/es/page-0') ? '<p class="da-diff-added">hola</p>' : '<p>hola</p>');
      return { ok: true, status: 200, headers: new Headers(), json, text };
    });

    await el.runCheckAndSaveLangs(conf);

    expect(el._message).to.deep.equal({
      text: 'Catalan is waiting on Spanish: /es/page-0.html has unmerged changes. Please resolve before translating.',
      type: 'error',
    });
    expect(listedErrors(el)).to.deep.equal(['Error translating /page-1 to fr - 500']);
  });

  it('shows the message of a status check together with a save error', async () => {
    const { el, conf } = setup();
    el._service.connector.getStatusAll = async () => ({ message: { text: 'Duplicate the project.', type: 'error' } });
    el.getBaseTranslationConf = async () => conf;
    el.checkAndSaveLangs = async () => { throw new Error('Save failed.'); };
    el.handleSaveLangs = async () => {};

    await el.handleGetStatus();

    expect(el._message).to.deep.equal({
      text: 'Duplicate the project.', type: 'error', items: ['Save failed.'],
    });
  });
});
