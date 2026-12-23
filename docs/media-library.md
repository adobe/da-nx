# Media Library image insertion

## Grid and List views

The view selector changes presentation only. Both views use the same search,
filters, progressive results, ordering, reference counts, Copy/Insert actions,
and details dialog. The browser remembers the last selected view across sites
under `media-library-view`; new browsers default to Grid.
List-only styles live in `ui/views/grid/list.css`, loaded with the lazy List
renderer and adopted after the shared styles in the same results component.
Grid-only sessions do not load this stylesheet, and shared rules are not duplicated.
The search input and result/loading status remain centered as a group, with
24px of horizontal separation.

List always includes 48px thumbnails, requesting 48px or 96px raster renditions
from the site's standard preview host (or authenticated preview host). It does
not download original external images, SVGs, or video posters, or preload video
metadata. Those resources use type placeholders until opened in details.
For SVG-only libraries, List defers preview authentication until details open,
including deep links. Details verify the navigation set before rendering so
protected SVGs use the authenticated preview host. Switching to Grid also verifies
deferred SVG access before thumbnails render.
Failed thumbnails retain their Grid card or List row with a type placeholder.
Keeping those slots stable prevents a run of failures from pulling the entire
library into view and requesting every thumbnail. Switching views does not retry
these failed thumbnails.

Reports includes a Multiple file names filter for assets with two or more
distinct original filenames, using the same rule as the Duplicate icon.
Repeated page-local filenames and generated `media_<hash>` names do not qualify.
Results keep one card or row per asset, preserve document reference counts,
and support search (including filename suggestions) in both layouts.
The report is shareable with `filter=multipleFileNames`; it needs no index
rebuild. No References and Export retain their existing behavior.

List shows the name, file format (JPG, PNG, SVG, MP4, PDF, etc.),
references, and Last activity. Type labels reuse Grid's subtype helper and fall
back to the category when the format is unavailable. External formats retain
the External prefix, such as External JPG or External Video, using the same
site-boundary check as the External filter. External YouTube and Vimeo names show the provider
and video ID, and external PDFs show the filename rather than the path. These
labels require no metadata requests and leave original Copy/Insert URLs intact.
Source and Copy/Insert icons occupy fixed-width slots at the right edge
of the Name column, with long names truncated before them rather than shifting
the controls. Desktop rows leave 48px between the actions and Type, keeping
Type labels left-aligned nearer the reference counts, while
References uses a compact 80px column that still fits its heading and sort arrow,
shifted 12px toward Type when that column is visible.
There is no separate Actions column. Hover or focus the Duplicate icon to open
the File names popup and see
distinct cached source names when the same media hash has multiple original
filenames. External resources without alternate names retain the information
icon for their full external URL. The Duplicate artwork reuses the existing
Spectrum SVG paths in a Media Library-local asset with a softer, theme-adaptive
gray600 color that maintains at least 3:1 contrast, including on hover.
Grid cards show the same Duplicate action immediately left of Copy/Insert in the
bottom-right action area, only when genuine alternate names exist. Its solid,
theme-aware background keeps the muted icon readable over any thumbnail.
Both layouts reuse one button and popup implementation; opening it never opens
media details. The popover component loads on first interaction, and Grid does
not load the List renderer or its styles to show source names.
Page-local copies with the same filename do not create additional names.
Generated `media_<hash>` filenames are excluded from the File names section.
Metadata uses the same File names label and distinct names, hiding the section when fewer than two
remain. All original paths are retained for source verification and folder
filtering; searches still match every original filename, and reference counts
continue to count distinct documents. No index rebuild is needed.
Clicking pins the popup
for touch or text selection. Escape, an outside click, or scrolling dismisses it.
No additional source requests are made. Last activity shows Uploaded for ingest/upload
events, Reused for reuse events, or Activity logged for other indexed events, with the
recorded user when available and the event date on a second line. Action, user,
and date come from the same indexed event; assets with multiple index rows retain
the latest activity across references and standalone entries. When only an indexed
modified time is available, the label is Activity logged without attributing that time to
a user or action. Missing or invalid dates show No activity recorded. This is not a verified
publication history, and no indexing changes, rebuild, or metadata requests are needed.
Narrow layouts hide Last activity and compact the metadata.
List restores the adaptive Spectrum gray tokens within its own container because
the legacy public Spectrum stylesheet can override them with light-only values.
This keeps headers, dates, borders, hover backgrounds, and icons theme-aware without
changing Grid or the shared stylesheet. Text maintains at least 4.5:1 contrast in
light and dark modes, including focused and hovered rows.

Name, Type, References, and Last activity headers sort in both directions. Inactive
headers show a neutral up/down indicator; the active header shows its direction.
Name sorting
uses the displayed name with natural numeric ordering; reference counts sort
numerically. Equal values retain their existing relative order and unknown
numeric values stay last. The selected order applies to Grid and details
navigation too, and survives searches, filters, and view switches for the current
page session. Last activity sorts by the displayed activity timestamp;
reload starts with newest activity first.
Sort changes are disabled during discovery or loading to preserve progressive
results, without dimming the column headings. Background refreshes keep the selected
order for already-loaded results
instead of temporarily reverting to indexed modified-time order.
An explicit sort change returns to the first result.
Sorting and date formatting reuse Intl formatters, and List reuses each thumbnail's
optimized URLs rather than rebuilding the same rendition data during rendering.

Switching layouts tracks the first visible resource by its existing media key
and uses the virtualizer's public scrolling API after layout completes. In Grid,
that resource shares the first visible row with its neighbors. User scrolling,
search, and filter changes release the layout-switch anchor.
Scroll restoration runs only for sort or layout changes, not Source-popup updates.
After keyboard navigation moves the viewport, the next layout switch captures
the current visible resource rather than restoring an old sort anchor.

Both views fill the available shell height rather than the viewport, keeping
scrolling inside the results so ordinary focus does not move the toolbar away.
The scroller supplies an inline zero minimum height to prevent the virtualizer's
150px default from overflowing short containers.

Absolute fragment links retain their original host during indexing. Existing
indexes with a site origin accidentally prepended to an absolute HTTP(S) link are
repaired when read, without rewriting the index or requiring rediscovery.
Normalization runs at the UI data boundary for progressive chunks and background
updates too, so later results cannot restore the malformed URLs.

Authored fragment URLs that the browser cannot parse are retained unchanged and
logged as `LINKED_CONTENT_URL_INVALID`. They do not abort indexing of other links
or create duplicate entries when indexing runs again.

## Media linked by file path

Previewing an uploaded image or video redirects its file path to a
`media_<hash>` URL, so pages can link to either. The index matches a linked path
to the upload through its `originalPath` and counts the page as a reference.

These rows keep the linked path as `hash` and store the current `media_` URL as
`url`. A replaced file gets a new hash while pages still link to the same path, so
every build resolves the URL again. Videos listed twice by an earlier build are
repaired by the next build that finds changes; images linked by path need their
page previewed again or a full rebuild. Links around an image and links with a title
count too. Links to other AEM sites are ignored, but links to the site's own branches
count.

A page can be previewed before the image it links to. The index keeps such a link
without an upload, and the library hides it until a later build finds the upload.
Deleting or renaming the file removes the rows for its old path.

## Hashed-media preview routing

The app and plugin resolve hashed media through the site's standard
`main--{site}--{org}.aem.page` host rather than the Sidekick configuration's custom
preview domain. Custom preview domains can impose network restrictions unrelated
to Adobe sign-in. Protected previews continue to use `.preview.da.live` after
the preview-access check and login.

One preview host is retained for the selected site because URL and identity
helpers also run without site arguments. Switching sites clears that host and
per-image preview preferences. Indexing workers do not initialize this state
and retain their existing live/preview fallbacks.

## Protected-site thumbnails

The app and plugin check a site-owned image anonymously before rendering the
grid. If preview access is protected, they request a preview login and verify
the image again. A 401 or 403 from preview login or the image check shows an
"Unable to access previews" message instead of previews. Later failed
site-owned images are checked the same way; external images and missing images do not
trigger the access message.
The anonymous check usually needs the `da-etc.adobeaem.workers.dev` proxy, which some
company networks block. If the proxy can't be reached or doesn't answer within 5
seconds, the library goes on to the preview login and image check, and uses their answer
instead. An HTTP error such as 503 is final and shows the retry message. The library logs
in at most once per check, and gives up on the login or image after 15 seconds.
When no site-owned images are available, the library opens without this check.

Protected raster-image verification requests use a 96px rendition rather than
downloading the original image. SVG checks retain their original URL because
the image optimizer does not provide SVG renditions.

The message links to the site's `.aem.page` preview and advises checking access
with a site administrator. Opening `.aem.page` does not itself establish a
`.preview.da.live` session. Select Refresh to retry without reopening the
plugin. If the preview login or image check is also inconclusive, a separate retry
message shows the HTTP status, or says that `*.preview.da.live` may be blocked, rather
than assuming sign-in is required. Redirects that cannot be verified through the
browser or proxy are also treated as inconclusive.

For authentication diagnostics, add `debug=auth` to the Media Library URL and
filter the browser console for `[MediaLibrary:Auth]`. Logs include the site
anonymous image-check status, whether an IMS token is available, the preview-login
response, preview-image check status, and the first protected thumbnail load or
failure. They do not include tokens or cookies. A successful login response
alone does not confirm that the browser accepted its cookie.

## Named image URLs

Media Library Insert and image Copy use a verified DA source URL for same-site
named images. A named preview URL can require browser authentication that is
unavailable during server-side image ingestion, producing `about:error` even
when the author can view the image.

Before inserting or copying a named image from the site's standard delivery
host, the library checks the corresponding DA source with an authenticated
HEAD request. An existing image uses its environment-appropriate
`content.da.live` URL. This does not change the indexed URL, display name, or
asset identity.

Hashed image URLs, external URLs, and non-image links remain unchanged. A
missing DA source (404) also leaves the URL unchanged, preserving images
served only from code. Permission, network, server, and invalid-image responses
show an error rather than inserting or copying an unverified URL.
