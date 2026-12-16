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

  it('shows multiple source filenames and their folders while metadata is loading', () => {
    info.media.originalPath = JSON.stringify([
      '/media/mountain.png',
      '/other/mountain%20copy.png',
      '/media/copies/mountain,third.png',
    ]);
    render(info.renderInfoTab(), container);

    const items = [...container.querySelectorAll('.source-filenames li')];
    expect(items.map((item) => item.querySelector('.source-file-name').textContent))
      .to.deep.equal(['mountain.png', 'mountain copy.png', 'mountain,third.png']);
    expect(items.map((item) => item.querySelector('.source-file-folder').textContent))
      .to.deep.equal(['/media', '/other', '/media/copies']);
    expect(container.textContent).to.include('Source names');
  });

  it('hides the list when navigating to an asset with one or no source filename', () => {
    info.media.originalPath = JSON.stringify(['/media/mountain.png', '/media/copy.png']);
    render(info.renderInfoTab(), container);
    expect(container.querySelectorAll('.source-filenames li')).to.have.lengthOf(2);

    [undefined, '/media/mountain.png', JSON.stringify(['/media/mountain.png'])].forEach((path) => {
      info.media.originalPath = path;
      render(info.renderInfoTab(), container);
      expect(container.querySelector('.source-filenames')).to.equal(null);
      expect(container.textContent).not.to.include('Source names');
    });
  });

  it('handles bare names, root folders, and source URLs without inventing folder paths', () => {
    info.media.originalPath = JSON.stringify([
      'mountain.png',
      '/copy.png',
      'https://example.org/assets/third.png?path=/different',
    ]);
    render(info.renderInfoTab(), container);

    const items = [...container.querySelectorAll('.source-filenames li')];
    expect(items.map((item) => item.querySelector('.source-file-name').textContent))
      .to.deep.equal(['mountain.png', 'copy.png', 'third.png']);
    expect(items.map((item) => item.querySelector('.source-file-folder')?.textContent))
      .to.deep.equal([undefined, '/', '/assets']);
  });
});
