import { expect } from '@esm-bundle/chai';
import { ySyncPluginKey } from 'da-y-wrapper';
import { MESSAGE_TYPES } from '../../../../nx/utils/message-types.js';
import openPortal from './open-portal.js';

describe('quick-edit portal without write', () => {
  let portal;
  let replies;

  // Resolves with the page body once the portal handled the messages.
  const send = (...messages) => new Promise((resolve) => {
    replies = [];
    portal.port.onmessage = ({ data }) => {
      if (data.type === MESSAGE_TYPES.SET_BODY) resolve(data.payload.body);
      else if (data.type !== MESSAGE_TYPES.SET_CURSORS) replies.push(data.type);
    };
    [...messages, { type: MESSAGE_TYPES.RELOAD }].forEach((m) => portal.port.postMessage(m));
  });

  before(async () => {
    portal = await openPortal({ site: 'read', actions: 'read' });
    window.view.dispatch(window.view.state.tr.insertText('stored', 1));
    await send();
  });

  after(() => portal.close());

  it('tells the page', () => {
    expect(portal.ready).to.deep.equal({
      type: MESSAGE_TYPES.READY, payload: { canWrite: false },
    });
  });

  it('ignores text, image and undo changes', async () => {
    const node = { type: 'paragraph', content: [{ type: 'text', text: 'typed' }] };
    const body = await send(
      { type: MESSAGE_TYPES.NODE_UPDATE, payload: { node, cursorOffset: 1 } },
      { type: MESSAGE_TYPES.IMAGE_REPLACE, payload: { fileName: 'a.png' } },
      { type: MESSAGE_TYPES.HISTORY, payload: { action: 'undo' } },
    );
    expect(replies).to.deep.equal([]);
    expect(body).to.contain('stored');
    expect(window.view.state.doc.textContent).to.equal('stored');
  });

  it('still follows the edits of others after a click', async () => {
    const click = (textCursorOffset) => ({
      type: MESSAGE_TYPES.CURSOR_MOVE, payload: { cursorOffset: 0, textCursorOffset },
    });
    const { doc, type } = ySyncPluginKey.getState(window.view.state);
    const text = type.get(0).get(0);

    await send(click(2));
    doc.transact(() => text.insert(6, ' by an author'), 'remote');
    await send(click(3));

    expect(window.view.state.doc.textContent).to.equal('stored by an author');
    expect(text.toString()).to.equal('stored by an author');
  });
});
