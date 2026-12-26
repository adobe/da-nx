import { expect } from '@esm-bundle/chai';
import {
  sheet2object, object2sheet, getFirstSheet, getSheetByName, setPageTitle,
} from '../../../nx2/utils/utils.js';

describe('sheet2object', () => {
  it('converts a single-sheet doc to a simple object', () => {
    const sheet = {
      total: 1,
      limit: 1,
      offset: 0,
      data: [{ title: 'Foo', path: '/path.html' }],
      ':colWidths': [50, 50],
      ':sheetname': 'library',
      ':type': 'sheet',
    };
    expect(sheet2object(sheet)).to.deep.equal({
      library: [{ title: 'Foo', path: '/path.html' }],
    });
  });

  it('converts a multi-sheet doc to a simple object', () => {
    const sheet = {
      ':type': 'multi-sheet',
      ':names': ['library', 'permissions'],
      library: { total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }] },
      permissions: { total: 1, limit: 1, offset: 0, data: [{ email: 'a@b.com' }] },
    };
    expect(sheet2object(sheet)).to.deep.equal({
      library: [{ title: 'Foo' }],
      permissions: [{ email: 'a@b.com' }],
    });
  });

  it('uses a subsheet\'s own :sheetname to override its :names entry', () => {
    const sheet = {
      ':type': 'multi-sheet',
      ':names': ['sheet1'],
      sheet1: {
        total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }], ':sheetname': 'library',
      },
    };
    expect(sheet2object(sheet)).to.deep.equal({ library: [{ title: 'Foo' }] });
  });

  it('passes through non-sheet input unchanged', () => {
    expect(sheet2object(null)).to.equal(null);
    expect(sheet2object({ foo: 'bar' })).to.deep.equal({ foo: 'bar' });
  });
});

describe('object2sheet', () => {
  it('converts a single-key object to a single-sheet doc', () => {
    const obj = { library: [{ title: 'Foo', path: '/path.html' }] };
    expect(object2sheet(obj)).to.deep.equal({
      total: 1,
      limit: 1,
      offset: 0,
      data: [{ title: 'Foo', path: '/path.html' }],
      ':sheetname': 'library',
      ':type': 'sheet',
    });
  });

  it('converts a multi-key object to a multi-sheet doc', () => {
    const obj = {
      library: [{ title: 'Foo' }],
      permissions: [{ email: 'a@b.com' }],
    };
    expect(object2sheet(obj)).to.deep.equal({
      ':type': 'multi-sheet',
      ':names': ['library', 'permissions'],
      library: { total: 1, limit: 1, offset: 0, data: [{ title: 'Foo' }] },
      permissions: { total: 1, limit: 1, offset: 0, data: [{ email: 'a@b.com' }] },
    });
  });

  it('round-trips through sheet2object', () => {
    const obj = { library: [{ title: 'Foo' }], permissions: [{ email: 'a@b.com' }] };
    expect(sheet2object(object2sheet(obj))).to.deep.equal(obj);
  });
});

describe('getFirstSheet', () => {
  it('returns data for a single sheet', () => {
    expect(getFirstSheet({ ':type': 'sheet', data: [{ key: 'a' }] })).to.deep.equal([{ key: 'a' }]);
  });

  it('returns the first named sheet for a multi-sheet', () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['first', 'second'],
      first: { data: [{ key: 'a' }] },
      second: { data: [{ key: 'b' }] },
    };
    expect(getFirstSheet(json)).to.deep.equal([{ key: 'a' }]);
  });

  it('returns undefined for null or empty input', () => {
    expect(getFirstSheet(null)).to.equal(undefined);
    expect(getFirstSheet({})).to.equal(undefined);
  });
});

describe('getSheetByName', () => {
  it('returns the data of a single sheet with that name', () => {
    const json = { ':type': 'sheet', ':sheetname': 'flags', data: [{ key: 'a' }] };
    expect(getSheetByName(json, 'flags')).to.deep.equal([{ key: 'a' }]);
  });

  it('returns undefined for a single sheet with another or no name', () => {
    const data = [{ key: 'a' }];
    expect(getSheetByName({ ':type': 'sheet', ':sheetname': 'data', data }, 'flags')).to.equal(undefined);
    expect(getSheetByName({ ':type': 'sheet', data }, 'flags')).to.equal(undefined);
  });

  it('returns the named sheet of a multi-sheet', () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['data', 'flags'],
      data: { data: [{ key: 'a' }] },
      flags: { data: [{ key: 'b' }] },
    };
    expect(getSheetByName(json, 'flags')).to.deep.equal([{ key: 'b' }]);
    expect(getSheetByName(json, 'library')).to.equal(undefined);
  });

  it('returns undefined for null or empty input', () => {
    expect(getSheetByName(null, 'flags')).to.equal(undefined);
    expect(getSheetByName({}, 'flags')).to.equal(undefined);
  });
});

describe('setPageTitle', () => {
  let title;
  beforeEach(() => { title = document.title; });
  afterEach(() => { document.title = title; });

  it('appends the product name to the page name', () => {
    setPageTitle('Translate project');
    expect(document.title).to.equal('Translate project | Experience Workspace');
  });

  it('uses only the product name without a page name', () => {
    setPageTitle();
    expect(document.title).to.equal('Experience Workspace');
  });
});
