# Web application metadata

The Expo SDK 57 app uses `web.output: 'single'`. Its browser document is
`public/index.html`, customized with `npx expo customize public/index.html`.
Expo substitutes the app bundle and styles during both development and export.
Metadata belongs in this template, not in the unused Next layout or a
`src/app/+html.tsx` file (which is for static/server output).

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
data, actual servings, normalized comparison prices, conditions, dates and source
links. Official menu observations take precedence over guide prices. The directory
links every venue and the generated sitemap lists all public pages. Initial public
content is replaced by the normal interactive app once JavaScript starts.

`scripts/prepare-web.ts` runs after Expo export. It also generates a content-versioned
`sw.js` which precaches only the app shell and its built static files. Navigation
tries the network first and falls back to the saved app shell when offline.
APIs, group data, APK/OTA downloads, query-bearing assets and external tiles are
never cached by this worker. Offline cold starts work after a successful online
visit and service-worker installation. Map tiles, live prices, joining groups and
routing services still require connectivity. Existing local saved data remains
available. Updates install in the background and wait for old tabs to close;
activation removes only older Gaute shell caches. The server sends no-cache for
HTML, worker/registration scripts, manifests, robots and sitemap so deployments
can update normally.

Run `node scripts/build-web.mjs` to export the app and copy all public files into
`hosting/public/`. The Strato release builder copies the same export into `web/`.
`server/hosted/files.ts` serves manifests as `application/manifest+json`, sitemaps
as XML and robots files as plain text. Keep these files outside immutable asset
directories so changes are revalidated normally.

Validate the exported HTML, manifest, icon dimensions, linked assets and response
MIME types before deploying. Confirm installation and share previews on target
browsers after release; browser/third-party preview caches may retain old images.

References:

- [Expo progressive web apps](https://docs.expo.dev/guides/progressive-web-apps/)
- [Expo SDK 57 app configuration](https://docs.expo.dev/versions/v57.0.0/config/app/)
- [Web app manifest icons](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/icons)
- [Open Graph protocol](https://ogp.me/)
