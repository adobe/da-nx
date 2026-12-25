import { expect } from '@esm-bundle/chai';
import { handleIndexingEvent } from '../../../nx/blocks/media-library/core/indexing-adapter.js';
import { getAppState, updateAppState } from '../../../nx/blocks/media-library/core/state.js';
import {
  createBuildCompleteEvent,
  createBuildDataEvent,
  createBuildStartedEvent,
  createBuildErrorEvent,
  createBuildProgressEvent,
  createIndexLoadedEvent,
} from '../../../nx/blocks/media-library/indexing/events.js';

const busyEvent = () => createBuildErrorEvent('RATE_LIMITED', 'This site is busy', null, false);

describe('indexing adapter on a busy site', () => {
  beforeEach(() => {
    updateAppState({ siteBusy: false, persistentError: null, mediaData: null });
  });

  it('shows the busy state when a build finds the site busy before any media loaded', () => {
    handleIndexingEvent(busyEvent());

    expect(getAppState().siteBusy).to.equal(true);
  });

  it('keeps the incomplete list banner when a build finds the site busy', () => {
    updateAppState({ mediaData: [{ hash: 'a' }], persistentError: { message: 'incomplete' } });

    handleIndexingEvent(busyEvent());

    expect(getAppState().siteBusy).to.equal(false);
    expect(getAppState().persistentError?.message).to.equal('incomplete');
  });

  it('clears the busy state once the index loads', () => {
    updateAppState({ siteBusy: true });

    handleIndexingEvent(createIndexLoadedEvent([{ hash: 'a' }]), () => {});

    expect(getAppState().siteBusy).to.equal(false);
  });

  it('clears the busy state once a build completes', () => {
    updateAppState({ siteBusy: true });

    handleIndexingEvent(createBuildCompleteEvent([{ hash: 'a' }], 1000, true, false), () => {});

    expect(getAppState().siteBusy).to.equal(false);
  });
});

describe('indexing adapter on an incomplete build', () => {
  it('shows a warning', () => {
    handleIndexingEvent(createBuildProgressEvent('incomplete', '3 pages could not be read'));

    expect(getAppState().notification).to.deep.equal({
      heading: 'Warning', message: '3 pages could not be read', type: 'danger',
    });
  });
});

describe('image links that no upload matches yet', () => {
  const link = {
    hash: '/media/photo.png', url: 'https://main--site--org.aem.page/media/photo.png', type: 'image', operation: 'auditlog-parsed', doc: '/a.md',
  };
  const image = { hash: '1', url: 'https://main--site--org.aem.page/media_1.png', type: 'image', operation: 'ingest', doc: '' };

  it('stay hidden while a build is running', () => {
    handleIndexingEvent(createBuildStartedEvent('full'));
    handleIndexingEvent(createBuildDataEvent([link, image]));

    expect(getAppState().progressiveMediaData.map(({ hash }) => hash)).to.deep.equal(['1']);
  });
});
