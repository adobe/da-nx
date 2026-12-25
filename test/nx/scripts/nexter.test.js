import { expect } from '@esm-bundle/chai';
import { getEnv } from '../../../nx/scripts/nexter.js';

describe('env', () => {
  it('is prod on production hosts', () => {
    expect(getEnv({ host: 'da.live' })).to.equal('prod');
    expect(getEnv({ host: 'main--da-nx--adobe.aem.live' })).to.equal('prod');
    expect(getEnv({ host: 'main--da-nx--adobe.preview.da.live' })).to.equal('prod');
  });

  it('is stage on preview hosts and on the stage of preview.da.live', () => {
    expect(getEnv({ host: 'main--da-nx--adobe.aem.page' })).to.equal('stage');
    expect(getEnv({ host: 'main--da-nx--adobe.stage-preview.da.live' })).to.equal('stage');
  });

  it('is dev on localhost', () => {
    expect(getEnv({ host: 'localhost:6456' })).to.equal('dev');
  });
});
