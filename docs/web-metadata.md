# Web application metadata

The Expo SDK 58 app uses `web.output: 'single'`. Its browser document is
`public/index.html`, customized with `npx expo customize public/index.html`.
Expo substitutes the app bundle and styles during both development and export.
Metadata belongs in this template. Expo's `src/app/+html.tsx` customization is
for static/server output.

`public/manifest.webmanifest` defines the installed web application's name,
stable identity, start URL, standalone display, theme, icons and shortcuts.
All entry points and metadata use `https://gaute.beer`. The yellow-background
Viking is the main icon; `public/brand/` includes PNG icons at 180, 192 and
512 pixels, a separately padded maskable icon, the SVG favicon and a
1200 × 630 social sharing card. Source artwork is retained in SVG form.

The HTML includes description/application metadata, Apple home-screen hints,
Open Graph and Twitter sharing tags, a canonical URL, and WebSite/WebApplication
structured data. These are in the initial HTML so link preview crawlers do not
need to execute the app. Shared invite tokens and private group data are never
included in this metadata. The canonical URL identifies the app home page.

`robots.txt` excludes API, update, invite and queue-map paths from crawling.
This is crawler guidance, not access control. Private plan pages also carry noindex
metadata. The build generates one public HTML page per catalogue venue, with
venue-specific title, description, canonical URL, share tags, BarOrPub structured
data, actual servings, normalized comparison prices, and conditions. Official menu
observations take precedence over guide prices. The generated sitemap lists the
public pages. Static venue content is inside `noscript`; the interactive launch
screen remains visible until the application mounts.

`scripts/prepare-web.ts` runs after Expo export. It also generates a content-versioned
`sw.js` which precaches only the app shell and its built static files. Navigation
tries the network first and falls back to the saved app shell when offline.
APIs, group data, APK/OTA downloads and query-bearing assets are never cached by
this worker. Explicit city downloads store PMTiles archives in IndexedDB and
glyphs/sprites in a separate `gaute-map-resources` cache. The worker serves only
those downloaded labels/icons from that cache; normal online map browsing does
not prefetch a city. Offline cold starts work after a successful online visit and
service-worker installation. Downloaded maps and the last saved catalogue remain
available. Fresh prices, joining groups and new directions require connectivity.
Updates install in the background and wait for old tabs to close;
activation removes only older Gaute shell caches. The server sends no-cache for
HTML, worker/registration scripts, manifests, robots and sitemap so deployments
can update normally.

Run `node scripts/build-web.mjs` to export the app and copy all public files into
`web-build/`. The server release builder copies the same export into `web/`.
`server/hosted/files.ts` serves manifests as `application/manifest+json`, sitemaps
as XML and robots files as plain text. Keep these files outside immutable asset
directories so changes are revalidated normally.

Validate the exported HTML, manifest, icon dimensions, linked assets and response
MIME types before deploying. Confirm installation and share previews on target
browsers after release; browser/third-party preview caches may retain old images.

References:

- [Expo progressive web apps](https://docs.expo.dev/guides/progressive-web-apps/)
- [Expo SDK 58 app configuration](https://docs.expo.dev/versions/v58.0.0/config/app/)
- [Web app manifest icons](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/icons)
- [Open Graph protocol](https://ogp.me/)
