# Quick-Edit Events

The quick-edit iframe boundary lets a lightweight DOM overlay (rendered on top of the
live-previewed page) exchange edits with a "host" that owns the real ProseMirror/Yjs
document. Communication happens over a `MessageChannel` port established by an `INIT`/
`READY` handshake, then a stream of typed messages in both directions.

The canonical list of `type` values lives in `nx/utils/message-types.js`, with the
payload shape for each documented inline as a comment next to the constant. **This
document does not repeat those payload shapes** — it exists to give the cross-repo
context a bare list of names and shapes can't: why a message exists, which host
implementations actually wire it up, and what to know before extending one.

## Two host flavors

The same iframe overlay script (`nx/public/plugins/quick-edit/quick-edit.js`) is driven
by one of two different hosts, depending on how it's loaded:

- **Standalone** (no `?controller=parent`): on `aem.page`, `quick-edit.js` first uses
  `quick-edit-portal.js` to mint the authenticated preview cookie, then embeds the
  `preview.da.live` page with `?controller=parent`. The top-level page relays the
  unchanged quick-edit protocol between that preview and the portal, which owns the
  ProseMirror/Yjs doc and plays the host role. On any other page (for example a
  `preview.da.live` page opened top-level, or a site's own loader on another host),
  `quick-edit.js` embeds the portal directly and the page itself talks to it.
  The portal's `INIT` needs `config.mountpoint` and `location.pathname`. When the payload
  has no mountpoint (`?quick-edit=on` or a branch name), `quick-edit.js` derives
  `https://content.da.live/<org>/<site>/` from a `<ref>--<site>--<org>.aem.page` or
  `.preview.da.live` host, and uses the page's path when the payload has no location.
  That's the document `preview.da.live` renders for the host: da-universal takes
  `<org>/<site>` from the host name, not from the site's content source, and the
  `aem.page` shell embeds that render. When a site's content source is another DA path
  or isn't DA, quick edit shows and edits `<org>/<site>`, which isn't what `aem.page`
  renders.
- **da-live-embedded** (`?controller=parent`): `quick-edit.js` skips the nested iframe
  and treats `window.parent` (da-live's `ew-editor-wysiwyg.js`) as the host. da-live's
  `ew-editor-doc.js` / `blocks/canvas/ew-editor-wysiwyg/quick-edit-controller.js` play
  the role `quick-edit-portal.js` plays in the standalone flow.

Several message types are only meaningful in one of these two flows — noted below.
Both hosts read `payload` directly off every message; there are no flat top-level
fields to merge.

## Before adding a new message type

Check `nx/utils/message-types.js` first — if the data you need is already carried by an
existing type, extend its payload (with a matching comment update) rather than adding a
parallel one. If you do add a new key:

1. Add the payload shape as an inline comment next to the constant in `message-types.js`.
2. Add an entry to the registry below with a short "why" — what capability it enables
   and which host(s) consume it. The name alone often isn't self-explanatory across two
   repos; that's the gap this doc fills.
3. If you're extending an **existing** message with new fields or a new consumer (not a
   brand-new type), add a note here too if the change isn't obvious from the payload
   comment alone (e.g. a field only one of the two hosts understands).

## Registry

| Name | Direction | Wired up in |
|---|---|---|
| `INIT` | Host → iframe | both hosts |
| `READY` | iframe → host | both hosts |
| `SET_BODY` | Host → iframe | both hosts |
| `SET_EDITOR_STATE` | Host → iframe | both hosts |
| `SET_CURSORS` | Host → iframe | both hosts |
| `SET_SELECTED_NODE` | Host → iframe | da-live only |
| `CURSOR_MOVE` | iframe → host | both hosts |
| `RELOAD` | iframe → host | both hosts |
| `GET_EDITOR` | iframe → host | both hosts |
| `NODE_UPDATE` | iframe ↔ host (edit/ack) | both hosts |
| `NODE_SELECT` | iframe → host | da-live only |
| `HISTORY` | iframe → host | both hosts |
| `NEW_VERSION` | iframe → host | da-live only |
| `SELECTION_CHANGE` | iframe → host | da-live only |
| `STORED_MARKS` | iframe → host | da-live only |
| `PREVIEW` | iframe ↔ host (request/reply) | standalone (quick-edit-portal) only |
| `IMAGE_REPLACE` | iframe ↔ host (request/reply) | both hosts |
| `DROP_TARGET` | Host ↔ iframe (request/reply) | da-live only |
| `SET_COMMENT_MARKERS` | Host → iframe | da-live only |
| `SCROLL_TO_POS` | Host → iframe | da-live only |
| `COMMENT_MARKER_CLICK` | iframe → host | da-live only |
| `COMMENT_MARKER_CLEAR` | iframe → host | da-live only |
| `COMMENT_SHORTCUT` | iframe → host | da-live only |
| `FOCUS_TOOLBAR` | iframe → host | da-live only |
| `FOCUS_EDITOR` | Host → iframe | da-live only |
| `QUICK_EDIT_IFRAME_CLICK` | iframe → host | da-live only |
| `SCROLL_CHANGE` | iframe → host | da-live only |

---

### `INIT`

`config.mountpoint` is the site's content source url (the sidekick's `contentSourceUrl`):
`https://content.da.live/{org}/{site}/` on DA sites, `https://api.aem.live/{org}/sites/{site}/source`
on hlx6 (source bus) sites. The portal reads org/site from either shape. A source bus site
without a url (site config `content.source` is `{ type: 'sourcebus' }`) gets no mountpoint;
the portal then uses `config.owner` / `config.repo` if nx2 `isHlx6` says the site is on
Helix 6. It ignores `apiUpgrade`, which the sidekick also sends as `true` for most legacy sites.
`isHlx6`, not the url shape, decides where the portal opens, uploads and previews the document.
If the check fails, the portal uses the legacy DA and Helix admin APIs, as before Helix 6 support.
Quick edit and the canvas both use the document's source URL as the collab room name.

The portal accepts `INIT` only from trusted origins (`src/origin.js`) and ignores the rest:

- Any site: `https://da.live`, `https://da.page`, `https://author.aem.live`,
  `https://experience.adobe.com`, `https://{branch}--da-live--adobe.aem.live` and `.aem.page`.
  `localhost` too, except when the portal runs on `https://da.live`. On `localhost`, `?quick-edit=on`
  opens the main branch portal (`main--da-live--adobe.aem.live`), same as `?quick-edit=main`.
- Only their own site: `https://{ref}--{site}--{org}` on `.aem.page`, `.aem.live`, `.aem.network`,
  `.preview.da.live` and `.stage-preview.da.live`, and `https://{snapshot}--{ref}--{site}--{org}.aem.reviews`.
  The host's org/site must equal the org/site resolved from `INIT`.
- Only their own site: `https://{previewHost}`, the custom preview host (`cdn.preview.host`) in the
  sidekick config of the org/site resolved from `INIT`. The portal reads that config only when no
  other rule matches the origin.

`location.pathname` must be a page path as `window.location.pathname` reports it. A portal serves
one document: after it accepts an `INIT`, it ignores any for another org, site or path.

### `DROP_TARGET`

da-live owns drags that start in another iframe (extension SDK drags and the AEM
Assets rail): a host overlay captures the pointer above every iframe, so the
preview never sees those drags or their content. The host asks quick-edit to
highlight (`hover`) or resolve (`resolve`) the point under the pointer: `html`
resolves to a before/after boundary between indexed content, `image` only to an
existing authored image. The reply carries the rendered document version so the
host can reject stale coordinates before applying the editor transaction.
While an edit acknowledgement or reload is pending, the reply is
`{ target: null, reason: 'busy' }` and the host retries briefly. `leave`,
cancellation and completion clear the highlight. Only da-live initiates this
flow; the standalone portal does not consume it.

Native drops from outside the browser are a separate path: only image Files on an
existing image are accepted, and they use `IMAGE_REPLACE` like the replace action.
When the host sends `INIT` with `config.disableLocalUpload: true` (da-live sets it from
the site's `aem.assets.disableLocalUpload`), the iframe refuses these drops too; images
then come from AEM Assets only.

### `SET_BODY` (`rerenderScope`)

Both hosts diff the document against the last body the preview received and send the
smallest part of `main` to re-render: a block, a section, an added/removed section, or the
page (all of `main`). Loaders opt in with `partialReload`, which automatically limits updates
to `main` and preserves header and footer. The reload callback must be able to decorate just
`replaced.el`; the iframe re-keys the indices of the DOM it keeps and falls back to the whole
of `main` whenever that mapping is ambiguous. Without `partialReload`, the whole body is
replaced. `quick-edit-init.js` uses an optional `reloadEditable(main)` export for custom
reloading when present. It covers both decoration and loading, replacing `decorateMain` plus
`loadSections`, which are the default when the hook is missing.
It receives an undecorated `main` (live for a whole-main reload, detached for inline,
section and block reloads), may be async, and modifies that `main` in place (including
replacing or re-wrapping the nodes inside it); no return value is required. The default
awaits `decorateMain(main)`, then `loadSections(main)`, or `loadBlocks(main)` when
`loadSections` is missing (`lib-franklin.js`, older `aem.js`). If `loadBlocks` returns an
array of block promises (early-2022 boilerplate, where it lived in `scripts.js`), those are
awaited too. `decorateMain` and one of the two loaders are required.
If neither pipeline is available, `quick-edit-init.js` replaces the whole body and calls the page's
`loadPage` (so header and footer re-render).
Without `loadPage` either (e.g. older `lib-franklin.js` sites that keep `decorateMain` and
`loadPage` private in `scripts.js`), it reads `globalThis.daQuickEditCompat`, which
da-universal sets at the end of such a proxied `scripts.js` to its in-scope `decorateMain`,
`loadBlocks` and `loadPage`. It runs while `scripts.js` evaluates, so it is set once the
initializer's import resolves. Exported functions always win over it. The compat
`decorateMain` is paired with the library's `loadSections`, or `loadBlocks` (compat first),
for a partial reload; otherwise the compat `loadPage` is used. Without any of these, edits are
shown undecorated in `main`.
`quick-edit-init.js` imports these functions from the same-origin `scripts.js` and `aem.js`
(or `lib-franklin.js`) URLs in the page's head, so neither module runs twice; without those
script tags it uses `/scripts/scripts.js` and the `aem.js` next to it, or `lib-franklin.js`
if `aem.js` fails to load.
All scopes use the same resolved `reloadEditable` function. `createReload` only handles
preparing the scope and inserting the reloaded nodes; it does not select any additional
page hooks or fallbacks.
An iframe `RELOAD` makes da-live re-send
everything not confirmed by the iframe itself, since it signals a failed `SET_EDITOR_STATE`.

### `SET_EDITOR_STATE` / `RELOAD`

Both hosts use `SET_EDITOR_STATE` for inline edits to rendered text. Creating a
mini-editor replaces only the element with the exact document index; a missing
target requests a resync, never replacement of the nearest preceding element.
The iframe coalesces failed updates into one `RELOAD` until another `SET_BODY`
arrives. Both hosts supply the document length change when an edit opens a
mini-editor for the first time, so later text, block, and image indices stay in
sync without guessed matches. Existing mini-editors calculate that change from
their own transactions instead.

Block-title rows and metadata tables have no inline counterpart in the preview.
Both hosts route their edits through scoped `SET_BODY` rerendering rather than
requesting mini-editors for text consumed or removed by serialization.

Both hosts resolve nested text to the outermost instrumented editable element.
For example, a heading inside a blockquote opens a mini-editor containing the
whole blockquote, not just the heading. This preserves quote/list wrappers and
their other children when the iframe sends the edited node back, and keeps
host-originated edits targeting the same indexed element.

### `SET_EDITOR_STATE` (inline editors)

Text edits inside one editable element skip `SET_BODY`: the iframe mounts a ProseMirror
editor in place of the element, which renders raw document markup (e.g. a
`<strong><a>` instead of the page's `a.button`, `:icon:` text instead of `span.icon`).
Once the editor is not focused (blur, or an edit made in the host), the iframe swaps
it back for static markup, but only for loaders with `partialReload`: it passes the element,
detached, to the reload callback as `replaced = { type: 'element', el }`; the callback may
return a replacement element. Before the swap, root and descendant indices and descendant
image versions are refreshed from the live editor, including updates made while decoration
was pending. Without
`partialReload` (e.g. site loaders calling `loadQuickEdit(payload, loadPage)`, or the
`loadPage` fallback above) a single element can't be decorated, so the editor stays open.

Content is always applied immediately, since later prose indices shift with it; only the
swap (and its decoration) waits. Leaving an iframe editor swaps it right away. Edits from the
host are timed per editor by the payload's `origin`: `local` (the host user, including their
undo/redo, and the default when missing) swaps 500 ms after the last local edit; `remote` (a
collaborator via Yjs) swaps 3 s after the first pending remote edit and never postpones a
pending swap, so continuous remote typing is still decorated every 3 s instead of on every
keystroke.

`quick-edit-init.js` handles that scope by putting the element into a detached `main`,
running the shared `reloadEditable(main)` pipeline described above, and returning the
indexed element. Without a shared reload pipeline, inline edits settle undecorated.

### `SET_SELECTED_NODE` / `NODE_SELECT`

Drive the selection-overlay feature: when a user clicks a block or image in the
quick-edit iframe, `NODE_SELECT` tells the host which node was picked so it can mirror
the selection in the real document (e.g. sync the outline panel); `SET_SELECTED_NODE`
is the reverse — the host tells the iframe to draw the selection outline/pill (e.g.
because the user selected the block elsewhere, like the outline panel or the doc
editor). Both only exist in the da-live-embedded flow — the standalone
`quick-edit-portal.js` host has no equivalent selection UI, so neither is wired up
there.

The block hover pill selects on `click`, not `mousedown`, so removing it cannot
cancel the native click before click forwarding observes it. The host acknowledges
iframe-originated selections without scrolling that same iframe; selections made
in the outline or document editor can still request scrolling.

### `NEW_VERSION`

Fired when the user presses the version-history shortcut (Cmd/Ctrl+Alt+S) while
typing inside a quick-edit field. Forwarded to da-live, which dispatches a DOM
`nx-canvas-new-version` event for the version-history feature to catch. Not wired up
in the standalone host — matches the known gap that this shortcut doesn't otherwise
work in layout/WYSIWYG mode.

### `SELECTION_CHANGE`

Keeps da-live's selection-driven toolbar in sync with text selections made inside the
quick-edit iframe (as opposed to `NODE_SELECT`, which is for whole-node/block
selection). Only consumed by da-live; the standalone host has no toolbar to sync.

### `STORED_MARKS`

Keeps the host's toolbar in sync when the user toggles a mark (e.g. Cmd+B) at a
collapsed cursor with no adjacent marked text to infer from. `CURSOR_MOVE`'s own
`marksBefore`/`marksAfter` heuristic (see `handleCursorMove` in da-live's
`utils/handlers.js`) only runs when the selection's anchor/head actually changes —
toggling a mark on a collapsed cursor doesn't move the selection, so that heuristic
never fires and `STORED_MARKS` is the only signal the toggle happened. Only consumed
by da-live; the standalone host has no toolbar to sync.

### `PREVIEW`

Request/reply pair scoped entirely to the standalone flow: the "Preview" action inside
the quick-edit iframe is only created when there's no `parentControllerPort` (i.e. not
embedded in da-live), so this message never appears on the da-live/WYSIWYG canvas path.
This is intentional scoping, not a gap — da-live has its own preview mechanism outside
this protocol.

### `IMAGE_REPLACE`

Image drag-drop upload flow, request/reply on the same type: the iframe sends the
upload request, the host replies with the same `IMAGE_REPLACE` type, distinguished by
`payload.error` (failure) vs `payload.newSrc` (success). Both hosts implement the full
round-trip. Hosts stamp every image in `SET_BODY` with its ProseMirror position
(`data-image-index`) and the document snapshot (`data-image-version`); `SET_EDITOR_STATE`
carries the same version for an active inline editor and refreshes it on every indexed
image and open editor, so a subsequent replacement elsewhere uses the current snapshot.
The iframe sends both values with
a per-upload `requestId`, and the host updates exactly that image only while the
document snapshot is current when the request arrives. During upload, the host
tracks that image through collaborative edits; unrelated edits do not cancel the
replacement, but deleting or changing the target image does. Replies echo
`requestId` so the iframe updates or clears only the picture that started the
upload. An out-of-date/missing index fails instead of choosing an image by URL.
For older iframes, a URL-only request is accepted only when it identifies
exactly one image.

Both hosts use nx2 `source.uploadMedia` on Helix 6. On legacy DA, the standalone portal
posts the multipart upload directly. Both reply with the url the upload returned:
a `content.da.live` url on DA sites, a media bus url on hlx6 sites (usually
relative, `./media_…`), which the iframe resolves against the page. In `SET_BODY` the
standalone portal keeps `./media_` refs relative in `<img>`, `<source srcset>` and linked
images (`<a data-edit-as="image">`), so the page resolves them against its own url like
delivered html (da-live's `prose2aem` would otherwise point them at the portal's origin).

Both hosts use `nx2/public/utils/quick-edit-images.js` for document versions,
image-position resolution, and replacement after upload. It accepts the host's
ProseMirror document/view without importing ProseMirror. Instrumentation and
request validation must use the same version generator within each host;
uploads and message replies remain host-specific.

After an inline edit, the host acknowledges `NODE_UPDATE` with the new `imageVersion`
and the edit's `nodeUpdateId`; the iframe has already shifted the affected image
positions and applies that version without rebuilding the page or losing the active
editor. A newer edit or full-body refresh invalidates older acknowledgements.

### Link-images and project decoration

A link-image (`editAs: 'image'`) is an editable image that publishes as
`<a href="…" title="alt" data-edit-as="image">…</a>`. The host stamps it in `SET_BODY`
with the same `data-image-index` and `data-image-version` as any image, but on the
anchor. Display and text edits always work. Image select and replace in layout mode
work only when the project's decoration keeps those attributes.

Project contract, for select and replace:

- Copy every `data-image-*` attribute from the source element (`img`, or
  `a[data-edit-as="image"]`) onto the rendered `img`, and render it as `picture img`.
  Both index and version are needed.
- Index restore and drop-listener setup run once after decoration (`setBody`). Images
  decorated later aren't droppable. This applies to all images.

What the iframe and host do when the contract isn't met:

- In a paragraph or block whose source contains a link-image, the iframe skips
  count-based index restore. Indices that survived decoration are kept. Elsewhere,
  restore is unchanged.
- If the document contains any link-image, the host refuses a selection that carries
  only a `src` (no index). Without a link-image, file-name matching is unchanged.
- `IMAGE_REPLACE` refuses without index and version, as for any image. Replacing a
  link-image with an upload clears `editAs`: the upload is a DA media file, so the
  result is a regular image. Uploads never carry `editAs`, on insert or replace, whatever
  the site's `imageType`; `assetNodeSpec` is for AEM assets only. Host-side AEM-asset
  replacement can instead preserve or set it: `updateImageInDocument` takes an optional `editAs` (omitted or `null`
  clears it, a string sets it), and hosts pass the `editAs` from `assetNodeSpec`.

So in a document with link-images, any image without its own `data-image-*`
attributes, regular or link, can't be selected or replaced in layout mode. Content
mode, saved HTML and text editing stay correct either way.

The iframe imports its parser from `https://da.live/deps/da-parser`. It must be
da-parser ≥ 2.2.0 to keep `editAs` through `NODE_UPDATE`; older iframes silently turn
the link-image into a regular image on the next text edit.

### Comments (`SET_COMMENT_MARKERS` / `SCROLL_TO_POS` / `COMMENT_MARKER_CLICK` / `COMMENT_MARKER_CLEAR` / `COMMENT_SHORTCUT`)

Drive the comments feature's overlay in layout/WYSIWYG mode. The comments UI (the panel,
threads, and anchoring) lives host-side in da-live; the iframe only renders a DOM overlay
of marker bubbles and highlights on top of the previewed page (`nx/public/plugins/quick-edit/src/comments.js`).

- `SET_COMMENT_MARKERS` — host pushes the current marker set (and which thread is selected)
  whenever comments change or panel visibility toggles; the iframe redraws the overlay from
  it. An empty set clears the overlay.
- `COMMENT_MARKER_CLICK` — the user clicked a marker/highlight in the overlay; the host
  selects that thread, scrolls to it, and opens the comments panel.
- `COMMENT_MARKER_CLEAR` — the user clicked empty space; the host clears the selected thread.
- `COMMENT_SHORTCUT` — the user pressed the comment shortcut (Cmd/Ctrl+Alt+M) while focused
  inside the iframe; the host opens the comments panel and starts a new comment on the
  current selection. (The host page has its own keydown handler for the same shortcut when
  focus is outside the iframe — see da-live's `canvas.js`.)
- `SCROLL_TO_POS` — host asks the iframe to scroll a comment's anchor position into view in
  layout mode (e.g. after selecting a thread in the panel). Split view scroll sync reuses it
  with `align` and `offset` (see below).

All five are da-live-embedded only; the standalone `quick-edit-portal.js` host has no
comments UI, so none are wired up there.

### Toolbar keyboard access (`FOCUS_TOOLBAR` / `FOCUS_EDITOR`)

da-live's formatting and block toolbars float in the host page, so keyboard users can't
Tab to them from the preview (WCAG 2.1.1). Keys pressed in the iframe never reach the host.

- `FOCUS_TOOLBAR` — the user pressed Alt+F10 inside the iframe (`src/toolbar-shortcut.js`);
  the host moves focus to the visible toolbar. The host handles the same shortcut itself when
  focus is in its doc editor.
- `FOCUS_EDITOR` — the host returns keyboard focus to the preview (Escape in the toolbar, or
  after a toolbar command). The inline editor usually settled to static markup once focus
  left the iframe, so the iframe reopens the last-blurred editor and restores its selection
  (`restoreEditorFocus` in `src/prose.js`). The restored caret is not reported back as a
  `CURSOR_MOVE`/`SELECTION_CHANGE`: the host already holds that selection, and da-live
  treats a caret move as a reason to drop a mark just queued from its toolbar (e.g. Bold).

Both are da-live-embedded only.

### `QUICK_EDIT_IFRAME_CLICK`

The name scopes clicks to the quick-edit preview iframe, not arbitrary iframes or host toolbars.

- **iframe → host**, payload `{ target?: string, source: 'ew-wysiwyg-layout' }` (`target` is
  undefined when the clicked element has no link / media / action URL or `data-rum-target`,
  as in RUM). All clicks inside this iframe belong to the layout editor, including editable
  text, active inline editors, blocks, images, selection/comment overlays and empty space.
- Clicks inside the preview iframe never bubble to the host document, so the host can't observe
  them — e.g. its RUM enhancer, unlike `ew-editor-doc`, whose shadow-DOM clicks retarget to the
  host element and are captured.
- The iframe (`src/click-forwarding.js`, installed by `setupParentController` in `quick-edit.js`,
  i.e. the `controller=parent` path) captures every click, derives `target` with the RUM
  enhancer's own `targetSelector` (vendored in `src/rum-target.js`: `data-rum-target`, else the
  link / media / form-action URL resolved to absolute, else undefined), and forwards it
  along with the layout RUM `source`. The da-live host handler attributes these messages to
  `ew-wysiwyg-layout` based on the iframe boundary, even if an older sender omits `source` or
  sends `ew-wysiwyg-doc`. The separate doc editor remains tracked by the host RUM enhancer.
  This keeps attribution consistent when the two repos deploy in either order. The standalone
  `quick-edit-portal.js` host does not consume it.

## Known gaps

- **Several payload fields are sent but not read by any current receiver:**
  `SELECTION_CHANGE.anchorX`/`anchorY`, `IMAGE_REPLACE` request's `mimeType`,
  `IMAGE_REPLACE` error reply's `originalSrc`. Not necessarily bugs — may be intended for a future
  consumer — but worth checking before assuming they're load-bearing.

### Split view scroll sync (`SCROLL_CHANGE` / `SCROLL_TO_POS` with `align`)

In da-live's split view the layout (this iframe) and the content (doc editor) panes follow
each other's scrolling. The host can't read a cross-origin iframe's scroll position or
layout, so the iframe reports them and the host does the mapping (`src/scroll-sync.js`).

- `SCROLL_CHANGE` — iframe → host on every scroll frame, on body resize, after each
  `SET_BODY` and once after `INIT`. `anchors` are the top-level `data-block-index` /
  `data-prose-index` elements that are rendered, as `[proseIndex, top]` in document
  coordinates; the host pairs them with the same positions in its doc editor. `inputAt` is
  the `Date.now()` of the last wheel, touch, key, pointer or drag-over input in the iframe (a
  held pointer counts while it scrolls, for scrollbar drags, and a touch until its scroll
  ends, but not for scrolls made by `SCROLL_TO_POS` with `align`), so the host can tell user scrolling from scrolling it
  caused itself.
- `SCROLL_TO_POS` with `align: 'top' | 'bottom'` — host asks for an instant scroll that puts
  the anchor's top plus `offset` at that viewport edge. Without `align` it keeps the smooth
  comment scroll. Hosts send `align` only after the iframe sent `SCROLL_CHANGE`, so an older
  iframe never gets a stream of smooth scrolls.

Both are da-live-embedded only; the standalone `quick-edit-portal.js` host has no split view.
