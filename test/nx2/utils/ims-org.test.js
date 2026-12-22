import { expect } from '@esm-bundle/chai';
import { getOrgId } from '../../../nx2/utils/ims-org.js';

describe('ims-org getOrgId', () => {
  it('returns the first product context that names an owning org', () => {
    expect(getOrgId([
      { prodCtx: { serviceCode: 'dma_tartan' } },
      { prodCtx: { owningEntity: 'ORG1@AdobeOrg' } },
      { prodCtx: { owningEntity: 'ORG2@AdobeOrg' } },
    ])).to.equal('ORG1@AdobeOrg');
  });

  it('returns undefined when no context names an org', () => {
    expect(getOrgId(undefined)).to.equal(undefined);
    expect(getOrgId([{ prodCtx: {} }, {}])).to.equal(undefined);
  });
});
