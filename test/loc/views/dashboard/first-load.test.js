import { expect } from '@esm-bundle/chai';
import '../../../../nx/blocks/loc/views/dashboard/dashboard.js';
import {
  calls, installFetch, makeSite, restoreFetch, waitFor,
} from '../../hlx6/mock-fetch.js';

const Dashboard = customElements.get('nx-loc-dashboard');

describe('dashboard first load', () => {
  afterEach(() => restoreFetch());

  it('shows an error when the first list read fails and reads it again on a filter change', async () => {
    let fail = true;
    installFetch(({ url }) => {
      if (url.includes('/list/') && fail) throw new TypeError('Failed to fetch');
      return new Response(url.includes('/list/') ? '[]' : '{}', { status: 200 });
    });
    const listReads = () => calls.filter(({ url }) => url.includes('/list/')).length;
    const el = document.createElement('nx-loc-dashboard');
    ({ org: el.org, site: el.site } = makeSite());
    document.body.append(el);
    try {
      await waitFor(() => el._error && !el._isLoading);
      expect(el._error.message).to.equal('Failed to fetch');
      const before = listReads();
      fail = false;
      await el.handleFilterChange({ searchQuery: 'x' });
      expect(listReads()).to.be.greaterThan(before);
      expect(el._error).to.be.undefined;
    } finally {
      el.remove();
    }
  });

  it('lets the first load finish when a filter changes during it', async () => {
    const applied = [];
    let loads = 0;
    let finishLoad;
    const ctx = {
      abortCurrentAndGetNewController: Dashboard.prototype.abortCurrentAndGetNewController,
      ensureInitialized: Dashboard.prototype.ensureInitialized,
      updateShowRangeToFirstPage: () => {},
      updateProjectsToDisplay: async () => {},
      setErrorMessage: (text) => { ctx.errorText = text; },
      initializeProjectsAndUser() {
        loads += 1;
        this.abortCurrentAndGetNewController();
        const { signal } = this._dataAbortController;
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          finishLoad = () => {
            this._projectData = {
              applyFilters: async (filters, filterSignal) => {
                applied.push({ filters, aborted: filterSignal.aborted });
              },
            };
            resolve();
          };
        });
      },
    };
    const firstLoad = Dashboard.prototype.ensureInitialized.call(ctx).catch((e) => e.name);
    const filterChange = Dashboard.prototype.handleFilterChange.call(ctx, { status: 'done' });
    finishLoad();
    expect(await firstLoad).to.be.undefined;
    await filterChange;
    expect(loads).to.equal(1);
    expect(applied).to.deep.equal([{ filters: { status: 'done' }, aborted: false }]);
    expect(ctx.errorText).to.be.undefined;
  });
});
