import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import '../../../nx/blocks/media-library/ui/views/mediainfo/mediainfo.js';

describe('media info source filenames', () => {
  let info;
  let container;

  beforeEach(() => {
    info = document.createElement('nx-media-info');
    info.org = 'org';
    info.repo = 'site';
    info.media = {
      url: 'https://main--site--org.aem.page/media_abc123.png',
      type: 'image',
      displayName: 'mountain.png',
    };
    info._loading = true;
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('shows each distinct source filename once while metadata is loading', () => {
    info.media.originalPath = JSON.stringify([
      '/media/mountain.png',
      '/.page/mountain.png',
      '/other/mountain%20copy.png',
      '/media/copies/mountain,third.png',
      '/media/media_abc123.png',
    ]);
    render(info.renderInfoTab(), container);

    const items = [...container.querySelectorAll('.source-filenames li')];
    expect(items.map((item) => item.querySelector('.source-file-name').textContent))
      .to.deep.equal(['mountain.png', 'mountain copy.png', 'mountain,third.png']);
    expect(container.querySelector('.source-file-folder')).to.equal(null);
    expect(container.textContent).to.include('Source names');
  });

  it('hides the list when navigating to an asset with one or no source filename', () => {
    info.media.originalPath = JSON.stringify(['/media/mountain.png', '/media/copy.png']);
    render(info.renderInfoTab(), container);
    expect(container.querySelectorAll('.source-filenames li')).to.have.lengthOf(2);

    [
      undefined,
      '/media/mountain.png',
      JSON.stringify(['/media/mountain.png']),
      JSON.stringify(['/.page-one/mountain.png', '/.page-two/mountain.png']),
      JSON.stringify(['/media/mountain.png', '/media/media_abc123.png']),
    ].forEach((path) => {
      info.media.originalPath = path;
      render(info.renderInfoTab(), container);
      expect(container.querySelector('.source-filenames')).to.equal(null);
      expect(container.textContent).not.to.include('Source names');
    });
  });

  it('extracts distinct names from bare names, root paths and source URLs', () => {
    info.media.originalPath = JSON.stringify([
      'mountain.png',
      '/copy.png',
      'https://example.org/assets/third.png?path=/different',
    ]);
    render(info.renderInfoTab(), container);

    const items = [...container.querySelectorAll('.source-filenames li')];
    expect(items.map((item) => item.querySelector('.source-file-name').textContent))
      .to.deep.equal(['mountain.png', 'copy.png', 'third.png']);
    expect(container.querySelector('.source-file-folder')).to.equal(null);
  });
});
