# Structured content preview SDK

Shows a structured content record on the customer's own website while it is being edited, unsaved changes included. The editor (or a preview extension inside it) frames the website and streams it the record; the website overlays that record on the content it fetched itself.

- `nx/public/sc-preview/v1/index.js`: the website side, `connect()`.
- `nx/public/sc-preview/v1/host.js`: the editor side, `createPreviewHost()`.
- `nx/public/sc-preview/v1/selection.js`: click to edit, used through `preview.enableSelection()`.
- `nx/public/sc-preview/v1/protocol.js`: the message shapes both sides share.

The `v1` in the path is the protocol version. A breaking change gets a new folder, so a website never breaks because the editor moved on.

## Website: the minimal change

```js
const SDK = 'https://da.live/nx/public/sc-preview/v1/index.js';
// The origin of the preview extension that frames the site.
const HOSTS = ['https://preview.example.com'];

// Only when framed: outside the editor nothing loads and the site behaves as in production.
if (window.parent !== window) {
  const { connect } = await import(SDK);
  const preview = await connect({ hosts: HOSTS });
  // The DA document this page shows, e.g. '/roasts/decaf'.
  preview?.onRecord((data) => render(data), { path: documentPath });
}
```

Run it in a module script (`<script type="module">`): it uses top-level `await`.

- No query parameter. The website asks its parent with a `hello` and accepts the answer only from an origin in `hosts`. Without an accepted answer, `connect()` resolves `null` after 3 s and nothing changes.
- `onRecord(callback, { path })` gets the record's `data` (the document without its metadata). `path` is the DA document path, site relative and without `.json`: the same value the preview extension puts into the page URL. It is often not `location.pathname`; a page that passes another path never gets a record and the editor keeps saying "Connecting…". Leave out `path`, `onRecord((data, record) => …)`, to take every record, for a page that shows the edited document in several places; `record.path` says which. With `path`, a record of another document doesn't reach the callback, so it is not reported as shown. The editor learns the edit is shown once the callback, or the promise it returns, resolves. Throw or reject when the record could not be shown; a record no callback takes is not reported as shown either.
- Lists the website fetched itself (an index, a search, a feed) take the edit with `preview.overlay(items)`: the item whose `path` matches is merged with the edited data. Pass `{ pathOf, merge }` for other item shapes.
- If the website sends CSP headers, `frame-ancestors` must allow every page above it: `https://da.live` and the preview extension's origin. `script-src` must allow this file.

`connect({ hosts })` takes the origins allowed to preview the site: exact strings or RegExps. The default is `https://da.live`, which only works when the editor frames the site itself. A preview extension frames it from its own origin, so put that origin in the list, as above. A welcome from an origin that is not in the list is ignored with a console warning that names the origin. To try a locally running extension (`aem up`), add its origin too, for example `http://localhost:3000`.

### Trust

Only list origins you control, and only preview websites you control. The website receives the unsaved draft, and in edit mode what it sends goes into the form and is saved, so the editor treats a listed website as trusted, like the author's own input. A listed website can change or clear any editable field of the document that is open. An edit for another document, or from a page that has since reloaded, is dropped.

## Website: click to edit

The site says which element shows which field; the SDK does the rest.

```jsx
const { connect, sc } = await import(SDK);

const preview = await connect({ hosts: HOSTS });
preview?.enableSelection();            // root defaults to document.body

<article {...sc.record(path)}>              {/* data-sc-path: the element showing a record */}
  <h1 {...sc.field('/name')}>{name}</h1>    {/* data-sc-pointer: a JSON pointer into its data */}
</article>
```

- Without a framework, set the attributes directly: `data-sc-path="/roasts/decaf"`, `data-sc-pointer="/name"`. A field outside any `data-sc-path` element belongs to the record being edited, so a page showing one record only needs `sc.field()`.
- **Click to select.** The editor inspects the page (select mode in the protocol), or edits text in place too when it can write fields (edit mode). Either way, a click on a tagged element selects that field in the form and doesn't reach the site (links don't navigate, buttons don't fire), and the field under the pointer gets a solid box with the field's name (`data-sc-label` on the element, or a name made from its pointer: `/tastingNotes/1` → "Tasting notes 2"). A page without tagged fields works as usual.
- **Following the editor.** The field the author is on gets a ring and is scrolled to. When no element shows that exact field, its nearest tagged parent gets it (`/tastingNotes/3` → `/tastingNotes`). The ring is put back after every render, so frameworks need no extra hook.
- **Styling.** The SDK draws the highlights in its own click-through layer (`<sc-preview-overlay>`, a shadow root above the page), so the site's CSS can't clip or restyle them and they never shift the layout. They default to an editing blue (`#3b63fb`) that stands apart from most brand palettes, so they don't read as part of the page. Pick a color with at least 3:1 contrast against the page if you change it. Change the colors with `--sc-preview-hover` and `--sc-preview-selected` (defaults to the hover color) and the gap around an element with `--sc-preview-offset`. Set them on `:root`: the layer sits outside `body`. The offset is read once, when `enableSelection()` runs, so set it before that. For extra effects of your own, style `[data-sc-selected]`, `[data-sc-hover]`, and `[data-sc-mode="select"]` and `[data-sc-mode="edit"]` (on `html`).
- **Edit in place.** When the editor can write fields (edit mode), it works like Click to select, and a click on an element that shows a text field as is, with nothing else inside it, makes the text editable on the page. What the author types goes to the form after a short pause, and is saved like any edit there. Enter or a click elsewhere finishes; Escape puts the text back. When the edit starts, the form scrolls to the field and marks it as selected, without taking the focus from the page. Only single-line plain text is edited this way: a field shown formatted (a price, a date) or with markup is selected instead, as in Click to select, and so is a field of another record than the open one. Set `data-sc-edit="false"` on an element to keep it out. While the author types, edits coming back from the editor wait, so a render can't move the caret; when they finish, the element gets its own text node back and the latest record renders as usual, so the site's renderer stays in charge.
- `enableSelection()` returns a function that turns it off and removes everything it added. Lower level, `preview.select({ path, pointer })` and `preview.onSelection(callback)` are still there for sites that draw their own.

## Host: framing a website

```js
import { createPreviewHost } from 'https://da.live/nx/public/sc-preview/v1/host.js';

const host = createPreviewHost({
  frame,                              // the iframe showing the website
  origin: new URL(frame.src).origin,  // nothing is sent to any other origin
  onStatus: (status) => {},           // connecting, live, lagging, not-listening
  onSelect: ({ path, pointer }) => {},
  onSelectable: (selectable) => {},   // the page turned on click to edit: inspect it
  onEdit: ({ path, pointer, value }) => {}, // text typed on the page, in edit mode
});
host.sendRecord({ path, schema, data });   // after every change; only the latest matters
host.sendSelection({ path, pointer });
host.setMode('select');                    // 'browse', 'select' or 'edit'
host.destroy();
```

`host.selectable` says the page turned on click to edit, so it can select fields and edit text in place. `onSelect` gets `focus: false` when the author starts editing that field on the page: show the field, but leave the focus on the page. Apply `onEdit` as the author's own input, for example with the editor's `setValue` action, and only for the document that is open. The SDK's pointers point into the record's `data` (`/name`); the form's pointers start at the document (`/data/name`). Add `/data` before you pass a pointer from `onSelect` or `onEdit` to `setValue` or `setSelection`, and remove it before you pass the form's selection to `sendSelection`.

| Status | Meaning |
|---|---|
| `connecting` | Waiting for the framed page to say hello (again after it said bye), then for it to show the latest record. |
| `live` | The page has shown the latest record. |
| `lagging` | The page has not shown an edit within a second of it being sent, even while newer edits keep arriving. |
| `not-listening` | No hello within 4 s, counted from when the frame loaded the page: the page shows its own content. |

## Protocol

```mermaid
sequenceDiagram
  participant W as Website (index.js)
  participant H as Host (host.js)
  W->>H: window: hello { id } (to the parent, no content)
  H->>H: sender is the frame, origin is the website's
  H->>W: window: welcome { id } + MessagePort (to the exact origin)
  W->>W: sender is the parent, origin is trusted
  H->>W: port: record { rev, path, schema, data }
  W-->>H: port: ack { rev }
  H->>W: port: selection { path, pointer }
  W-->>H: port: selectable {} (enableSelection)
  H->>W: port: mode { select, edit }
  W-->>H: port: select { path, pointer, focus? }
  W-->>H: port: edit { path, pointer, value } (edit mode)
  W-->>H: port: bye {} (the page goes away or closes the connection)
```

Every message is `{ protocol: 'sc-preview', v: 1, type, ...fields }`; anything else is ignored. `path` is site relative and extensionless. The hello is the only message sent to `'*'`, and it carries only a random id; the welcome echoes the id, so the page ignores a welcome meant for an earlier hello. The host ignores a hello without an id, and the page ignores a welcome without its id. Content travels only on the port, which the host hands to the exact origin it framed. The page says `bye` on its port when it goes away (reload, navigation) or closes the connection: the host closes the port, turns click to edit off and waits for a new hello. Only these two messages change the connection; the frame's `load` event only restarts the wait for a hello when no page is connected. On a new hello the host opens a new port and resends the latest record, selection and mode. The host takes an edit only in edit mode. The SDK and the host change together in da-nx, so they don't negotiate features; a breaking change gets a new protocol folder. No token ever crosses the boundary: the website renders what it is sent and fetches the rest as it does in production.

## Tests

```sh
npm run test:file -- "./test/nx/public/sc-preview/*.test.js"
```
