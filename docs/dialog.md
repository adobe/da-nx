# nx-dialog

A modal dialog. Blocks interaction with the rest of the page until dismissed. Closes on backdrop click or Escape unless marked `persistent` or `busy`.

## Usage

Render `<nx-dialog>` conditionally — it opens itself when connected to the DOM. Remove it (or re-render with `nothing`) when the `close` event fires.

The `title` labels the dialog without creating an inherited tooltip inside it. Controls can provide their own tooltips.

```js
import "/path/to/shared/dialog/dialog.js";
```

```js
// In a Lit component
render() {
  return html`
    ${this._showDialog ? html`
      <nx-dialog title="Delete item" @close=${this._onClose}>
        <p>This action cannot be undone.</p>
        <button slot="actions" class="btn btn-secondary"
          @click=${(e) => e.target.closest('nx-dialog').close()}>Cancel</button>
        <button slot="actions" class="btn btn-danger" @click=${this._onConfirm}>Delete</button>
      </nx-dialog>
    ` : nothing}
  `;
}

// Handles all dismiss paths: Escape, backdrop click, and Cancel button.
_onClose() {
  this._showDialog = false;
}
```

### Without a title

Omit the `title` attribute for dialogs that need no heading (e.g. a full-form dialog with its own heading in the body).

```html
<nx-dialog>
  <p>Are you sure?</p>
</nx-dialog>
```

### Autofocus

Add `autofocus` to the element that should receive focus when the dialog opens.

```html
<nx-dialog title="Rename">
  <input autofocus type="text" value="my-file" />
</nx-dialog>
```

### Close button

Set `closable` to render an icon close button (`nx-action-btn-icon`) in the top-right corner of the panel, next to the title. It calls `close()`, so it fires the same `close` event as Escape and backdrop clicks, and it is inert while `busy`. Without a title, the button overlaps the top-right of the body: leave room for it in your content.

```html
<nx-dialog title="Page evaluation" closable>
  <p>…</p>
</nx-dialog>
```

### Busy state

Set `busy` to `true` while an async operation is in progress. The dialog body becomes inert and backdrop/Escape dismissal is blocked until `busy` is cleared.

```js
dialog.busy = true;
const result = await doWork();
dialog.busy = false;
```

## API

### Properties / attributes

| Property / attribute | Type      | Default | Description                                                          |
| -------------------- | --------- | ------- | -------------------------------------------------------------------- |
| `title`              | `String`  | —       | Heading text rendered above the body. Omit for a headingless dialog. |
| `persistent`         | `Boolean` | `false` | Prevents closing on backdrop click or Escape.                        |
| `busy`               | `Boolean` | `false` | Inerts the dialog body. Implicitly enables `persistent` behavior.    |
| `closable`           | `Boolean` | `false` | Renders a close button in the top-right corner of the panel.         |

### Methods

| Method  | Description                                  |
| ------- | -------------------------------------------- |
| `close` | Closes the dialog and fires a `close` event. |

### Events

| Event   | Description                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------- |
| `close` | Fired when the user dismisses the dialog (backdrop click, Escape, or explicit `close()` call). |

## Slots

| Slot        | Description                                          |
| ----------- | ---------------------------------------------------- |
| _(default)_ | Dialog body content                                  |
| `actions`   | Action buttons rendered in the footer, right-aligned |

## CSS custom properties

The panel sizing and padding can be overridden from the consuming page. Each property has a sensible default — set it on the `nx-dialog` element (or any ancestor) only when you need to deviate. All values are still clamped to the viewport so a too-large value won't overflow.

| Property                 | Default                 | Description                                      |
| ------------------------ | ----------------------- | ------------------------------------------------ |
| `--nx-dialog-min-width`  | `400px`                 | Panel minimum width.                             |
| `--nx-dialog-max-width`  | `480px`                 | Panel maximum width.                             |
| `--nx-dialog-max-height` | `90vh` (`90dvh` modern) | Panel maximum height.                            |
| `--nx-dialog-padding`    | `var(--s2-spacing-500)` | Inner padding around heading, body, and actions. |

### Wide dialog

To widen a default dialog without the large layout, raise the max width only.

```css
nx-dialog.wide {
  --nx-dialog-max-width: 600px;
}
```

## CSS parts

| Part    | Description                                |
| ------- | ------------------------------------------ |
| `panel` | Dialog panel containing all rendered slots. |
| `close` | Close button, rendered when `closable`.     |

### Full-bleed body

Combine a zero `--nx-dialog-padding` with your own padding on the slotted content to push body content to the panel edge (useful for split layouts).

```css
nx-dialog.split-pane {
  --nx-dialog-padding: 0;
}
```
