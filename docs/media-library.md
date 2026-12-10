# Media Library image insertion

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
site-owned images are also checked; external images and missing images do not
trigger the access message.
When no site-owned images are available, the library opens without this check.

The message links to the site's `.aem.page` preview and advises checking access
with a site administrator. Opening `.aem.page` does not itself establish a
`.preview.da.live` session. Select Refresh to retry without reopening the
plugin. A network or other inconclusive verification failure shows a separate retry
message rather than assuming sign-in is required. Redirects that cannot be
verified through the browser or proxy are also treated as inconclusive.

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
