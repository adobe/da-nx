import { expect } from '@esm-bundle/chai';
import { getCompletedPages } from '../../../../nx/blocks/loc/views/complete/pages.js';

const baseProject = () => ({
  org: 'adobe',
  site: 'geo',
  sourceLocations: ['/en'],
  options: { 'source.language': { location: '/en' } },
  urls: [
    { suppliedPath: '/en/foo', basePath: '/foo' },
    { suppliedPath: '/en/bar/', basePath: '/bar/' },
    { suppliedPath: '/en/data.json', basePath: '/data.json' },
  ],
});

describe('getCompletedPages', () => {
  it('returns no groups without urls or langs', () => {
    expect(getCompletedPages(undefined)).to.deep.equal([]);
    expect(getCompletedPages({ ...baseProject(), langs: [] })).to.deep.equal([]);
    expect(getCompletedPages({ ...baseProject(), urls: [], langs: [{ code: 'de' }] })).to.deep.equal([]);
  });

  it('lists translated pages as AEM paths', () => {
    const project = {
      ...baseProject(),
      langs: [{
        code: 'de',
        name: 'German',
        location: '/de',
        action: 'translate',
        translation: { status: 'complete', saved: 3 },
      }],
    };
    const [group] = getCompletedPages(project);
    expect(group).to.include({ id: 'de-translate', name: 'German', location: '/de', action: 'translate', saved: 3 });
    expect(group.pages).to.deep.equal([
      '/adobe/geo/de/foo',
      '/adobe/geo/de/bar/index',
      '/adobe/geo/de/data.json',
    ]);
  });

  it('lists copied pages', () => {
    const project = {
      ...baseProject(),
      langs: [{
        code: 'en-gb',
        name: 'English (UK)',
        location: '/en-gb',
        action: 'copy',
        copy: { status: 'complete', saved: 3 },
      }],
    };
    const [group] = getCompletedPages(project);
    expect(group).to.include({ id: 'en-gb-copy', action: 'copy' });
    expect(group.pages).to.deep.equal([
      '/adobe/geo/en-gb/foo',
      '/adobe/geo/en-gb/bar/index',
      '/adobe/geo/en-gb/data.json',
    ]);
  });

  it('adds a group per rollout locale', () => {
    const project = {
      ...baseProject(),
      langs: [{
        code: 'de',
        name: 'German',
        location: '/de',
        action: 'translate',
        translation: { status: 'complete', saved: 3 },
        rollout: { status: 'complete' },
        locales: [{ code: '/de-ch', saved: 3 }, { code: '/de-at', saved: 2 }],
      }],
    };
    const groups = getCompletedPages(project);
    expect(groups.map(({ id }) => id)).to.deep.equal(['de-translate', 'de-rollout-/de-ch', 'de-rollout-/de-at']);
    expect(groups[1]).to.include({ location: '/de-ch', action: 'rollout', saved: 3 });
    expect(groups[1].pages).to.deep.equal([
      '/adobe/geo/de-ch/foo',
      '/adobe/geo/de-ch/bar/index',
      '/adobe/geo/de-ch/data.json',
    ]);
    expect(groups[2].pages[0]).to.equal('/adobe/geo/de-at/foo');
  });

  it('lists rollout-only langs', () => {
    const project = {
      ...baseProject(),
      langs: [{
        code: 'de',
        name: 'German',
        location: '/de',
        action: 'rollout',
        rollout: { status: 'complete' },
        locales: [{ code: '/de-ch', saved: 3 }],
      }],
    };
    const groups = getCompletedPages(project);
    expect(groups).to.have.length(1);
    expect(groups[0].pages[0]).to.equal('/adobe/geo/de-ch/foo');
  });

  it('prefixes paths with the snapshot', () => {
    const project = {
      ...baseProject(),
      snapshot: 'spring',
      langs: [{
        code: 'de',
        name: 'German',
        location: '/de',
        action: 'translate',
        translation: { status: 'complete' },
        rollout: { status: 'complete' },
        locales: [{ code: '/de-ch' }],
      }],
    };
    const [translate, rollout] = getCompletedPages(project);
    expect(translate.pages[0]).to.equal('/adobe/geo/.snapshots/spring/de/foo');
    expect(rollout.pages[0]).to.equal('/adobe/geo/.snapshots/spring/de-ch/foo');
  });

  it('skips cancelled and unfinished langs', () => {
    const project = {
      ...baseProject(),
      langs: [
        {
          code: 'de',
          location: '/de',
          action: 'translate',
          translation: { status: 'cancelled' },
          locales: [{ code: '/de-ch' }],
        },
        { code: 'fr', location: '/fr', action: 'copy', copy: { status: 'cancelled' } },
        { code: 'es', location: '/es', action: 'translate', translation: { status: 'error' } },
        { code: 'skip', location: '/skip', action: 'skip' },
      ],
    };
    expect(getCompletedPages(project)).to.deep.equal([]);
  });

  it('keeps paths outside the source location', () => {
    const project = {
      ...baseProject(),
      urls: [{ suppliedPath: '/shared/foo', basePath: '/shared/foo' }],
      langs: [{
        code: 'de',
        location: '/de',
        action: 'translate',
        translation: { status: 'complete' },
      }],
    };
    const [group] = getCompletedPages(project);
    expect(group.pages).to.deep.equal(['/adobe/geo/de/shared/foo']);
  });
});
