// Canonical postMessage `type` values for the quick-edit iframe <-> host boundary.
// Shared by nx/public/plugins/quick-edit/ and nx/blocks/quick-edit-portal/. da-live
// re-exports this same object from blocks/canvas/utils/quick-edit-messages.js (forces
// nx/, never nx2/) — coordinate renames/moves with that file.
// Payload shape is documented per-key below; see docs/quick-edit-events.md for narrative
// context (why a message exists, which host implementations wire it up).
export const MESSAGE_TYPES = Object.freeze({
  // Host <-> iframe: handshake
  // config.disableLocalUpload: refuse native image file drops (AEM Assets only)
  INIT: 'init', // { config: { mountpoint: DA content or hlx6 source bus url, owner, repo, canWrite, disableLocalUpload }, location: { pathname } }
  READY: 'ready', // { canWrite: boolean } from the quick-edit portal once it opened the document, else no payload

  // Host -> iframe
  SET_BODY: 'set-body', // { body: string, documentVersion?: string, rerenderScope?: { type: 'page' } | { type: 'section' | 'section-added' | 'section-removed', sectionIndex: number } | { type: 'block', sectionIndex: number, blockIndex: number } }
  SET_EDITOR_STATE: 'set-editor-state', // { editorState: PM node JSON, cursorOffset: number, imageVersion, lengthDiff?: number (host doc size change from the edit that produced this state), origin?: 'local' | 'remote' (who made the edit; remote edits are decorated later, missing means local) }
  SET_CURSORS: 'set-cursors', // { cursors: [{ proseIndex, remote, color }] }
  SET_SELECTED_NODE: 'set-selected-node', // { node: { anchorType, proseIndex, ... } | null, scrollIntoView }
  SET_COMMENT_MARKERS: 'set-comment-markers', // { markers: [...], selectedThreadId: string | null }
  SCROLL_TO_POS: 'scroll-to-pos', // { proseIndex: number, align?: 'top' | 'bottom', offset?: number } — scroll layout mode to a comment; with align, put the anchor's top + offset at that viewport edge at once
  FOCUS_EDITOR: 'focus-editor', // no payload — return keyboard focus to the last inline editor

  // Iframe -> host: ongoing
  CURSOR_MOVE: 'cursor-move', // { cursorOffset?, textCursorOffset? } — absent = clear remote cursor
  RELOAD: 'reload', // no payload
  GET_EDITOR: 'get-editor', // { cursorOffset: number }
  NODE_UPDATE: 'node-update', // iframe -> host: { node, cursorOffset }; host -> iframe: { imageVersion }
  NODE_SELECT: 'node-select', // { node: { anchorType, proseIndex, src?, blockIndex? } | null }
  HISTORY: 'history', // { action: 'undo' | 'redo' }
  NEW_VERSION: 'new-version', // no payload
  SELECTION_CHANGE: 'selection-change', // { anchor, head, anchorX, anchorY }
  SCROLL_CHANGE: 'scroll-change', // { scrollY, viewportHeight, scrollHeight, anchors: [proseIndex, top][], inputAt: ms of last user input, 0 = none }
  STORED_MARKS: 'stored-marks', // { marks: PM Mark.toJSON()[] }
  COMMENT_MARKER_CLICK: 'comment-marker-click', // { payload: { threadId: string } }
  COMMENT_MARKER_CLEAR: 'comment-marker-clear', // no payload
  COMMENT_SHORTCUT: 'comment-shortcut', // no payload
  FOCUS_TOOLBAR: 'focus-toolbar', // no payload — the user pressed Alt+F10 to reach the host toolbar
  QUICK_EDIT_IFRAME_CLICK: 'quick-edit-iframe-click', // { target?: string, source: 'ew-wysiwyg-layout' } — quick-edit iframe clicks; `target` in RUM format
  PREVIEW: 'preview', // request: no payload; reply: { ok: boolean, error?: string }
  DROP_TARGET: 'drop-target', // Host -> iframe: { phase: 'hover' | 'resolve' | 'leave', kind: 'html' | 'image', x?, y?, requestId? }; reply: { requestId, documentVersion, target: { anchor: { kind: 'block' | 'text' | 'image' | 'main', index }, side: 'before' | 'after' } | { proseIndex, imageVersion, originalSrc } | null, reason?: 'busy' }

  // Iframe -> host: { proseIndex, imageVersion, requestId, imageData, fileName,
  //                  mimeType, originalSrc }
  // Host -> iframe: { proseIndex, requestId, originalSrc, newSrc?, error? }
  IMAGE_REPLACE: 'image-replace',
});
