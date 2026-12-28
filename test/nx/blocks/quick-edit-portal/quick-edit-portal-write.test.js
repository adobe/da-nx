import { expect } from '@esm-bundle/chai';
import { MESSAGE_TYPES } from '../../../../nx/utils/message-types.js';
import openPortal from './open-portal.js';

describe('quick-edit portal with write', () => {
  it('tells the page and applies its changes', async () => {
    const portal = await openPortal({ site: 'write', actions: 'read,write' });
    try {
      expect(portal.ready).to.deep.equal({
        type: MESSAGE_TYPES.READY, payload: { canWrite: true },
      });
      const applied = portal.next(MESSAGE_TYPES.NODE_UPDATE);
      const node = { type: 'paragraph', content: [{ type: 'text', text: 'typed' }] };
      portal.port.postMessage({ type: MESSAGE_TYPES.NODE_UPDATE, payload: { node, cursorOffset: 1, nodeUpdateId: 'a' } });

      expect((await applied).payload.nodeUpdateId).to.equal('a');
      expect(window.view.state.doc.textContent).to.equal('typed');
    } finally {
      portal.close();
    }
  });
});
