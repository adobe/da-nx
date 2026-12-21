# Structured content preview SDK

Shows a structured content record on the customer's own website while it is being edited, unsaved changes included. The editor (or a preview extension inside it) frames the website and streams it the record; the website overlays that record on the content it fetched itself.

- `nx/public/sc-preview/v1/index.js`: the website side, `connect()`.
- `nx/public/sc-preview/v1/host.js`: the editor side, `createPreviewHost()`.
- `nx/public/sc-preview/v1/protocol.js`: the message shapes both sides share.

The `v1` in the path is the protocol version. A breaking change gets a new folder, so a website never breaks because the editor moved on.

## Website: the minimal change

```js
const SDK = 'https://da.live/nx/public/sc-preview/v1/index.js';

// Only when framed: outside the editor nothing loads and the site behaves as in production.
if (window.parent !== window) {
  const { connect } = await import(SDK);
  const preview = await connect();
  preview?.onRecord(currentPath, (data) => render(data));
}
```

- No query parameter. The website asks its parent with a `hello`; only an editor on a trusted origin answers. Without an answer, `connect()` resolves `null` after 3 s and nothing changes.
- `onRecord(path, callback)` gets the record's `data` (the document without its metadata). The editor learns the edit is shown once the callback, or the promise it returns, resolves. Throw or reject when the record could not be shown; a record no callback takes is not reported as shown either.
- Lists the website fetched itself (an index, a search, a feed) take the edit with `preview.overlay(items)`: the item whose `path` matches is merged with the edited data. Pass `{ pathOf, merge }` for other item shapes.
- `preview.select({ path, pointer })` tells the editor the author clicked the element showing that field; `preview.onSelection(callback)` reports the field the author is on. Pointers point into `data` (`/tastingNotes/0`).
- The website needs `frame-ancestors` to allow the editor, and `script-src` to allow this file, if it sends those CSP directives.

`connect({ hosts })` takes the origins allowed to preview the site: exact strings or RegExps. The default is `https://da.live`. An extension that frames the website from its own origin needs that origin in the list.

## Host: framing a website

```js
import { createPreviewHost } from 'https://da.live/nx/public/sc-preview/v1/host.js';

const host = createPreviewHost({
  frame,                              // the iframe showing the website
  origin: new URL(frame.src).origin,  // nothing is sent to any other origin
  onStatus: (status) => {},           // connecting, live, lagging, not-listening
  onSelect: ({ path, pointer }) => {},
});
host.sendRecord({ path, schema, data });   // after every change; only the latest matters
host.sendSelection({ path, pointer });
host.destroy();
```

| Status | Meaning |
|---|---|
| `connecting` | Waiting for the framed page to say hello, then for it to show the latest record. |
| `live` | The page has shown the latest record. |
| `lagging` | The page has not shown an edit within a second of it being sent, even while newer edits keep arriving. |
| `not-listening` | No hello within 4 s: the page shows its own, last previewed content. |

## Protocol

```mermaid
sequenceDiagram
  participant W as Website (index.js)
  participant H as Host (host.js)
  W->>H: window: hello (to the parent, carries no data)
  H->>H: sender is the frame, origin is the website's
  H->>W: window: welcome + MessagePort (to the exact origin)
  W->>W: sender is the parent, origin is trusted
  H->>W: port: record { rev, path, schema, data }
  W-->>H: port: ack { rev }
  H->>W: port: selection { path, pointer }
  W-->>H: port: select { path, pointer }
```

Every message is `{ protocol: 'sc-preview', v: 1, type, ...fields }`; anything else is ignored. `path` is site relative and extensionless. The hello is the only message sent to `'*'`, and it carries nothing. Content travels only on the port, which the host hands to the exact origin it framed. A new hello means the page reloaded: the host opens a new port and resends the latest record and selection. No token ever crosses the boundary: the website renders what it is sent and fetches the rest as it does in production.

## Tests

```sh
npm run test:file -- "./test/nx/public/sc-preview/*.test.js"
```
