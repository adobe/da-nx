import { expect } from '@esm-bundle/chai';
import { MESSAGE_TYPES } from '../../../../../nx/utils/message-types.js';

describe('quick-edit page without write', () => {
  // Each test needs its own module instance, which keeps one controller port.
  async function openEditor({ name, canWrite, ready }) {
    const url = window.location.href;
    const { port1, port2 } = new MessageChannel();
    window.history.replaceState(null, '', '?controller=parent');
    const moduleUrl = new URL('../../../../../nx/public/plugins/quick-edit/quick-edit.js', import.meta.url);
    moduleUrl.searchParams.set('test', name);
    const { default: loadQuickEdit } = await import(moduleUrl.href);
    const next = (type) => new Promise((resolve) => {
      port1.onmessage = ({ data }) => { if (data.type === type) resolve(data); };
    });
    try {
      await loadQuickEdit({}, async () => {});
      const connected = next(MESSAGE_TYPES.READY);
      window.dispatchEvent(new MessageEvent('message', {
        source: window.parent,
        ports: [port2],
        data: { type: MESSAGE_TYPES.INIT, payload: { config: { canWrite } } },
      }));
      await connected;
      port1.postMessage(ready);
      document.body.innerHTML = '<main><div><p data-prose-index="1">text</p></div></main>';
      const reported = next(MESSAGE_TYPES.SCROLL_CHANGE);
      port1.postMessage({
        type: MESSAGE_TYPES.SET_EDITOR_STATE,
        payload: { cursorOffset: 1, editorState: { type: 'paragraph', content: [{ type: 'text', text: 'text' }] } },
      });
      port1.postMessage({
        type: MESSAGE_TYPES.SCROLL_TO_POS, payload: { proseIndex: 1, align: 'top', offset: 0 },
      });
      await reported;
      return document.querySelector('.ProseMirror').contentEditable;
    } finally {
      document.querySelector('.prosemirror-editor')?.view.destroy();
      document.body.innerHTML = '';
      port1.close();
      window.history.replaceState(null, '', url);
    }
  }

  it('opens read-only editors when the portal has no write', async () => {
    const ready = { type: MESSAGE_TYPES.READY, payload: { canWrite: false } };
    expect(await openEditor({ name: 'no-write', canWrite: true, ready })).to.equal('false');
  });

  it('stays editable when READY has no payload', async () => {
    const ready = { type: MESSAGE_TYPES.READY };
    expect(await openEditor({ name: 'no-payload', canWrite: true, ready })).to.equal('true');
  });

  it('stays read-only when only READY says it can write', async () => {
    const ready = { type: MESSAGE_TYPES.READY, payload: { canWrite: true } };
    expect(await openEditor({ name: 'host-read-only', canWrite: false, ready })).to.equal('false');
  });
});
