# Translating structured content

On Helix 6 sites, structured content is a `.json` document, `{ metadata, data }`, with an object in `data`. Legacy sites store it as `.html`, and the translation app translates it like a page.

For a `.json` document, the app reads the document's schema from `/.da/forms/schemas/<schemaName>.json` and sends only the strings of plain text fields: `type: string` without `enum`, `const`, `pattern` or `format`. It follows local `$ref`s (`#/$defs/...`), `properties` and `items`. Keywords next to a `$ref` apply on top of the referenced schema, and their `properties` add to its `properties`. Strings under other schema keywords (`oneOf`, `anyOf`, `allOf`, `additionalProperties`) and under shared schemas referenced by URL are not translated. Metadata, keys, numbers and booleans are never sent. To keep a free-text field untranslated, give it a `pattern`, `enum` or `format`.

A field with `x-semantic-type: rich-text` is sent as markup, and its links, images and icons are not rewritten. Line breaks in other text are sent as `<br>`.

The HTML sent for translation holds:

- the whole document as base64 of its JSON, in a `translate="no"` element with `data-type="sc-doc"`, so a service can split it anywhere or add whitespace
- one element per text value, with `data-type="sc-value"` and the value's JSON pointer in `key`

`html2json` rebuilds the document from the first element and sets each translated value, with the whitespace around the source value. A value missing from the translation keeps its source text.

If the schema can't be read, the document is not sent for translation.
