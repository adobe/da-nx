# `editor.path` rules

`editor.path` rows in the org or site config choose the editor, and optionally the icon and type label, for content paths. The matcher lives in `nx2/utils/editor-path.js`.

## Value syntax

```
<path pattern>=<editor URL>|<icon URL>|<label>
```

- Split at the first `=`; the editor URL may contain `=`, `#` and `@`.
- Everything after `=` is split at `|`: editor URL, icon URL (e.g. `/icons/types.svg#product`) and a free-form label. A label may contain `|`.
- Every field is trimmed. The icon and label are optional and independent (`=/form#||Product` sets only a label). An empty field is `undefined`; callers fall back to their default presentation for the resolved editor or file extension.
- A rule with an empty editor still wins its paths; `getConfiguredEditor` then returns the caller's default editor. Fields are not merged with less specific rules.
- Values without `=` are ignored.

## Patterns

Patterns are full `/org/site/...` paths.

| Pattern | Matches |
|---|---|
| no `*` | Legacy prefix match: `path.startsWith(pattern)`, not segment-aware (`/o/s/forms` also matches `/o/s/formsx/doc`). |
| `*` | Zero or more characters within one segment (`contact*` matches `contact` and `contact-us.html`). |
| `/*` as a whole segment | Exactly one non-empty segment. A trailing `/forms/*` matches `/forms/doc`, not `/forms` or `/forms/a/doc`. |
| `/**` as a whole segment | Zero or more segments. A trailing `/forms/**` matches `/forms` itself and all descendants; `/org/**/forms/*` matches `/org/forms/doc` and `/org/a/b/forms/doc`. |

- Patterns with a wildcard match the whole path; add `/**` to include descendants.
- `**` inside a segment (`a**b`) behaves like `*`. Repeated `*` and repeated `/**` collapse.
- All other characters, including regex syntax, match literally.

## Precedence

Most specific rule wins:

1. Longer literal part. The literal part is the pattern without `*` characters and without each `/**` segment including its `/`. So `/o/s/forms/*` (`/o/s/forms/`) beats `/o/s/forms` and `/o/s/forms/**` (both `/o/s/forms`).
2. Fewer `**` segments.
3. Fewer `*` wildcards. A literal pattern has none, so it beats a wildcard pattern with the same literal length.
4. Earlier in the list. Site rows come before org rows, so the site wins ties.

With only literal patterns this is the legacy "longest prefix wins, first on a tie" order.

## API

- `parseEditorPathRule(value)` → `{ pattern, editor, icon, label }` or `undefined`.
- `compileEditorPathRules(editorConfs)` parses, compiles and sorts the rules once and returns `resolve(path)` → the frozen winning rule `{ pattern, editor, icon, label }` or `undefined`. Use it when resolving many paths, e.g. a listing.
- `getConfiguredEditor(path, editorConfs, defaultEditor)` → the winning rule's editor URL, or `defaultEditor`.
