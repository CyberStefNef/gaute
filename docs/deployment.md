# GitHub deployment

Production runs on two free plans: a Cloudflare Worker named `gaute` serves everything on `gaute.beer`, and a hosted Convex deployment holds shared data. The private repository is `CyberStefNef/gaute`. Every push to `main` validates and deploys the website/API and signed OTA updates. Google Play closed testing for `dev.stef.gaute` is the Android release authority. There is no standalone APK distribution or legacy APK endpoint.

## Native releases

Native releases require a manual `ci.yml` run on `main` with `build_native=true`; this option defaults off. The workflow compares Expo's native build fingerprint with the verified Play baseline. A matching fingerprint skips the native job even after explicit opt-in. Ordinary pushes cannot build, sign or publish a native binary. Unknown or malformed Play metadata fails closed.

A changed fingerprint is a review signal, not proof that Android native APIs changed. Review the fingerprint inputs before requesting a native release. EAS credentials or iOS configuration previously changed the hash without changing Android native code. There is no force-rebuild override.

Keep native configuration aligned with shipped builds during OTA maintenance. The current production configuration remains portrait-only; rotation support is deferred until a later explicitly requested native release.

```sh
gh workflow run ci.yml --repo CyberStefNef/gaute --ref main -f build_native=true
```

The serialized native job rechecks published and pending Play state before building. A runtime already uploaded and awaiting review is not rebuilt. It generates Android through Expo prebuild, builds only `:app:bundleRelease`, signs the AAB with the Play upload key, verifies its certificate and embedded runtime, and uploads it to `internal` and `alpha`. It never builds or activates a standalone release APK. The signed AAB, R8 mapping and candidate metadata are retained as one `gaute-play-COMMIT` artifact for 14 days; timing reports are separate.

After a successful upload, the candidate's version, installed runtime, native build fingerprint, source commit and bundle SHA-256 are added to `play-candidates.json` in the `gaute-files` bucket. Registration does not advertise it as available. Google review may still be pending. If an upload has already committed, reuse or promote that bundle; do not upload the same version code or rebuild its unchanged runtime.

Development clients use `npm run dev:build`. Production Android build and submission use the guarded workflow, rather than parallel npm Play commands. Manual iOS App Store operations remain separate.

## Play availability and OTA

`play-release.json` in the `gaute-files` bucket records the newest verified published `alpha` release. Every `main` run of `ci.yml` refreshes it before deciding update targets; there is no separate workflow or timer. A build that passes Play review is picked up by the next `main` push. The refresh never builds or uploads a binary. `scripts/sync-play-release.mjs` checks Google's release lifecycle API for `PUBLISHED`, the completed track, and the exact bundle hash against a known candidate. An upload or `IN_REVIEW` status cannot advance availability. Unknown builds and verification failures leave the last verified record intact.

The refresh uploads only verified metadata. Version and identity checks in `scripts/deploy/play-release-state.mjs` prevent metadata rollback or replacement by a conflicting build. Publisher credentials stay in Actions secrets; the Worker does not hold them.

`/android-release` returns only the current Play runtime and version code, with caching disabled. Android install/update actions open `https://play.google.com/apps/testing/dev.stef.gaute`. Old APK URLs return 404.

The installed update runtime and the native build fingerprint are explicit separate fields. The supported Play build 1051 has runtime `0ac4c5310e30e8ff161253299ab56c63f72c8b1e`; its audited current Android native inputs have build fingerprint `80c36f6e4ba8009c610a7c345960b9320d5a4615`. When the native inputs match, OTA is signed directly for that Play runtime. There are no runtime aliases, signed compatibility markers or legacy Android manifests. A real new native fingerprint prepares an update for the future native build without overwriting the current Play runtime's bundle. Android update requests for any other runtime are rejected.

Each native release resolves its input fingerprint with the installed Expo SDK, then passes it to the build resource generator with `EXPO_UPDATES_FINGERPRINT_OVERRIDE` and `EXPO_UPDATES_WORKFLOW_OVERRIDE`. Both the embedded AAB runtime and upload certificate are verified before submission. Version codes are `1000 + github.run_number`.

## Main deployment

1. Installs the npm lockfile once and runs lint, formatting, types, unused checks and unit tests on the runner that then prepares the release.
2. Resolves Android and iOS fingerprints using the pinned production configuration and reads the verified Play record. Stable relative Firebase configuration avoids runner-specific drift. Store counters, npm script definitions and generated native projects are excluded from the fingerprint; native modules, configuration, plugins, signing certificate and native assets remain inputs.
3. Exports web, Android and iOS together. Each platform gets a signed manifest using the existing update key. Android targets the current Play runtime only when its native fingerprint matches. iOS uses its own runtime. Current manifests and content-addressed assets are included in the web/API release.
4. Builds the standalone Node server, checks the compiled server against an isolated Convex service, and verifies Convex export/restore.
5. Deploys Convex functions while preserving the independently curated catalogue and venue index.
6. Runs `scripts/deploy/cloudflare.mjs release`: verifies the checksums, uploads content-addressed update assets, deploys the Worker with the web files, checks public health, then replaces the update manifests. Native publication is always skipped for a push.

New pushes cancel superseded validation and artifact generation. Releases are serialized and an older run never replaces a newer one. A failed release restores the update manifests and rolls the Worker back. Convex data, the catalogue and maps live outside code releases.

## Cloudflare hosting

`server/cloudflare/worker.ts` shares its routes with the Node server in `server/hosted/`, which now serves only local previews and integration tests. `server/cloudflare/wrangler.jsonc` is the complete Worker configuration.

| Part                                                               | Where it lives                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Website files                                                      | Static assets of the Worker version                               |
| Maps, signed updates, catalogues, Play records                     | R2 bucket `gaute-files`                                           |
| Parsed catalogue, price suggestions, contributions                 | Durable Object `CatalogueService`, one instance named `catalogue` |
| Convex sync and HTTP actions                                       | Passed on by the Worker, including WebSockets                     |
| Convex exports (every third day) and Durable Object copies (daily) | Private R2 bucket `gaute-backups`; a lifecycle rule keeps 30 days |

The free plan allows 100,000 Worker requests a day, 10 ms of CPU for each, 10 GB in R2 and 25 MiB for each static file. Static assets do not count as requests. The catalogue is parsed inside the Durable Object because a plain request has no CPU time for it. Past a daily limit requests fail until midnight UTC.

The zone `gaute.beer` is registered at Porkbun and uses Cloudflare's name servers. The `gaute.beer` and `www` records must stay proxied (orange cloud): Worker routes answer their requests, so the address they contain is only a fallback for when a route is removed. The Worker redirects `www` and plain HTTP.

The Worker secrets `GAUTE_PROXY_SECRET` and `CONVEX_DEPLOY_KEY` were set once with `wrangler secret put --name gaute` and survive releases. Never publish Gaute on a `workers.dev` name or another domain.

## Repository configuration

All Actions are pinned to full commit hashes. Production jobs run only on `main`; pull requests receive no signing or deployment credentials.

Actions minutes are limited for this private repository. Everything runs in `ci.yml` except the manual map publication and the Convex export in `backup.yml`. Draft pull requests run no jobs. On pull requests, the `check` job reports whether a store build is needed, installing the target branch only when a native build input changed. Branch protection requires the single `check` job and does not require pull requests to be up to date with `main`: every `main` push validates again before it deploys.

Required secrets:

| Secret                                                                               | Purpose                                                                   |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `UPDATE_SIGNING_KEY`                                                                 | Existing OTA private key matching `certificates/update-certificate.pem`   |
| `GOOGLE_SERVICES_JSON`                                                               | Firebase production Android configuration                                 |
| `GOOGLE_SERVICES_GAUTE_APPS_JSON`                                                    | Staged `gaute-apps` Firebase configuration; unused until native migration |
| `PLAY_UPLOAD_SIGNING_KEY`                                                            | Base64 Play upload keystore                                               |
| `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEYSTORE_PASSWORD`, `PLAY_UPLOAD_KEY_PASSWORD` | Play upload signing identity                                              |
| `PLAY_SERVICE_ACCOUNT_JSON`                                                          | Publisher credentials for the current Gaute listing                       |
| `CLOUDFLARE_API_TOKEN`                                                               | Publishes the Worker and the files in both buckets                        |
| `CONVEX_DEPLOY_KEY`                                                                  | Deploy key for the hosted production Convex deployment                    |

Repository variables include `CLOUDFLARE_ACCOUNT_ID`, `PLAY_UPLOAD_CERT_SHA256`, optional `PUBLIC_PRIVACY_EMAIL`, and the existing Apple identifiers/runtime. The retired standalone APK signing keys remain private development/recovery material, not a production publication path. `PLAY_TESTING_ENABLED` is not used: every explicitly requested native release targets the current tester programme.

Google setup is migrating to **Gaute** (`gaute-apps`); see the [migration state and cutover gates](google-play-release.md#google-project-migration). `PLAY_SERVICE_ACCOUNT_JSON` now holds the verified new-project publisher with the same app permissions. The active Firebase SDK secret and EAS push binding still use `gaute-beer` for installed Android builds. The new SDK file is staged separately in GitHub and EAS; setting that candidate variable does not select it in `app.config.ts` or start a release.

## Recovery and manual operations

Inspect Actions and the Worker logs after a failed deployment. `npx wrangler rollback --name gaute` restores the previous web/API version; this does not restore update manifests, Convex functions or data. Keep schema changes compatible with the current supported application. A committed Play upload is recovered or promoted using its existing bundle, never by re-uploading that version code.

For a faulty OTA within the current supported runtime, prepare a signed rollback-to-embedded directive using `npm run update:rollback -- --platform android --runtime <current-Play-runtime>` (or the corresponding iOS runtime). Set `GAUTE_UPDATE_KEY` to the existing private key. The command prepares files only; activation is a separate operation. Do not cancel rollback directives by publishing an unrelated update.

Local signed-update preparation requires the trusted `GAUTE_UPDATE_KEY` and an explicit current Play record through `GAUTE_PLAY_RELEASE_FILE` or the CI `GAUTE_PUBLISHED_PLAY` record. `npm run update:publish` prepares ignored output; it does not upload it. A missing record cannot silently choose another Android runtime.

Restore Convex data from an export in `gaute-backups/convex/` following [social-operations.md](social-operations.md). Exports contain no environment variables. The Durable Object can return to any time in the last 30 days with Cloudflare's point-in-time recovery; `gaute-backups/service/` holds readable copies of its tables in case the object itself is lost.

## Shared Convex backend

The backend runs on the free Convex plan as the production deployment `unique-mongoose-923` in Ireland (project `gaute`, team `stefnef`). Applications keep using `https://gaute.beer` as their Convex deployment URL and `https://gaute.beer/convex-http` for HTTP actions; the Worker passes both on and answers `/api/catalogue` and `/api/price-proposals/*` itself. Price proposals use the queue documented in [price-proposals.md](price-proposals.md).

`GAUTE_PUBLIC_SITE_URL` tells the backend its public HTTP address, because a hosted deployment cannot change `CONVEX_SITE_URL`. `GAUTE_PROXY_SECRET` must equal the Worker secret of the same name. The Worker sends it with the visitor address used for sign-in limits; authentication requests without it are refused, except for the public signing keys.

The free plan stops at 1 million function calls, 1 GB of database traffic and 0.5 GB of storage. Idle timers use about 76,000 calls and 68 MB a month, so keep recovery timers rare and schedule work with a known time directly.

The previous self-hosted container and its data on the old server are stopped, not deleted. Never start it beside the hosted deployment: its timers would send real notifications a second time. Returning to it loses everything written since the move unless a current export is imported first.

The serialized production job runs `npx convex deploy --yes` using the `CONVEX_DEPLOY_KEY` GitHub secret before activating web/OTA. Function/schema deployments preserve the venue index and curated catalogue. The catalogue publisher owns both venue-index replacement and catalogue activation; a code deployment must never re-import an earlier HTTP snapshot over a newer publication. First-time data provisioning uses the same catalogue publisher. Native build selection and Play testing submission use the guarded manual workflow described above.

## Publishing cities and venue data without an app release

Updated clients request `/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR,GBP`. The response includes a complete `cities` array alongside `venues`; city discovery, currency, names, bounds and search aliases come from that packet. Add a city by publishing data, without changing an app city list, building an APK, or publishing OTA. The current Play build receives the current application code through OTA; no legacy city allowlist is served.

Currency support is negotiated independently of city IDs and native runtimes. An omitted `supportedCurrencies` means `NOK,SEK,DKK` for older clients. The API filters city metadata and venues to those currencies and removes unsupported offers and unsized prices even within a compatible city. Explicit `cities=<id>` filters cannot bypass currency negotiation: requesting a city whose currency is unsupported returns 400. Empty/unknown currency codes and requests with no compatible city metadata return 400. Full and cheapest-price responses use the same currency boundary; ETags include the normalized currency capability and city filter. Direct venue HTML and the sitemap use the complete live catalogue and can expose EUR venues independently of older app discovery.

Deploy the compatible API/backend and updated web/OTA client before publishing EUR data. OTA delivery alone does not protect older running/offline clients: keep the API's omitted-capability behavior in place after publication. Verify both the legacy request and the explicit five-currency request against the staged/released API before activating Hamburg/Berlin. New clients preserve EUR in offline plans, shared items and saved routes; older clients may still reject EUR shared records, so mixed-version groups must update before exchanging EUR plans. Do not remove existing cities from the publication or introduce a city allowlist/runtime fallback. These changes require no native configuration or binary release.

Map preparation defaults to the explicit five-currency catalogue URL. When providing `GAUTE_MAP_CATALOGUE`, `GAUTE_MAP_CITIES` or workflow `catalogue_url` as an API URL, include `full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR,GBP`; an unqualified API URL intentionally omits EUR cities. Prefer the complete staged upcoming JSON for new-city extraction. Local files and dedicated `{cities:[...]}` metadata endpoints must likewise contain every upcoming city.

Timed offer evaluation currently receives a standalone offer, without city metadata, and uses the existing CET/CEST fallback for EUR. This matches Hamburg/Berlin including DST, but does not establish correct local time for every EUR destination. Review city-context time-zone handling before adding EUR cities outside that zone. Normalize German offer conditions to supported English; restaurant-only, membership or booking restrictions must remain explicit and excluded from public comparisons.

GBP follows the same negotiation. Clients that only advertise `NOK,SEK,DKK,EUR` never receive GBP cities or prices, so deploy the GBP-capable API and web/OTA client before publishing a UK city. Timed GBP offers evaluate in `Europe/London`.

Keep reviewed catalogue files outside Git. For individual additions and corrections, use the authenticated [contributor workflow](venue-contributions.md); the full-file publisher below is an operator migration/recovery tool. Prepare one complete catalogue JSON containing all existing cities and venues plus the new city. Every city requires `id` (lowercase letters/digits separated by hyphens), `name`, `localName`, `country`, `countryCode`, supported `currency` (`NOK`, `SEK`, `DKK`, `EUR` or `GBP`), IANA `timeZone`, `center` (`latitude`, `longitude`) and geographic `bounds` (`[west,south,east,north]`). `aliases` is optional. Every venue must reference a city declared in that packet. Include the normal `fetchedAt`, `source`, `venues` and optional `beerTypes` fields. Validation and publication keep only the catalogue allowlist in `src/lib/catalogue-fields.ts`: venue identity, Google Maps listing links, offers, unsized prices, access and availability. This is a full replacement: omitted venues are removed on refresh.

Start each publication from a fresh complete production snapshot, saved with the `--download` command below. The legacy `/api/catalogue?full=1&cities=all` response deliberately excludes EUR cities and venues; `full=1` and `cities=all` do not override currency negotiation. Never use that legacy response as a publication source. Preserve other publishers' latest changes: activate soon after downloading, and download again if a contribution was published in between.

Activation compares the candidate with the existing active catalogue and rejects any omitted published city before importing the venue index or switching the pointer. Individual venues may still be revised or removed within retained cities. An absent catalogue pointer permits initial provisioning; an unreadable or malformed active catalogue fails closed. Valid legacy metadata-less catalogues retain their six bootstrap cities. Staging without `--activate` remains possible regardless of active state. Intentional city retirement requires listing the exact omitted IDs with `--retire-cities hamburg,berlin`; this does not bypass active-file validation or map checks. No data is merged automatically. Restoring an older snapshot that omits a subsequently published city also requires explicit retirement, so prefer a fresh complete snapshot for ordinary corrections.

Publish from a checkout with a wrangler sign-in. Save the active catalogue, prepare the new one, then check it without changing anything:

```sh
node --import tsx scripts/publish-live-catalogue.ts --download /path/to/active.json
node --import tsx scripts/publish-live-catalogue.ts --input /path/to/reviewed-catalogue.json
```

The check validates metadata, venue references, price/evidence fields and retained cities. It prints the hash and per-city counts.

Before activating a new city, build its map archive and a new overview from the **staged upcoming catalogue**, then publish those immutable assets and their manifest through the independent map workflow. Building from the current live catalogue would omit the upcoming city. Set the workflow's `catalogue_url` to a staged catalogue/`{cities:[...]}` metadata URL, or prepare locally:

```sh
GAUTE_MAP_CATALOGUE=/path/to/reviewed-catalogue.json \
GAUTE_MAP_SOURCE=https://build.protomaps.com/YYYYMMDD.pmtiles \
GAUTE_MAP_VERSION=unique-new-version \
  npm run maps:prepare
```

Publish them with `node scripts/deploy/cloudflare.mjs maps data/maps`, as the map workflow does; it uploads the immutable files before the manifest. Preparation records `cityBounds` from each actual PMTiles archive header. A new city or an enlargement of an existing city's bounds requires archives covering the upcoming rectangle, even when the city identifier stays the same. Venue/price corrections for existing cities reuse the current maps and need only the catalogue command below.

Publish the reviewed file with the production `CONVEX_DEPLOY_KEY` in the environment:

```sh
node --import tsx scripts/publish-live-catalogue.ts --input /path/to/reviewed-catalogue.json --activate
```

Activation requires a published map covering every city's upcoming bounds before it changes anything. Missing archives or insufficient `cityBounds` identify the affected cities and leave the current venue index and catalogue active. For legacy manifests without bounds metadata, only the original six cities' unchanged bootstrap rectangles are accepted; future cities and enlarged rectangles require explicit published bounds. PMTiles coordinate rounding permits at most 0.000001 degrees of tolerance. The publisher stores the new catalogue, replaces the venue index, then switches `catalogue/current.json` in the bucket. A failure restores the previous index and leaves the pointer unchanged. The Worker notices the new file within 30 seconds. Verify the new city in `/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR,GBP`, its filtered `cities=<id>` response with the same currency capability and an already-running app's refreshed search. Earlier catalogues stay in the bucket by hash; activate a saved one again to go back.

Venue discovery must not wait for a new app build or an individual map archive download after publication. Catalogue requests include every published city compatible with the requested currencies by default; explicit city filters select a venue subset while retaining all compatible city metadata. Clients discover cities from the server response.

Venue direct-link HTML and `/sitemap.xml` are rendered from the same live catalogue, including city metadata, prices, names, additions and removals. These responses disable caching. A removed venue returns a non-indexable 404 instead of an obsolete built HTML page, including the older `.html` URL form. The Expo bundle/bootstrap template stays tied to the code release; data publication does not rebuild it. The service worker uses network-first navigation and keeps catalogue APIs/map manifests outside its shell cache, so server-only data does not require a service-worker/app update.

The backend currently uses the Functional Source License with an Apache 2.0 future grant. The JavaScript SDK uses Apache 2.0. See upstream licenses when redistributing infrastructure.

## Verification

Run `npm run check` for lint, formatting, types, unused code and unit tests.
Run `npm run test:integration` with Docker running to build the release and test it
against a disposable local backend. Neither command needs production credentials.

CI runs the same commands, exports Android and iOS JavaScript, and checks native
compatibility. On main it signs the OTA bundles and uploads the checksummed release
for deployment. Native binaries still require an explicit manual release request.
Integration tests also export and restore the database, then verify authenticated
data, deduplication and scheduled work recovery. Temporary restore credentials and
archives are private files and are deleted after the test.

Browser regression commands and device checks are described in
[development.md](development.md). Passing automated checks does not establish
physical-device performance or replace review of a native release.

## Downloadable map data

Map data is independent of application releases and remains outside Git, APKs, OTA assets, and web shell caches. The Worker serves them from `maps/` in the `gaute-files` bucket.

The manual **Publish downloadable maps** workflow uses the official Protomaps extraction binary, verifies its GitHub release digest, extracts configured city bounds, and publishes immutable versioned files before atomically replacing `manifest.json`. Its optional `catalogue_url` selects staged upcoming catalogue/city metadata for a new city; otherwise it reads the currently published catalogue. Run it on `main`; normal main pushes do not regenerate maps. Regional extraction avoids downloading or processing a full planet on a developer PC.

For local preparation, set `GAUTE_MAP_SOURCE` to a dated Protomaps v4 build URL, `GAUTE_MAP_VERSION` to a new immutable identifier, `GAUTE_MAP_CATALOGUE` to the staged upcoming catalogue path/URL for a new city, and optionally `PMTILES_BIN` to the official CLI path, then run `npm run maps:prepare`. `GAUTE_MAP_CITIES` also accepts a JSON city-array/metadata path or URL. Output defaults to ignored `data/maps`. Fonts, sprites, and their license notices are published and downloaded separately from application bundles. Do not replace the bytes behind an already-published versioned URL. Older installed maps remain usable while a replacement downloads.
