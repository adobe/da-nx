import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import { setConfig } from '../../nx2/scripts/nx.js';
import { formatLocalDate } from '../../nx/blocks/snapshot-admin/utils/utils.js';

await setConfig({ hostnames: [] });
await import('../../nx/blocks/snapshot-admin/snapshot-admin.js');

function mockManifestResponse(manifest = {}) {
  const defaults = {
    title: 'Test Snapshot',
    description: 'A test snapshot',
    metadata: {},
    resources: [{ path: '/page1' }],
    ...manifest,
  };
  return new Response(JSON.stringify({ manifest: defaults }), {
    status: 200,
    headers: new Headers({ 'Content-Type': 'application/json', 'x-da-actions': '' }),
  });
}

function setupFetchMock(originalFetch, overrides = {}) {
  window.fetch = async (url, opts) => {
    const urlStr = typeof url === 'string' ? url : url.toString();

    // Local files (CSS, SVG served by dev server)
    if (urlStr.startsWith('/') || urlStr.startsWith('http://localhost')) {
      return originalFetch.call(window, url, opts);
    }

    // Check overrides
    for (const [pattern, handler] of Object.entries(overrides)) {
      if (urlStr.includes(pattern)) return handler(urlStr, opts);
    }

    // Default: manifest response for snapshot API
    if (urlStr.includes('admin.hlx.page/snapshot/')) {
      return mockManifestResponse();
    }

    return new Response('{}', { status: 200, headers: new Headers() });
  };
}

async function createElement(props = {}) {
  const el = document.createElement('nx-snapshot');
  el.basics = props.basics || { name: 'test-snapshot' };
  if (props.isRegistered !== undefined) el.isRegistered = props.isRegistered;
  if (props.userPermissions !== undefined) el.userPermissions = props.userPermissions;
  if (props.startOpen !== undefined) el.startOpen = props.startOpen;
  document.body.appendChild(el);
  await el.updateComplete;
  // Wait for async operations (manifest fetch, SVG load)
  await new Promise((r) => { setTimeout(r, 100); });
  await el.updateComplete;
  return el;
}

describe('NxSnapshot', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = window.fetch;
    setupFetchMock(originalFetch);
    window.history.replaceState({}, '', window.location.pathname);
  });

  afterEach(() => {
    window.fetch = originalFetch;
    document.body.innerHTML = '';
    window.history.replaceState({}, '', window.location.pathname);
  });

  // --- Unhappy paths ---

  describe('validateSchedule', () => {
    it('Sets error for a date in the past', async () => {
      const el = await createElement();
      expect(el.validateSchedule('2020-01-01T00:00:00')).to.equal(false);
      expect(el._message).to.not.be.undefined;
      expect(el._message.heading).to.equal('Schedule Error');
      expect(el._message.message).to.include('at least 5 minutes');
    });

    it('Sets error for a date less than 5 minutes from now', async () => {
      const el = await createElement();
      const twoMinFromNow = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      el.validateSchedule(twoMinFromNow);
      expect(el._message.heading).to.equal('Schedule Error');
    });

    it('Does not set error for a date more than 5 minutes from now', async () => {
      const el = await createElement();
      const tenMinFromNow = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      expect(el.validateSchedule(tenMinFromNow)).to.equal(true);
      expect(el._message).to.be.undefined;
    });
  });

  describe('handleExpand - edge cases', () => {
    it('Prevents closing when snapshot has no name', async () => {
      const el = await createElement({ basics: { open: true } });
      el.handleExpand();
      expect(el.basics.open).to.equal(true);
    });
  });

  describe('handleSave - validation', () => {
    it('Shows error when no name is provided for new snapshot', async () => {
      const el = await createElement({ basics: { open: true } });
      await el.handleSave();
      expect(el._message).to.not.be.undefined;
      expect(el._message.message).to.include('name');
    });

    it('Does not save when scheduled publish is too soon', async () => {
      const posts = [];
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') posts.push(urlStr);
          return mockManifestResponse();
        },
      });
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? '2020-01-01T00:00' : undefined);
      await el.handleSave();
      expect(el._message.heading).to.equal('Schedule Error');
      expect(posts).to.have.length(0);
    });

    it('Removes every page when the URL list is cleared', async () => {
      const bulks = [];
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (urlStr.endsWith('/*')) bulks.push(JSON.parse(opts.body));
          return mockManifestResponse();
        },
      });
      const el = await createElement({ basics: { name: 'test-snapshot', open: true } });
      el._editUrls = true;
      await el.updateComplete;
      el.shadowRoot.querySelector('[name="edit-urls"]').value = '';
      await el.handleSave();
      expect(bulks).to.deep.equal([{ delete: true, paths: ['/page1'] }]);
    });
  });

  describe('handleSave - schedule failure', () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    function mockScheduleFailure(saved) {
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') {
            const manifest = JSON.parse(opts.body);
            saved.push(manifest);
            return mockManifestResponse(manifest);
          }
          return mockManifestResponse();
        },
        'snapshot-scheduler': () => new Response(null, {
          status: 400,
          headers: new Headers({ 'X-Error': 'Scheduled publish is in the past' }),
        }),
      });
    }

    it('Shows the scheduler error and clears scheduledPublish on save', async () => {
      const saved = [];
      mockScheduleFailure(saved);
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleSave();
      expect(el._message.heading).to.equal('Schedule Error');
      expect(el._message.message).to.equal('Scheduled publish is in the past');
      expect(saved).to.have.length(2);
      expect(saved[0].metadata.scheduledPublish).to.equal(future);
      expect(saved[1].metadata).to.not.have.property('scheduledPublish');
      expect(el._manifest.metadata.scheduledPublish).to.be.undefined;
    });

    it('Shows the scheduler error and clears scheduledPublish on approve', async () => {
      const saved = [];
      mockScheduleFailure(saved);
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleReview('approve');
      expect(el._message.message).to.equal('Scheduled publish is in the past');
      expect(saved).to.have.length(2);
      expect(saved[1].metadata).to.not.have.property('scheduledPublish');
    });

    it('Resets the scheduler input after a failed approve', async () => {
      mockScheduleFailure([]);
      const el = await createElement({ isRegistered: true, userPermissions: true });
      const input = el.shadowRoot.querySelector('[name="scheduler"]');
      // datetime-local is local time; slicing the UTC ISO string breaks east of UTC.
      input.value = formatLocalDate(future);
      await el.handleReview('approve');
      await el.updateComplete;
      expect(el._message.heading).to.equal('Schedule Error');
      expect(input.value).to.equal('');
    });

    it('Clears scheduledPublish when the scheduler request throws', async () => {
      const saved = [];
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') saved.push(JSON.parse(opts.body));
          return mockManifestResponse();
        },
        'snapshot-scheduler': () => { throw new TypeError('Failed to fetch'); },
      });
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleReview('approve');
      expect(el._action).to.be.undefined;
      expect(el._message.message).to.equal('Failed to schedule publish');
      expect(saved).to.have.length(2);
      expect(saved[1].metadata).to.not.have.property('scheduledPublish');
    });

    ['handleSave', 'handleReview'].forEach((method) => {
      it(`Stays busy until scheduling and rollback finish (${method})`, async () => {
        let posts = 0;
        let resolveSchedule;
        let resolveRollback;
        let notifyScheduleCalled;
        let notifyRollbackCalled;
        const scheduleCalled = new Promise((r) => { notifyScheduleCalled = r; });
        const rollbackCalled = new Promise((r) => { notifyRollbackCalled = r; });
        setupFetchMock(originalFetch, {
          'admin.hlx.page/snapshot/': (urlStr, opts) => {
            if (opts?.method !== 'POST') return mockManifestResponse();
            posts += 1;
            if (posts === 1) return mockManifestResponse(JSON.parse(opts.body));
            notifyRollbackCalled();
            return new Promise((r) => { resolveRollback = () => r(mockManifestResponse()); });
          },
          'snapshot-scheduler': () => {
            notifyScheduleCalled();
            const failed = new Response(null, { status: 500 });
            return new Promise((r) => { resolveSchedule = () => r(failed); });
          },
        });
        const el = await createElement();
        el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
        const done = method === 'handleSave' ? el.handleSave() : el.handleReview('approve');
        await scheduleCalled;
        expect(el._action).to.be.a('string');
        resolveSchedule();
        await rollbackCalled;
        expect(el._action).to.be.a('string');
        resolveRollback();
        await done;
        expect(el._action).to.be.undefined;
        expect(el._message.heading).to.equal('Schedule Error');
      });
    });

    it('Returns focus to Save after the schedule error dialog closes', async () => {
      let posts = 0;
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method !== 'POST') return mockManifestResponse();
          posts += 1;
          return mockManifestResponse(posts === 1 ? JSON.parse(opts.body) : undefined);
        },
        'snapshot-scheduler': () => new Response(null, { status: 500 }),
      });
      const el = await createElement({ startOpen: true });
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      const save = [...el.shadowRoot.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === 'Save');
      save.focus();
      const done = el.handleSave();
      await el.updateComplete;
      save.blur();
      await done;
      const dialog = el.shadowRoot.querySelector('nx-snapshot-dialog');
      await dialog.updateComplete;
      expect(el.shadowRoot.activeElement === dialog).to.equal(true);
      dialog.handleAction();
      await el.updateComplete;
      expect(el.shadowRoot.activeElement === save).to.equal(true);
    });

    it('Clears the busy state and reports the error when saving fails', async () => {
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') throw new TypeError('Failed to fetch');
          return mockManifestResponse();
        },
      });
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleSave();
      expect(el._message.message).to.equal('Failed to fetch');
      expect(el._action).to.be.undefined;
    });

    it('Clears the busy state and reports the error when a review request fails', async () => {
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') throw new TypeError('Failed to fetch');
          return mockManifestResponse();
        },
      });
      const el = await createElement();
      await el.executeReview('request');
      expect(el._message.message).to.equal('Failed to fetch');
      expect(el._action).to.be.undefined;
    });

    [
      ['delete', (el) => el.handleDialog({ detail: 'delete' })],
      ['copy', (el) => el.executeCopy(
        [{ path: '/img.png', aemPreview: 'https://main--site--org.aem.page/img.png' }],
        'fork',
        'overwrite',
      )],
      ['adding fragments', (el) => {
        el._discoveredFragments = [{ path: '/fragments/a', selected: true }];
        return el.handleAddFragments();
      }],
    ].forEach(([label, run]) => {
      it(`Clears the busy state when ${label} throws`, async () => {
        const el = await createElement({ startOpen: true });
        window.fetch = async (url, opts) => {
          const urlStr = typeof url === 'string' ? url : url.toString();
          if (urlStr.startsWith('/') || urlStr.startsWith('http://localhost')) {
            return originalFetch.call(window, url, opts);
          }
          // isHlx6 memoizes the ping per site, so a rejected ping would leak into later tests.
          if (urlStr.includes('/ping/')) return new Response('', { status: 200 });
          throw new TypeError('Failed to fetch');
        };
        await run(el).catch(() => {});
        expect(el._action).to.be.undefined;
      });
    });

    it('Reports when scheduledPublish could not be cleared', async () => {
      let posts = 0;
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method !== 'POST') return mockManifestResponse();
          posts += 1;
          if (posts === 1) return mockManifestResponse(JSON.parse(opts.body));
          return new Response(null, { status: 500, headers: new Headers({ 'X-Error': 'boom' }) });
        },
        'snapshot-scheduler': () => new Response(null, { status: 500 }),
      });
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleSave();
      expect(el._message.message).to.include('could not be cleared: boom');
      expect(el._manifest.metadata.scheduledPublish).to.equal(future);
    });

    it('Still shows the scheduler error when clearing throws', async () => {
      let posts = 0;
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method !== 'POST') return mockManifestResponse();
          posts += 1;
          if (posts === 1) return mockManifestResponse(JSON.parse(opts.body));
          throw new TypeError('Failed to fetch');
        },
        'snapshot-scheduler': () => { throw new TypeError('Failed to fetch'); },
      });
      const el = await createElement();
      el.getValue = (sel) => (sel === '[name="scheduler"]' ? future : undefined);
      await el.handleSave();
      expect(el._message.heading).to.equal('Schedule Error');
      expect(el._message.message).to.include('could not be cleared: Failed to fetch');
    });
  });

  // --- Getters ---

  describe('_lockStatus', () => {
    it('Returns Unlocked when manifest is not locked', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = { locked: false };
      expect(el._lockStatus.text).to.equal('Unlocked');
      expect(el._lockStatus.icon).to.have.string('/img/icons/s2-icon-lockopen-20-n.svg#icon');
    });

    it('Returns Locked when manifest is locked', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = { locked: true };
      expect(el._lockStatus.text).to.equal('Locked');
      expect(el._lockStatus.icon).to.have.string('/img/icons/s2-icon-lock-20-n.svg#icon');
    });

    it('Returns Unlocked when manifest is undefined', () => {
      const el = document.createElement('nx-snapshot');
      expect(el._lockStatus.text).to.equal('Unlocked');
    });
  });

  describe('_reviewStatus', () => {
    it('Returns Ready when review is requested and locked', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = { review: 'requested', locked: true };
      expect(el._reviewStatus).to.equal('Ready');
    });

    it('Returns Rejected when review is rejected', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = { review: 'rejected' };
      expect(el._reviewStatus).to.equal('Rejected');
    });

    it('Returns undefined when review is requested but not locked', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = { review: 'requested', locked: false };
      expect(el._reviewStatus).to.be.undefined;
    });

    it('Returns undefined when no review state', () => {
      const el = document.createElement('nx-snapshot');
      el._manifest = {};
      expect(el._reviewStatus).to.be.undefined;
    });
  });

  describe('_hasPublishPermission', () => {
    it('Returns true when userPermissions is true', () => {
      const el = document.createElement('nx-snapshot');
      el.userPermissions = true;
      expect(el._hasPublishPermission).to.equal(true);
    });

    it('Returns false when userPermissions is false', () => {
      const el = document.createElement('nx-snapshot');
      el.userPermissions = false;
      expect(el._hasPublishPermission).to.equal(false);
    });

    it('Returns false when userPermissions is undefined', () => {
      const el = document.createElement('nx-snapshot');
      expect(el._hasPublishPermission).to.equal(false);
    });
  });

  // --- Happy paths ---

  describe('formatSnapshotName', () => {
    it('Strips non-alphanumeric characters except hyphens', async () => {
      const el = await createElement({ basics: { open: true } });
      const target = { value: 'My Cool Snapshot!@#$' };
      el.formatSnapshotName({ target });
      expect(target.value).to.equal('my-cool-snapshot----');
    });

    it('Lowercases the name', async () => {
      const el = await createElement({ basics: { open: true } });
      const target = { value: 'MySnapshot' };
      el.formatSnapshotName({ target });
      expect(target.value).to.equal('mysnapshot');
    });

    it('Preserves valid names', async () => {
      const el = await createElement({ basics: { open: true } });
      const target = { value: 'valid-snapshot-123' };
      el.formatSnapshotName({ target });
      expect(target.value).to.equal('valid-snapshot-123');
    });
  });

  describe('handleExpand', () => {
    it('Opens a closed snapshot', async () => {
      const el = await createElement();
      el.basics.open = false;
      el.handleExpand();
      expect(el.basics.open).to.equal(true);
    });

    it('Closes an open snapshot', async () => {
      const el = await createElement();
      el.basics.open = true;
      el.handleExpand();
      expect(el.basics.open).to.equal(false);
    });
  });

  describe('startOpen', () => {
    it('Sets basics.open to true via update lifecycle', async () => {
      const el = await createElement({ startOpen: true });
      expect(el.basics.open).to.equal(true);
    });

    it('Does not open when startOpen is false', async () => {
      const el = await createElement({ startOpen: false });
      expect(el.basics.open).to.not.equal(true);
    });
  });

  describe('handleCopyLink', () => {
    let origWriteText;

    beforeEach(() => {
      origWriteText = navigator.clipboard?.writeText;
      if (navigator.clipboard) {
        navigator.clipboard.writeText = async () => {};
      }
    });

    afterEach(() => {
      if (navigator.clipboard && origWriteText) {
        navigator.clipboard.writeText = origWriteText;
      }
    });

    it('Sets _linkCopied and stops propagation', async () => {
      const el = await createElement();
      let stopped = false;
      const mockEvent = { stopPropagation: () => { stopped = true; } };
      el.handleCopyLink(mockEvent);

      expect(el._linkCopied).to.equal(true);
      expect(stopped).to.equal(true);
    });

    it('Resets _linkCopied after timeout', async () => {
      const el = await createElement();
      const mockEvent = { stopPropagation: () => {} };
      el.handleCopyLink(mockEvent);
      expect(el._linkCopied).to.equal(true);

      await new Promise((r) => { setTimeout(r, 1600); });
      expect(el._linkCopied).to.equal(false);
    });
  });

  describe('handleDelete', () => {
    it('Opens confirmation dialog', async () => {
      const el = await createElement();
      await el.handleDelete();
      expect(el._message).to.not.be.undefined;
      expect(el._message.heading).to.equal('Delete Snapshot');
      expect(el._message.actions).to.have.length(2);
    });

    it('Dispatches delete event on success', async () => {
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST' || opts?.method === 'DELETE') {
            return new Response('{}', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
          }
          return mockManifestResponse();
        },
        '/source/': () => new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) }),
      });

      const el = await createElement();
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      let deleteEventFired = false;
      el.addEventListener('delete', () => { deleteEventFired = true; });

      // Simulate confirmation from dialog
      await el.handleDialog({ detail: 'delete' });
      expect(deleteEventFired).to.equal(true);
    });

    [
      ['404', () => new Response(null, { status: 404 })],
      ['500', () => new Response(null, { status: 500 })],
      ['network error', () => { throw new TypeError('Failed to fetch'); }],
    ].forEach(([label, schedulerResponse]) => {
      it(`Removes the schedule and still succeeds when scheduler returns ${label}`, async () => {
        const schedulerCalls = [];
        setupFetchMock(originalFetch, {
          'admin.hlx.page/snapshot/': (urlStr, opts) => {
            if (opts?.method === 'POST' || opts?.method === 'DELETE') {
              return new Response('{}', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
            }
            return mockManifestResponse();
          },
          '/source/': () => new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) }),
          'snapshot-scheduler': (urlStr, opts) => {
            schedulerCalls.push({ urlStr, opts });
            return schedulerResponse();
          },
        });

        const el = await createElement();
        el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
        let deleteEventFired = false;
        el.addEventListener('delete', () => { deleteEventFired = true; });
        await el.handleDialog({ detail: 'delete' });

        expect(deleteEventFired).to.equal(true);
        expect(schedulerCalls).to.have.length(1);
        expect(schedulerCalls[0].opts.method).to.equal('DELETE');
        expect(schedulerCalls[0].urlStr).to.match(/\/schedule\/snapshot\/[^/]+\/[^/]+\/test-snapshot$/);
        expect(schedulerCalls[0].opts.headers.Authorization).to.equal('Bearer test-token');
      });
    });

    it('Sets error message on API failure', async () => {
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') {
            return new Response('{}', { status: 403, headers: new Headers() });
          }
          return mockManifestResponse();
        },
      });

      const el = await createElement();
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      // Simulate confirmation from dialog
      await el.handleDialog({ detail: 'delete' });
      expect(el._message).to.not.be.undefined;
      expect(el._message.heading).to.equal('Note');
    });
  });

  // --- Rendering ---

  describe('render', () => {
    it('Shows snapshot name in header when name exists', async () => {
      const el = await createElement();
      const title = el.shadowRoot.querySelector('.nx-snapshot-header-title');
      expect(title).to.not.be.null;
      expect(title.textContent).to.include('test-snapshot');
    });

    it('Shows name input when no name', async () => {
      const el = await createElement({ basics: { open: true } });
      const input = el.shadowRoot.querySelector('input[name="name"]');
      expect(input).to.not.be.null;
    });

    it('Applies is-open class when basics.open is true', async () => {
      const el = await createElement({ startOpen: true });
      await el.updateComplete;
      const wrapper = el.shadowRoot.querySelector('.nx-snapshot-wrapper');
      expect(wrapper.classList.contains('is-open')).to.equal(true);
    });

    it('Does not apply is-open class when closed', async () => {
      const el = await createElement();
      el.basics.open = false;
      el.requestUpdate();
      await el.updateComplete;
      const wrapper = el.shadowRoot.querySelector('.nx-snapshot-wrapper');
      expect(wrapper.classList.contains('is-open')).to.equal(false);
    });

    it('Shows copy link button when snapshot is open', async () => {
      const el = await createElement({ startOpen: true });
      const linkBtn = el.shadowRoot.querySelector('.nx-snapshot-link');
      expect(linkBtn).to.not.be.null;
    });

    it('Hides copy link button when snapshot is closed', async () => {
      const el = await createElement();
      el.basics.open = false;
      el.requestUpdate();
      await el.updateComplete;
      const linkBtn = el.shadowRoot.querySelector('.nx-snapshot-link');
      expect(linkBtn).to.be.null;
    });
  });

  // --- Accordion ---

  describe('handleToggleAccordion', () => {
    it('Expands accordion for a path', async () => {
      const el = await createElement();
      await el.handleToggleAccordion('/page1');
      expect(el._expandedUrl).to.equal('/page1');
    });

    it('Collapses accordion when clicking same path', async () => {
      const el = await createElement();
      await el.handleToggleAccordion('/page1');
      await el.handleToggleAccordion('/page1');
      expect(el._expandedUrl).to.be.null;
    });

    it('Switches to new path when different path clicked', async () => {
      const el = await createElement();
      el._manifest = {
        resources: [
          { path: '/page1', aemPreview: 'https://main--site--org.aem.page/page1' },
          { path: '/page2', aemPreview: 'https://main--site--org.aem.page/page2' },
        ],
      };
      await el.handleToggleAccordion('/page1');
      await el.handleToggleAccordion('/page2');
      expect(el._expandedUrl).to.equal('/page2');
    });

    it('Checks snapshot source existence on first expand', async () => {
      let headRequested = false;
      setupFetchMock(originalFetch, {
        '.snapshots/': (urlStr, opts) => {
          if (opts?.method === 'HEAD') {
            headRequested = true;
            return new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
          }
          return new Response('', { status: 200, headers: new Headers() });
        },
      });

      const el = await createElement();
      await el.handleToggleAccordion('/page1');
      expect(headRequested).to.equal(true);
      expect(el._snapshotExists['/page1']).to.equal(true);
    });

    it('Uses cached result on subsequent toggles', async () => {
      let headCount = 0;
      setupFetchMock(originalFetch, {
        '.snapshots/': (urlStr, opts) => {
          if (opts?.method === 'HEAD') {
            headCount += 1;
            return new Response('', { status: 200, headers: new Headers({ 'x-da-actions': '' }) });
          }
          return new Response('', { status: 200, headers: new Headers() });
        },
      });

      const el = await createElement();
      await el.handleToggleAccordion('/page1');
      await el.handleToggleAccordion('/page1'); // collapse
      await el.handleToggleAccordion('/page1'); // re-expand
      expect(headCount).to.equal(1);
    });
  });

  // --- Launch permission gating ---

  describe('hasLaunchPermission', () => {
    it('Shows launch section when hasLaunchPermission is true', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el.requestUpdate();
      await el.updateComplete;
      const launch = el.shadowRoot.querySelector('.nx-launch-actions');
      expect(launch).to.not.be.null;
    });

    it('Hides launch section when hasLaunchPermission is false', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = false;
      el.requestUpdate();
      await el.updateComplete;
      const launch = el.shadowRoot.querySelector('.nx-launch-actions');
      expect(launch).to.be.null;
    });

    it('Hides launch section when hasLaunchPermission is undefined', async () => {
      const el = await createElement({ startOpen: true });
      el.requestUpdate();
      await el.updateComplete;
      const launch = el.shadowRoot.querySelector('.nx-launch-actions');
      expect(launch).to.be.null;
    });
  });

  // --- Copy mode dialog (merge/overwrite) ---

  describe('promptCopyMode', () => {
    it('Sets copy mode dialog for fork direction', async () => {
      const el = await createElement();
      const resources = [{ path: '/page1' }];
      el.promptCopyMode(resources, 'fork');
      expect(el._copyModeDetails).to.not.be.undefined;
      expect(el._copyModeDetails.heading).to.include('Sync Down');
      expect(el._copyModeDetails.actions).to.have.length(3);
      expect(el._pendingCopy.direction).to.equal('fork');
    });

    it('Sets copy mode dialog for promote direction', async () => {
      const el = await createElement();
      const resources = [{ path: '/page1' }];
      el.promptCopyMode(resources, 'promote');
      expect(el._copyModeDetails.heading).to.include('Promote Up');
      expect(el._pendingCopy.direction).to.equal('promote');
    });
  });

  describe('handleCopyModeDialog', () => {
    it('Clears dialog on cancel', async () => {
      const el = await createElement();
      el._pendingCopy = { resources: [], direction: 'fork' };
      el._copyModeDetails = { open: true };
      await el.handleCopyModeDialog({ detail: 'cancel' });
      expect(el._copyModeDetails).to.be.undefined;
      expect(el._pendingCopy).to.be.undefined;
    });

    it('Clears dialog when no mode selected', async () => {
      const el = await createElement();
      el._pendingCopy = { resources: [], direction: 'fork' };
      await el.handleCopyModeDialog({ detail: undefined });
      expect(el._copyModeDetails).to.be.undefined;
    });

    it('Does nothing when no pending copy', async () => {
      const el = await createElement();
      await el.handleCopyModeDialog({ detail: 'merge' });
      expect(el._action).to.be.undefined;
    });

    const copyFetch = (failPath) => setupFetchMock(originalFetch, {
      '/source/': (urlStr, opts) => {
        if (opts?.method === 'POST') return new Response('', { status: 200 });
        if (failPath && urlStr.includes(failPath)) return new Response('', { status: 500 });
        return new Response('{}', { status: 200, headers: new Headers({ 'content-type': 'application/json' }) });
      },
    });
    const jsonRes = (path) => ({ path, aemPreview: `https://main--site--org.aem.page${path}` });

    it('Marks snapshot exists after fork sync completes', async () => {
      copyFetch();
      const el = await createElement();
      el._snapshotExists = {};
      await el.executeCopy([jsonRes('/a.json'), jsonRes('/b.json')], 'fork', 'overwrite');
      expect(el._snapshotExists).to.deep.equal({ '/a.json': true, '/b.json': true });
      expect(el._action).to.be.undefined;
      expect(el._message).to.be.undefined;
    });

    it('Only marks pages that copied and reports failures', async () => {
      copyFetch('/b.json');
      const el = await createElement();
      el._snapshotExists = {};
      await el.executeCopy([jsonRes('/a.json'), jsonRes('/b.json')], 'fork', 'overwrite');
      expect(el._snapshotExists).to.deep.equal({ '/a.json': true });
      expect(el._message.message).to.equal('1 of 2 pages could not be synced.');
      expect(el._action).to.be.undefined;
    });

    it('Does not mark snapshot exists for promote direction', async () => {
      copyFetch();
      const el = await createElement();
      el._snapshotExists = {};
      await el.executeCopy([jsonRes('/a.json')], 'promote', 'overwrite');
      expect(el._snapshotExists).to.deep.equal({});
    });
  });

  describe('handleCopyUrls', () => {
    it('Opens copy mode dialog for global sync', async () => {
      const el = await createElement();
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      el.handleCopyUrls('fork');
      expect(el._copyModeDetails).to.not.be.undefined;
      expect(el._pendingCopy.resources).to.equal(el._manifest.resources);
    });
  });

  describe('handleCopySingleUrl', () => {
    it('Auto-overwrites fork when snapshot does not exist', async () => {
      const el = await createElement();
      const res = { path: '/page1', aemPreview: 'https://main--site--org.aem.page/page1' };
      el._snapshotExists = { '/page1': false };
      // Stub executeCopy to avoid actual copy operations
      let executedMode;
      el.executeCopy = async (resources, direction, mode) => { executedMode = mode; };
      el.handleCopySingleUrl(res, 'fork');
      expect(el._copyModeDetails).to.be.undefined;
      expect(executedMode).to.equal('overwrite');
    });

    it('Asks before syncing while the existence check is pending', async () => {
      const el = await createElement();
      const res = { path: '/page1', aemPreview: 'https://main--site--org.aem.page/page1' };
      let executed = false;
      el.executeCopy = async () => { executed = true; };
      [undefined, null].forEach((state) => {
        el._snapshotExists = { '/page1': state };
        el.handleCopySingleUrl(res, 'fork');
        expect(el._copyModeDetails).to.not.be.undefined;
        el._copyModeDetails = undefined;
      });
      expect(executed).to.equal(false);
    });

    it('Opens copy mode dialog for fork when snapshot exists', async () => {
      const el = await createElement();
      const res = { path: '/page1', aemPreview: 'https://main--site--org.aem.page/page1' };
      el._snapshotExists = { '/page1': true };
      el.handleCopySingleUrl(res, 'fork');
      expect(el._copyModeDetails).to.not.be.undefined;
      expect(el._pendingCopy.resources).to.deep.equal([res]);
    });

    it('Opens copy mode dialog for promote', async () => {
      const el = await createElement();
      const res = { path: '/page1', aemPreview: 'https://main--site--org.aem.page/page1' };
      el.handleCopySingleUrl(res, 'promote');
      expect(el._copyModeDetails).to.not.be.undefined;
      expect(el._pendingCopy.direction).to.equal('promote');
    });
  });

  // --- Fragment discovery ---

  describe('openFindFragments', () => {
    it('Sets loading state and opens fragment dialog', async () => {
      setupFetchMock(originalFetch, {
        '/source/': () => new Response('<html><body></body></html>', {
          status: 200,
          headers: new Headers({ 'x-da-actions': '' }),
        }),
      });

      const el = await createElement({ basics: { name: 'test-snapshot', org: 'org', site: 'site' } });
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      await el.openFindFragments();
      expect(el._findingFragments).to.equal(false);
      expect(el._fragmentDetails).to.not.be.undefined;
      expect(el._fragmentDetails.heading).to.equal('Find Fragments');
    });
  });

  describe('openFindFragments when pages cannot be read', () => {
    it('Remembers the pages it could not read', async () => {
      setupFetchMock(originalFetch, {
        '/source/': () => new Response('', { status: 500 }),
      });

      const el = await createElement({ basics: { name: 'test-snapshot', org: 'org', site: 'site' } });
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      await el.openFindFragments();
      expect(el._unreadPages).to.deep.equal(['/page1']);
    });

    it('Shows the incomplete scan after the dialog closes', async () => {
      const el = await createElement();
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      el._unreadPages = ['/page1'];
      el._fragmentDetails = undefined;
      el.requestUpdate();
      await el.updateComplete;
      const warning = el.shadowRoot.querySelector('.nx-snapshot-unread')?.textContent ?? '';
      expect(warning).to.include('1 page');
    });

    it('Asks before requesting review with unread pages', async () => {
      const el = await createElement();
      el._unreadPages = ['/page1'];
      const reviews = [];
      el.executeReview = async (state) => { reviews.push(state); };
      await el.handleReview('request');
      expect(reviews).to.deep.equal([]);
      expect(el._message.heading).to.equal('Fragments may be missing');
      expect(el._message.actions.map((a) => a.value)).to.deep.equal(['cancel', 'unread-request']);
      await el.handleDialog({ detail: 'unread-request' });
      expect(reviews).to.deep.equal(['request']);
    });

    it('Asks before publishing with unread pages, then shows the publish confirm', async () => {
      const el = await createElement();
      el._unreadPages = ['/page1'];
      await el.handleReview('approve');
      expect(el._message.heading).to.equal('Fragments may be missing');
      await el.handleDialog({ detail: 'unread-approve' });
      expect(el._message.heading).to.equal('Approve & Publish Snapshot');
    });

    it('Keeps a cancelled scan closed when it finishes', async () => {
      let finish;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      setupFetchMock(originalFetch, {
        '/page1.html': () => new Promise((resolve) => {
          finish = resolve;
          start();
        }),
      });
      const el = await createElement({ basics: { name: 'test-snapshot', org: 'org', site: 'site' } });
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      const scan = el.openFindFragments();
      await started;
      await el.handleFragmentDialog({ detail: 'cancel' });
      finish(new Response('', { status: 500 }));
      await Promise.race([scan, new Promise((resolve) => { setTimeout(resolve, 500); })]);
      expect(el._fragmentDetails === undefined).to.equal(true);
      expect(el._findingFragments).to.equal(false);
      expect(el._unreadPages).to.equal(undefined);
    });

    it('Keeps the earlier unread pages when a rescan is cancelled', async () => {
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      setupFetchMock(originalFetch, {
        '/page1.html': () => new Promise(() => { start(); }),
      });
      const el = await createElement({ basics: { name: 'test-snapshot', org: 'org', site: 'site' } });
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      el._unreadPages = ['/page0'];
      el.openFindFragments();
      await started;
      await el.handleFragmentDialog({ detail: 'cancel' });
      expect(el._unreadPages).to.deep.equal(['/page0']);
    });

    it('Scans again when asked to try again', async () => {
      const el = await createElement();
      let scans = 0;
      el.openFindFragments = async () => { scans += 1; };
      await el.handleFragmentDialog({ detail: 'retry' });
      expect(scans).to.equal(1);
    });
  });

  describe('handleFragmentToggle', () => {
    it('Toggles fragment selected state', async () => {
      const el = await createElement();
      const fragment = { path: '/fragments/test', selected: true };
      el._discoveredFragments = [fragment];
      el.handleFragmentToggle(fragment);
      expect(fragment.selected).to.equal(false);
    });

    it('Updates fragment dialog after toggle', async () => {
      const el = await createElement();
      const fragment = { path: '/fragments/test', selected: true };
      el._discoveredFragments = [fragment];
      el._findingFragments = false;
      el.handleFragmentToggle(fragment);
      expect(el._fragmentDetails).to.not.be.undefined;
    });
  });

  describe('handleFragmentDialog', () => {
    it('Clears fragment details on cancel', async () => {
      const el = await createElement();
      el._fragmentDetails = { open: true };
      await el.handleFragmentDialog({ detail: 'cancel' });
      expect(el._fragmentDetails).to.be.undefined;
    });
  });

  describe('updateFragmentDialog', () => {
    it('Shows loading message while scanning', async () => {
      const el = await createElement();
      el._findingFragments = true;
      el._discoveredFragments = [];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.heading).to.equal('Find Fragments');
      expect(el._fragmentDetails.actions).to.have.length(1);
      expect(el._fragmentDetails.actions[0].value).to.equal('cancel');
    });

    it('Shows Add to URLs action when fragments found and selected', async () => {
      const el = await createElement();
      el._findingFragments = false;
      el._discoveredFragments = [{ path: '/fragments/a', selected: true }];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.actions).to.have.length(2);
      expect(el._fragmentDetails.actions[1].value).to.equal('add');
    });

    it('Hides Add to URLs when no fragments selected', async () => {
      const el = await createElement();
      el._findingFragments = false;
      el._discoveredFragments = [{ path: '/fragments/a', selected: false }];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.actions).to.have.length(1);
    });

    it('Lists the pages it could not read and offers to try again', async () => {
      const el = await createElement();
      el._findingFragments = false;
      el._discoveredFragments = [];
      el._unreadPages = ['/page1', '/page2'];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.actions.map((a) => a.value)).to.deep.equal(['cancel', 'retry']);
      const div = document.createElement('div');
      render(el._fragmentDetails.message, div);
      expect(div.textContent).to.include('/page2');
      expect(div.textContent).to.not.include('No new fragments found');
    });

    it('Keeps Add to URLs for the fragments it found when pages could not be read', async () => {
      const el = await createElement();
      el._findingFragments = false;
      el._discoveredFragments = [{ path: '/fragments/a', selected: true }];
      el._unreadPages = ['/page1'];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.actions.map((a) => a.value)).to.deep.equal(['cancel', 'retry', 'add']);
    });

    it('Shows empty message when no fragments discovered', async () => {
      const el = await createElement();
      el._findingFragments = false;
      el._discoveredFragments = [];
      el.updateFragmentDialog();
      expect(el._fragmentDetails.actions).to.have.length(1);
    });
  });

  // --- Accordion rendering ---

  describe('renderAccordionPanel', () => {
    it('Shows basic action links', async () => {
      const el = await createElement({ startOpen: true });
      el._expandedUrl = '/page1';
      el._snapshotExists = {};
      el.requestUpdate();
      await el.updateComplete;
      const accordion = el.shadowRoot.querySelector('.nx-url-accordion');
      expect(accordion).to.not.be.null;
      const links = accordion.querySelectorAll('a');
      // reviews, aem.live, Experience Workspace edit (no snapshot edit)
      expect(links.length).to.equal(3);
      expect([...links].map((link) => link.textContent.trim())).to.include('Edit in Experience Workspace');
    });

    it('Shows Edit snapshot content when snapshot exists', async () => {
      const el = await createElement({ startOpen: true });
      el._expandedUrl = '/page1';
      el._snapshotExists = { '/page1': true };
      el.requestUpdate();
      await el.updateComplete;
      const accordion = el.shadowRoot.querySelector('.nx-url-accordion');
      const links = accordion.querySelectorAll('a');
      expect(links.length).to.equal(4);
      expect([...links].map((link) => link.textContent.trim())).to.include('Edit snapshot content');
    });

    it('Hides Sync/Promote when hasLaunchPermission is false', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = false;
      el._launchEnabled = true;
      el._snapshotExists = { '/page1': true };
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.nx-url-actions')).to.be.null;
    });

    it('Disables Promote when snapshot does not exist', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = true;
      el._snapshotExists = { '/page1': false };
      el.requestUpdate();
      await el.updateComplete;
      const buttons = el.shadowRoot.querySelector('.nx-url-actions').querySelectorAll('button');
      expect(buttons.length).to.equal(2);
      expect(buttons[0].textContent).to.include('Sync');
      expect(buttons[0].disabled).to.be.false;
      expect(buttons[1].textContent).to.include('Promote');
      expect(buttons[1].disabled).to.be.true;
      expect(buttons[1].dataset.tooltip).to.equal('Sync this page first');
    });

    it('Enables Sync and Promote when snapshot exists', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = true;
      el._snapshotExists = { '/page1': true };
      el.requestUpdate();
      await el.updateComplete;
      const buttons = el.shadowRoot.querySelector('.nx-url-actions').querySelectorAll('button');
      expect(buttons[0].dataset.tooltip).to.equal('Sync from main content');
      expect(buttons[1].disabled).to.be.false;
      expect(buttons[1].dataset.tooltip).to.equal('Promote to main content');
    });

    it('Hides Sync/Promote when launchEnabled is false', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = false;
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.nx-url-actions')).to.be.null;
    });
  });

  // --- URL row rendering ---

  describe('header meta', () => {
    it('Shows page count and scheduled badge only for a future schedule', async () => {
      const el = await createElement();
      const future = new Date(Date.now() + 86400000).toISOString();
      el._manifest = { resources: [{ path: '/page1' }], metadata: { scheduledPublish: future } };
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.nx-snapshot-count').textContent).to.equal('1 page');
      expect(el.shadowRoot.querySelector('.is-scheduled').textContent).to.include('Scheduled');

      el._manifest = { resources: [], metadata: { scheduledPublish: '2000-01-01T00:00:00Z' } };
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.is-scheduled')).to.be.null;
    });
  });

  describe('renderUrls - accordion', () => {
    it('Renders URL rows instead of links', async () => {
      const el = await createElement({ startOpen: true });
      await el.updateComplete;
      const rows = el.shadowRoot.querySelectorAll('.nx-url-row');
      expect(rows.length).to.be.greaterThan(0);
      const oldLinks = el.shadowRoot.querySelectorAll('.nx-snapshot-urls > li > a');
      expect(oldLinks.length).to.equal(0);
    });

    it('Adds is-expanded class to expanded URL li', async () => {
      const el = await createElement({ startOpen: true });
      el._expandedUrl = '/page1';
      el.requestUpdate();
      await el.updateComplete;
      const li = el.shadowRoot.querySelector('.nx-snapshot-urls li.is-expanded');
      expect(li).to.not.be.null;
    });
  });

  // --- Overlay / spinner ---

  describe('overlay', () => {
    it('Shows overlay with text when _action is a string', async () => {
      const el = await createElement({ startOpen: true });
      el._action = 'Saving';
      el.requestUpdate();
      await el.updateComplete;
      const overlay = el.shadowRoot.querySelector('.nx-snapshot-overlay');
      expect(overlay).to.not.be.null;
      const span = overlay.querySelector('span');
      expect(span).to.not.be.null;
      expect(span.textContent).to.equal('Saving');
      const spinner = overlay.querySelector('.nx-snapshot-spinner');
      expect(spinner).to.not.be.null;
    });

    it('Shows overlay with spinner only when _action is true', async () => {
      const el = await createElement({ startOpen: true });
      el._action = true;
      el.requestUpdate();
      await el.updateComplete;
      const overlay = el.shadowRoot.querySelector('.nx-snapshot-overlay');
      expect(overlay).to.not.be.null;
      const span = overlay.querySelector('span');
      expect(span).to.be.null;
      const spinner = overlay.querySelector('.nx-snapshot-spinner');
      expect(spinner).to.not.be.null;
    });

    it('Hides overlay when _action is undefined', async () => {
      const el = await createElement({ startOpen: true });
      el._action = undefined;
      el.requestUpdate();
      await el.updateComplete;
      const overlay = el.shadowRoot.querySelector('.nx-snapshot-overlay');
      expect(overlay).to.be.null;
      expect(el.shadowRoot.querySelector('.nx-snapshot-wrapper').inert).to.equal(false);
    });

    it('Makes the panel inert while busy', async () => {
      const el = await createElement({ startOpen: true });
      el._action = 'Saving';
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.nx-snapshot-wrapper').inert).to.equal(true);
    });

    it('Returns focus to the pressed button when busy ends', async () => {
      const el = await createElement({ startOpen: true });
      const button = el.shadowRoot.querySelector('.nx-snapshot-expand');
      button.focus();
      el._action = 'Saving';
      await el.updateComplete;
      button.blur();
      el._action = undefined;
      await el.updateComplete;
      expect(el.shadowRoot.activeElement === button).to.equal(true);
    });

    it('Keeps focus elsewhere if the user moved it while busy', async () => {
      const el = await createElement({ startOpen: true });
      const other = document.createElement('input');
      document.body.appendChild(other);
      el.shadowRoot.querySelector('.nx-snapshot-expand').focus();
      el._action = 'Saving';
      await el.updateComplete;
      other.focus();
      el._action = undefined;
      await el.updateComplete;
      expect(document.activeElement === other).to.equal(true);
    });
  });

  // --- Max name length ---

  describe('_maxNameLength', () => {
    it('Computes max name length from org and site', async () => {
      const el = await createElement();
      el.basics.org = 'myorg';
      el.basics.site = 'mysite';
      const expected = 64 - '--main--mysite--myorg'.length;
      expect(el._maxNameLength).to.equal(expected);
    });

    it('Accounts for longer org/site names', async () => {
      const el = await createElement();
      el.basics.org = 'a-very-long-org-name';
      el.basics.site = 'a-very-long-site-name';
      const expected = 64 - '--main--a-very-long-site-name--a-very-long-org-name'.length;
      expect(el._maxNameLength).to.equal(expected);
    });
  });

  // --- Enable launch ---

  describe('handleEnableLaunch', () => {
    it('Opens launch enable dialog', async () => {
      const el = await createElement();
      el.handleEnableLaunch();
      expect(el._launchDetails).to.not.be.undefined;
      expect(el._launchDetails.heading).to.equal('Enable Launch');
      expect(el._launchDetails.open).to.equal(true);
      expect(el._launchDetails.actions).to.have.length(2);
    });
  });

  describe('handleLaunchDialog', () => {
    it('Enables launch on OK', async () => {
      const el = await createElement();
      el._manifest = { resources: [{ path: '/page1' }], metadata: {} };
      // Stub handleSave to avoid actual save
      el.handleSave = async () => {};
      el.handleLaunchDialog({ detail: 'enable' });
      expect(el._launchEnabled).to.equal(true);
      expect(el._launchDetails).to.be.undefined;
    });

    it('Does not enable launch on cancel', async () => {
      const el = await createElement();
      el._launchEnabled = false;
      el.handleLaunchDialog({ detail: 'cancel' });
      expect(el._launchEnabled).to.equal(false);
      expect(el._launchDetails).to.be.undefined;
    });
  });

  describe('launch section rendering', () => {
    it('Shows enable button when launch is not enabled', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = false;
      el._launchesCollapsed = false;
      el.requestUpdate();
      await el.updateComplete;
      const group = el.shadowRoot.querySelector('.nx-launch-action-group');
      expect(group).to.not.be.null;
      const buttons = group.querySelectorAll('button');
      expect(buttons.length).to.equal(1);
      expect(buttons[0].textContent).to.include('Enable Launch');
    });

    it('Shows sync/promote when launch is enabled', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = true;
      el._launchesCollapsed = false;
      el.requestUpdate();
      await el.updateComplete;
      const group = el.shadowRoot.querySelector('.nx-launch-action-group');
      const buttons = group.querySelectorAll('button');
      expect(buttons.length).to.equal(2);
    });

    it('Shows content actions as focusable buttons without a toggle', async () => {
      const el = await createElement({ startOpen: true });
      el.hasLaunchPermission = true;
      el._launchEnabled = true;
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.nx-launch-sub-heading').tagName).to.equal('P');
      const buttons = [...el.shadowRoot.querySelectorAll('.nx-launch-action-group button')];
      expect(buttons.map((b) => b.textContent.trim())).to.deep.equal(['Sync all pages', 'Promote all pages']);
      buttons.forEach((b) => expect(b.tabIndex).to.equal(0));
    });
  });

  // --- 202 async job polling ---

  describe('updatePaths - 202 polling', () => {
    it('Polls job URL until state is stopped', async () => {
      let pollCount = 0;
      setupFetchMock(originalFetch, {
        'admin.hlx.page/snapshot/': (urlStr, opts) => {
          if (opts?.method === 'POST') {
            return new Response(JSON.stringify({
              links: { self: 'https://admin.hlx.page/job/org/site/main/snapshot/job-123' },
            }), { status: 202, headers: new Headers({ 'x-da-actions': '' }) });
          }
          return mockManifestResponse();
        },
        'admin.hlx.page/job/': () => {
          pollCount += 1;
          const state = pollCount >= 2 ? 'stopped' : 'running';
          return new Response(JSON.stringify({ state }), {
            status: 200,
            headers: new Headers({ 'x-da-actions': '' }),
          });
        },
      });

      const { updatePaths: updatePathsFn } = await import('../../nx/blocks/snapshot-admin/utils/utils.js');
      const { setOrgSite } = await import('../../nx/blocks/snapshot-admin/utils/utils.js');
      setOrgSite('org', 'site');
      await updatePathsFn('test-snap', [], ['https://example.com/new-page']);
      expect(pollCount).to.be.greaterThanOrEqual(2);
    });
  });
});

describe('Snapshot admin copies on Helix 6 sites', () => {
  const ORG = 'hlx6-org';
  const SITE = 'hlx6-site';
  let originalFetch;
  let requests;

  beforeEach(() => {
    originalFetch = window.fetch;
    requests = [];
    window.fetch = async (url, opts = {}) => {
      const href = typeof url === 'string' ? url : url.toString();
      requests.push({ href, method: opts.method || 'GET' });
      if (href.includes(`/ping/${ORG}/${SITE}`)) {
        return new Response('', { status: 200, headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (href.includes('/config/')) return new Response('{}', { status: 200 });
      if (!opts.method || opts.method === 'GET') {
        return new Response('<body><main><div><p>Page</p></div></main></body>', { status: 200 });
      }
      return new Response('', { status: 201 });
    };
  });

  afterEach(() => {
    window.fetch = originalFetch;
    const cache = JSON.parse(localStorage.getItem('hlx6-upgrade')) ?? {};
    delete cache[`/${ORG}/${SITE}`];
    localStorage.setItem('hlx6-upgrade', JSON.stringify(cache));
  });

  it('creates the version of a copied page on the source bus', async () => {
    const { setOrgSite, copyManifest } = await import(
      '../../nx/blocks/snapshot-admin/utils/utils.js'
    );
    setOrgSite(ORG, SITE);
    const resources = [
      { path: '/page', aemPreview: `https://main--${SITE}--${ORG}.aem.page/page` },
    ];
    const [url] = await copyManifest('s1', resources, 'fork', 'overwrite');
    expect(url.status).to.equal('success');
    const versions = `https://api.aem.live/${ORG}/sites/${SITE}`
      + '/source/.snapshots/s1/page.html/.versions';
    const versionPost = ({ href, method }) => method === 'POST' && href.startsWith(versions);
    expect(requests.some(versionPost)).to.equal(true);
    expect(requests.some(({ href }) => href.includes('/versionsource'))).to.equal(false);
  });
});
