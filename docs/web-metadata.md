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
This is crawler guidance, not access control. The sitemap lists the canonical
home page. Because this remains a client-rendered SPA, venue-specific searchable
HTML and individual venue share previews would require a separate static or
server-rendering change; adding metadata does not provide that automatically.

No service worker is registered. The manifest supports home-screen installation
where the browser permits it, but does not promise offline cold starts or offline
map tiles. Existing saved catalogue/checklist storage is unchanged. Expo warns
that aggressive service-worker caching can strand users on stale releases.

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
