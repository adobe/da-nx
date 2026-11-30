# Coworker page changes

Coworker edits DA content server-side, in AO. The client cannot gate those
writes, so `nx-chat-ao` offers a post-hoc review instead: a card after each
turn listing the pages that turn changed ("2 pages changed"), and a
"Review changes" dialog (`nx-page-changes`) laid out like GitHub's "Files
changed" tab. The dialog covers the whole conversation, grouped by turn, with
an expandable rendered diff per page.

Everything is derived client-side from AO turn events. Nothing is versioned
before a write, so the "before" side of a diff is reconstructed on a best-effort
basis (see [Before content](#before-content)). The long-term fix is to version
every write in the DA MCP / da-admin, at which point the before is always exact.

Code:

- `nx2/blocks/chat-ao/utils/page-changes.js`: event parsing, page state, helpers.
- `nx2/blocks/chat-ao/changes/diff.js`: sanitizing and diffing page HTML.
- `nx2/blocks/chat-ao/changes/changes.js`: the review dialog.
- `nx2/utils/htmldiff.js`: word-level HTML diff, ported from da-live's
  `blocks/shared/version/htmldiff.js` (da-nx cannot import da-live code).

## What Coworker actually calls

Verified against a recorded prod Coworker episode: Coworker does **not** use the
`da_*` MCP tools. It writes pages in two steps with generic tools:

1. `write` `{path: '/tmp/x.html', content}` stages the full page HTML in its
   sandbox. Result: `"Wrote file: x.html"`.
2. `api_request` `{service: 'da-api', path: '/source/{org}/{site}/x.html',
   method: 'POST', files: '[{"field":"data","path":"/tmp/x.html",...}]',
   __tool_context: {op_type: 'create' | 'update'}}`. `files` is a JSON
   **string**. The result is a JSON string `{executed, status_code, error,
   body, elapsed_s}`; `status_code` is `201` for create, `200` for update.

Reads are `api_request` without a method (GET); `body` is the page HTML.
Deletes are `api_request` with `method: 'DELETE'`.

The DA MCP tools (`da_get_source`, `da_update_source`, `da_create_source`,
`da_delete_source`, `da_copy_content`, `da_move_content`) are supported as
well. They are matched on the name suffix because AO prefixes tool names
with the server (`da__da_update_source`, `experience-workspace_da_update_source`).
`da_update_source` / `da_create_source` carry the full page HTML in `content`.

Only successful calls count: the tool result must have `status: 'success'` and,
for `api_request`, a 2xx `status_code`. Failed writes are hidden.

## Live turns

`BaseChatController._collectPageChanges` runs on `TURN_COMPLETED` /
`TURN_ABORTED` for harnesses that opt in via `_tracksPageChanges()` (Coworker
only). If the turn's live tool calls include a page tool, it fetches
`GET /api/v1/events/turn/{turn_id}`, so live turns and reloaded history go
through the same parser and input. If the events are not persisted yet
(no page activity in the response), it retries once after
`_pageChangesRetryMs()`. The result is inserted as a
`{role: 'assistant', pageChanges: {turnId, changes, state}}` message at the end
of the turn. It is dropped if the user switched episodes meanwhile.

## Reload

`fetchEpisodeMessages` already fetches every turn's events; `turnsToMessages`
calls `withTurnPageChanges` per turn, so history shows the same cards.

## Page state

Each `pageChanges` entry carries the running `state` after its turn:

- `pages[org/site/path]`: the last known content of a page, with where it came
  from (`read` or `write`), when, and in which turn.
- `files[sandboxPath]`: HTML staged with `write`. Any other tool that touches
  a staged file (e.g. an `edit`) removes it, because its content is no longer
  known; a later write of that file then has `after.html: null`.

The next turn starts from the previous entry's state, so page history spans the
whole conversation without extra requests.

A change looks like:

```js
{
  id, turnId, at, tool,
  op: 'create' | 'update' | 'delete' | 'copy' | 'move',
  org, site, path, destination, // destination for copy/move only
  before: { html, source, at, turnId, versionId, approximate },
  after: { html }, // null when unknown
  modifiedLater, // see below
}
```

This keeps everything a later rollback or "open in 3-way review" action (see
da-live#1794) needs: target, operation, before with provenance, after, time.

## Before content

In priority order:

| `before.source` | Meaning | Exact? |
| --- | --- | --- |
| `empty` | Create, or write after delete. | Yes |
| `write` | Coworker's own previous write to this page in the conversation. | Yes, unless someone edited in between. |
| `read` | Coworker's last read of this page in the conversation. | Yes, unless someone edited in between. The dialog says when the read happened in an earlier turn. |
| `version` | Latest da-admin version older than the write (resolved lazily when a change is expanded). | Approximate, labelled as such. |
| `none` | Nothing found. | N/A: the dialog shows the content Coworker wrote, labelled "Previous content: N/A". |

da-admin does not version on update; only explicit `POST /versionsource` calls
and emptying writes ("Restore Point") create versions. Legacy `versionlist`
entries without a `url` are audit-only and have no content, so in practice the
version fallback often ends in N/A.

Copy and move destinations without an observation are assumed to be new
(`before` = empty).

## Changed since

When a later read of a page returns content whose text differs from Coworker's
write, that write is flagged `modifiedLater` ("Changed since"). The comparison
uses the normalized text of `main`, so markup-only differences from DA's
serialization don't trigger it. Content changes made without a later read by
Coworker are not detected.

## Rendering

`diff.js` parses the page, keeps `main`, and turns DA blocks
(`div[class]` inside a section) into a labelled grid ("hero (dark)"), with
sections separated by `<hr>`. Blocks are rendered as `div` grids, not
`<table>`: the HTML parser would hoist the diff's `<ins>`/`<del>` out of table
markup. The output goes through an allowlist sanitizer (tags, `href`/`src`/`alt`,
the diff/block classes, no `javascript:`/`data:` URLs) before it is diffed and
inserted. Non-HTML files are shown escaped, line by line.

## Limitations

- Sub-agent turns are not included; episode history is fetched `root_only`.
- Sandboxed JS tools (e.g. `AEM__delete-api`) can't be parsed.
- Writes whose content was changed in the sandbox after `write` show no after.
- Edits by other authors between Coworker's read and write appear as Coworker's.
