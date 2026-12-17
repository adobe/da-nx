import { expect } from '@esm-bundle/chai';
import createProjectData from '../../../../nx/blocks/loc/views/dashboard/project-data.js';
import {
  calls, installFetch, makeSite, restoreFetch,
} from '../../hlx6/mock-fetch.js';

const SHOW_ARCHIVE = { viewAllProjects: true, showArchivedProjects: true };
const SHOW_ACTIVE = { viewAllProjects: true, showArchivedProjects: false };

describe('dashboard project lists', () => {
  const { org, site } = makeSite();

  afterEach(() => restoreFetch());

  it('reports an archive list read that fails and reads it again next time', async () => {
    const archived = [{ path: `/${org}/${site}/.da/translation/archive/1.json`, lastModified: 1 }];
    let archiveReads = 0;
    installFetch(({ url }) => {
      if (!url.includes('/archive')) return new Response('[]', { status: 200 });
      archiveReads += 1;
      if (archiveReads === 1) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(archived), { status: 200 });
    });
    const errors = [];
    const { signal } = new AbortController();
    const data = await createProjectData({
      org, site, currentUser: 'me@example.com', handleError: (e) => errors.push(e), initialSignal: signal,
    });

    await data.applyFilters(SHOW_ARCHIVE, signal);
    expect(data.getTotalCount()).to.equal(0);
    expect(errors).to.have.length(1);
    expect(errors[0].criticalError.message).to.equal('Failed to fetch');

    await data.applyFilters(SHOW_ACTIVE, signal);
    await data.applyFilters(SHOW_ARCHIVE, signal);
    expect(data.getTotalCount()).to.equal(1);
    expect(calls.filter(({ url }) => url.includes('/archive'))).to.have.length(2);
  });

  it('reads a list that failed with an error status again next time', async () => {
    let archiveReads = 0;
    installFetch(({ url }) => {
      if (!url.includes('/archive')) return new Response('[]', { status: 200 });
      archiveReads += 1;
      return archiveReads === 1
        ? new Response('', { status: 503 })
        : new Response(JSON.stringify([{ path: `/${org}/${site}/.da/translation/archive/2.json`, lastModified: 2 }]), { status: 200 });
    });
    const errors = [];
    const { signal } = new AbortController();
    const data = await createProjectData({
      org, site, currentUser: 'me@example.com', handleError: (e) => errors.push(e), initialSignal: signal,
    });

    await data.applyFilters(SHOW_ARCHIVE, signal);
    expect(errors.map(({ criticalError }) => criticalError.status)).to.deep.equal([503]);
    await data.applyFilters(SHOW_ACTIVE, signal);
    await data.applyFilters(SHOW_ARCHIVE, signal);
    expect(archiveReads).to.equal(2);
    expect(data.getTotalCount()).to.equal(1);
  });
});
