# GitHub deployment

The private repository is `CyberStefNef/gaute`. Every push to `main` validates and deploys the website/API and signed OTA updates. Google Play closed testing for `dev.stef.gaute` is the Android release authority. There is no standalone APK distribution or legacy APK endpoint.

## Native releases

Native releases require a manual `ci.yml` run on `main` with `build_native=true`; this option defaults off. The workflow compares Expo's native build fingerprint with the verified Play baseline. A matching fingerprint skips the native job even after explicit opt-in. Ordinary pushes cannot build, sign or publish a native binary. Unknown or malformed Play metadata fails closed.

A changed fingerprint is a review signal, not proof that Android native APIs changed. Review the fingerprint inputs before requesting a native release. EAS credentials or iOS configuration previously changed the hash without changing Android native code. There is no force-rebuild override.

Keep native configuration aligned with shipped builds during OTA maintenance. The current production configuration remains portrait-only; rotation support is deferred until a later explicitly requested native release.

```sh
gh workflow run ci.yml --repo CyberStefNef/gaute --ref main -f build_native=true
```

The serialized native job rechecks published and pending Play state before building. A runtime already uploaded and awaiting review is not rebuilt. It generates Android through Expo prebuild, builds only `:app:bundleRelease`, signs the AAB with the Play upload key, verifies its certificate and embedded runtime, and uploads it to `internal` and `alpha`. It never builds or activates a standalone release APK. The signed AAB, R8 mapping and candidate metadata are retained as one `gaute-play-COMMIT` artifact for 14 days; timing reports are separate.

After a successful upload, the candidate's version, installed runtime, native build fingerprint, source commit and bundle SHA-256 are registered under `/var/lib/gaute/play-candidates/`. Registration does not advertise it as available. Google review may still be pending. If an upload has already committed, reuse or promote that bundle; do not upload the same version code or rebuild its unchanged runtime.

Development clients use `npm run dev:build`. Production Android build and submission use the guarded workflow, rather than parallel npm Play commands. Manual iOS App Store operations remain separate.

## Play availability and OTA

`/var/lib/gaute/play-release.json` records the newest verified published `alpha` release. `.github/workflows/play-release-sync.yml` refreshes it manually, every 30 minutes, and after a successful main deployment. This workflow never builds or uploads a binary. `scripts/sync-play-release.mjs` checks Google's release lifecycle API for `PUBLISHED`, the completed track, and the exact bundle hash against a known candidate. An upload or `IN_REVIEW` status cannot advance availability. Unknown builds and verification failures leave the last verified record intact.

The refresh stages only verified metadata, then activates it atomically under `/var/lib/gaute/deploy.lock`. Version and identity checks prevent metadata rollback or replacement by a conflicting build. Publisher credentials stay in Actions secrets; the app server does not hold them.

`/android-release` returns only the current Play runtime and version code, with caching disabled. Android install/update actions open `https://play.google.com/apps/testing/dev.stef.gaute`. Old APK URLs return 404.

The installed update runtime and the native build fingerprint are explicit separate fields. The supported Play build 1051 has runtime `0ac4c5310e30e8ff161253299ab56c63f72c8b1e`; its audited current Android native inputs have build fingerprint `80c36f6e4ba8009c610a7c345960b9320d5a4615`. When the native inputs match, OTA is signed directly for that Play runtime. There are no runtime aliases, signed compatibility markers or legacy Android manifests. A real new native fingerprint prepares an update for the future native build without overwriting the current Play runtime's bundle. Android update requests for any other runtime are rejected.

Each native release resolves its input fingerprint with the installed Expo SDK, then passes it to the build resource generator with `EXPO_UPDATES_FINGERPRINT_OVERRIDE` and `EXPO_UPDATES_WORKFLOW_OVERRIDE`. Both the embedded AAB runtime and upload certificate are verified before submission. Version codes are `1000 + github.run_number`.

## Main deployment

1. Installs the npm lockfile; runs lint, formatting, types, unused checks and unit tests on one runner while the other prepares the release.
2. Resolves Android and iOS fingerprints using the pinned production configuration and reads the verified Play record. Stable relative Firebase configuration avoids runner-specific drift. Store counters, npm script definitions and generated native projects are excluded from the fingerprint; native modules, configuration, plugins, signing certificate and native assets remain inputs.
3. Exports web, Android and iOS together. Each platform gets a signed manifest using the existing update key. Android targets the current Play runtime only when its native fingerprint matches. iOS uses its own runtime. Current manifests and content-addressed assets are included in the web/API release.
4. Builds the standalone Node server, checks the compiled server against an isolated Convex service, and verifies Convex export/restore.
5. Deploys Convex functions while preserving the independently curated catalogue and venue index. Transfers the checksummed immutable release, preserves rollback state, switches `/opt/gaute/current`, restarts the service and checks health.
6. Copies assets before installing manifests. Checks `/android-release` and public health. Native publication is always skipped for a push.

New pushes cancel superseded validation and artifact generation. Deployment activation is serialized under the shared lock with run/version guards; failure restores the prior application, environment and OTA manifests. Convex data and curated catalogues live outside code releases. Daily database exports protect data independently of application rollback.

The supported Android server configuration is `GAUTE_PLAY_RELEASE_FILE=/var/lib/gaute/play-release.json`. `GAUTE_WEB_DIR=/opt/gaute/current/web` selects the web release. There are no APK files or native-current/native-previous pointers. Release cleanup retains the current/previous web releases and a small recent history; it does not traverse catalogues, map data, Convex exports or shared OTA assets.

## Repository configuration

All Actions are pinned to full commit hashes. Production jobs run only on `main`; pull requests receive no signing or deployment credentials.

Required secrets:

| Secret                                                                               | Purpose                                                                   |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `UPDATE_SIGNING_KEY`                                                                 | Existing OTA private key matching `certificates/update-certificate.pem`   |
| `GOOGLE_SERVICES_JSON`                                                               | Firebase production Android configuration                                 |
| `GOOGLE_SERVICES_GAUTE_APPS_JSON`                                                    | Staged `gaute-apps` Firebase configuration; unused until native migration |
| `PLAY_UPLOAD_SIGNING_KEY`                                                            | Base64 Play upload keystore                                               |
| `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEYSTORE_PASSWORD`, `PLAY_UPLOAD_KEY_PASSWORD` | Play upload signing identity                                              |
| `PLAY_SERVICE_ACCOUNT_JSON`                                                          | Publisher credentials for the current Gaute listing                       |
| `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_HOST_FINGERPRINT`            | Pinned production SSH/SCP connection                                      |
| `CONVEX_SELF_HOSTED_ADMIN_KEY`                                                       | Shared backend deployment                                                 |

Repository variables include `PLAY_UPLOAD_CERT_SHA256`, optional `PUBLIC_PRIVACY_EMAIL`, and the existing Apple identifiers/runtime. The retired standalone APK signing keys remain private development/recovery material, not a production publication path. `PLAY_TESTING_ENABLED` is not used: every explicitly requested native release targets the current tester programme.

Google setup is migrating to **Gaute** (`gaute-apps`); see the [migration state and cutover gates](google-play-release.md#google-project-migration). `PLAY_SERVICE_ACCOUNT_JSON` now holds the verified new-project publisher with the same app permissions. The active Firebase SDK secret and EAS push binding still use `gaute-beer` for installed Android builds. The new SDK file is staged separately in GitHub and EAS; setting that candidate variable does not select it in `app.config.ts` or start a release.

The server provides Node 24 at `/usr/local/bin/node`, `gaute.service`, Caddy, `/etc/gaute/gaute.env`, and state under `/var/lib/gaute`. The deployer can stage immutable code releases, stage/register Play metadata, switch the web pointer and restart the service. Play metadata updates use the same deployment lock.

## Recovery and manual operations

Inspect Actions and service logs after a failed deployment. Restore a web release with its recorded environment/update backups and restart the service; this does not restore Convex functions or data. Keep schema changes compatible with the current supported application. A committed Play upload is recovered or promoted using its existing bundle, never by re-uploading that version code.

For a faulty OTA within the current supported runtime, prepare a signed rollback-to-embedded directive using `npm run update:rollback -- --platform android --runtime <current-Play-runtime>` (or the corresponding iOS runtime). Set `GAUTE_UPDATE_KEY` to the existing private key. The command prepares files only; activation is a separate operation. Do not cancel rollback directives by publishing an unrelated update.

Local signed-update preparation requires the trusted `GAUTE_UPDATE_KEY` and an explicit current Play record through `GAUTE_PLAY_RELEASE_FILE` or the CI `GAUTE_PUBLISHED_PLAY` record. `npm run update:publish` prepares ignored output; it does not upload it. A missing record cannot silently choose another Android runtime.

## Shared Convex backend

The pinned backend container uses `/var/lib/gaute/convex` and the Docker network shared with Caddy. Caddy sends `/api/*` to Convex, except `/api/catalogue` and `/api/price-proposals/*`, which remain on Hono. Price proposals use the persistent SQLite queue documented in [price-proposals.md](price-proposals.md); install the updated managed Caddy snippet alongside this feature. HTTP actions use `/convex-http/*`. The application uses `https://gaute.beer` as its Convex deployment URL.

The serialized production job runs `npx convex deploy --yes` using the `CONVEX_SELF_HOSTED_ADMIN_KEY` GitHub secret before activating web/OTA. Function/schema deployments preserve the venue index and curated catalogue. The catalogue publisher owns both venue-index replacement and catalogue activation under the deployment lock; a code deployment must never re-import an earlier HTTP snapshot over a newer publication. First-time data provisioning uses the same catalogue publisher. Native build selection and Play testing submission use the guarded manual workflow described above.

## Publishing cities and venue data without an app release

Updated clients request `/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR`. The response includes a complete `cities` array alongside `venues`; city discovery, currency, names, bounds and search aliases come from that packet. Add a city by publishing data, without changing an app city list, building an APK, or publishing OTA. The current Play build receives the current application code through OTA; no legacy city allowlist is served.

Currency support is negotiated independently of city IDs and native runtimes. An omitted `supportedCurrencies` means `NOK,SEK,DKK` for older clients. The API filters city metadata and venues to those currencies and removes unsupported offers and unsized prices even within a compatible city. Explicit `cities=<id>` filters cannot bypass currency negotiation: requesting a city whose currency is unsupported returns 400. Empty/unknown currency codes and requests with no compatible city metadata return 400. Full and cheapest-price responses use the same currency boundary; ETags include the normalized currency capability and city filter. Direct venue HTML and the sitemap use the complete live catalogue and can expose EUR venues independently of older app discovery.

Deploy the compatible API/backend and updated web/OTA client before publishing EUR data. OTA delivery alone does not protect older running/offline clients: keep the API's omitted-capability behavior in place after publication. Verify both the legacy request and the explicit four-currency request against the staged/released API before activating Hamburg/Berlin. New clients preserve EUR in offline plans, shared items and saved routes; older clients may still reject EUR shared records, so mixed-version groups must update before exchanging EUR plans. Do not remove existing cities from the publication or introduce a city allowlist/runtime fallback. These changes require no native configuration or binary release.

Map preparation defaults to the explicit four-currency catalogue URL. When providing `GAUTE_MAP_CATALOGUE`, `GAUTE_MAP_CITIES` or workflow `catalogue_url` as an API URL, include `full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR`; an unqualified API URL intentionally omits EUR cities. Prefer the complete staged upcoming JSON for new-city extraction. Local files and dedicated `{cities:[...]}` metadata endpoints must likewise contain every upcoming city.

Timed offer evaluation currently receives a standalone offer, without city metadata, and uses the existing CET/CEST fallback for EUR. This matches Hamburg/Berlin including DST, but does not establish correct local time for every EUR destination. Review city-context time-zone handling before adding EUR cities outside that zone. Normalize German offer conditions to supported English; restaurant-only, membership or booking restrictions must remain explicit and excluded from public comparisons.

Keep reviewed catalogue files outside Git. For individual additions and corrections, use the authenticated [contributor workflow](venue-contributions.md); the full-file publisher below is an operator migration/recovery tool. Prepare one complete catalogue JSON containing all existing cities and venues plus the new city. Every city requires `id` (lowercase letters/digits separated by hyphens), `name`, `localName`, `country`, `countryCode`, supported `currency` (`NOK`, `SEK`, `DKK` or `EUR`), IANA `timeZone`, `center` (`latitude`, `longitude`) and geographic `bounds` (`[west,south,east,north]`). `aliases` is optional. Every venue must reference a city declared in that packet. Include the normal `fetchedAt`, `source`, `venues` and optional `beerTypes` fields. Validation and publication keep only the catalogue allowlist in `src/lib/catalogue-fields.ts`: venue identity, Google Maps listing links, offers, unsized prices, access and availability. This is a full replacement: omitted venues are removed on refresh.

Start each publication from a fresh complete production snapshot: read `/var/lib/gaute/data-current/catalogue.json` or request `/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR`. The legacy `/api/catalogue?full=1&cities=all` response deliberately excludes EUR cities and venues; `full=1` and `cities=all` do not override currency negotiation. Never use that legacy response as a publication source. Preserve other publishers' latest changes and hold the deployment lock across reading the current snapshot, merging the reviewed changes, and activating the result.

Activation compares the candidate with the existing active catalogue and rejects any omitted published city before importing the venue index or switching the pointer. Individual venues may still be revised or removed within retained cities. An absent active link permits initial provisioning; an unreadable, dangling or malformed active catalogue fails closed. Valid legacy metadata-less catalogues retain their six bootstrap cities. Staging without `--activate` remains possible regardless of active state. Intentional city retirement requires listing the exact omitted IDs with `--retire-cities hamburg,berlin` (programmatic callers use `retireCities: ['hamburg', 'berlin']`); this does not bypass active-file validation or map checks. No data is merged automatically. Restoring an older snapshot that omits a subsequently published city also requires explicit retirement, so prefer a fresh complete snapshot for ordinary corrections.

The release includes a standalone publisher. Validate and stage the file on the server first, without changing the live catalogue:

```sh
node /opt/gaute/current/scripts/publish-catalogue.mjs \
  --input /path/to/reviewed-catalogue.json \
  --store /var/lib/gaute/catalogues
```

The command validates metadata, venue references and price/evidence fields, then writes an immutable content-addressed directory containing `catalogue.json` and the corresponding `venues.json` Convex index. It prints the hash and per-city counts. Existing metadata-less six-city files are accepted and enriched in the prepared output; original files are never rewritten.

Before activating a new city, build its map archive and a new overview from the **staged upcoming catalogue**, then publish those immutable assets and their manifest through the independent map workflow. Building from the current live catalogue would omit the upcoming city. Set the workflow's `catalogue_url` to a staged catalogue/`{cities:[...]}` metadata URL, or prepare locally:

```sh
GAUTE_MAP_CATALOGUE=/path/to/reviewed-catalogue.json \
GAUTE_MAP_SOURCE=https://build.protomaps.com/YYYYMMDD.pmtiles \
GAUTE_MAP_VERSION=unique-new-version \
  npm run maps:prepare
```

Publish the generated `releases/<version>/` files before atomically replacing `/var/lib/gaute/maps/manifest.json`, as the map workflow does. Preparation records `cityBounds` from each actual PMTiles archive header. A new city or an enlargement of an existing city's bounds requires archives covering the upcoming rectangle, even when the city identifier stays the same. Venue/price corrections for existing cities reuse the current maps and need only the catalogue command below.

Publish the reviewed file while holding the existing deployment lock:

```sh
flock --wait 60 /var/lib/gaute/deploy.lock \
  node /opt/gaute/current/scripts/publish-catalogue.mjs \
  --input /path/to/reviewed-catalogue.json \
  --store /var/lib/gaute/catalogues \
  --activate /var/lib/gaute/data-current \
  --convex-env /etc/gaute/convex-deploy.env \
  --convex-cli /opt/gaute/convex-cli/node_modules/.bin/convex
```

Run as an account permitted to read the protected Convex environment and switch the data pointer. Activation validates the live `/maps/manifest.json` and requires an archive covering every city's upcoming bounds before importing or switching anything. Missing archives or insufficient `cityBounds` identify the affected cities and leave the current venue index/catalogue active. For legacy manifests without bounds metadata, only the original six cities' unchanged bootstrap rectangles are accepted; future cities and enlarged rectangles require explicit published bounds. PMTiles coordinate rounding permits at most 0.000001 degrees of tolerance. `--maps-manifest URL-or-path` supports a separately hosted manifest or local operational checks; production normally uses the live default. The publisher parses the protected environment literally, imports the new venue index with the official CLI, then atomically switches `/var/lib/gaute/data-current`. A failed validation/import leaves the active catalogue pointer unchanged. The running API detects the new immutable file; no service restart or code deployment is required. Verify the new city in `/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR`, its filtered `cities=<id>` response with the same currency capability and an already-running app's refreshed search. Retain the prior directory for rollback and use the same publisher to restore its matching catalogue/index together.

Venue discovery must not wait for a new app build or an individual map archive download after publication. Catalogue requests include every published city compatible with the requested currencies by default; explicit city filters select a venue subset while retaining all compatible city metadata. Clients discover cities from the server response.

Venue direct-link HTML and `/sitemap.xml` are rendered from the same live catalogue, including city metadata, prices, names, additions and removals. These responses disable caching. A removed venue returns a non-indexable 404 instead of an obsolete built HTML page, including the older `.html` URL form. The Expo bundle/bootstrap template stays tied to the code release; data publication does not rebuild it. The service worker uses network-first navigation and keeps catalogue APIs/map manifests outside its shell cache, so server-only data does not require a service-worker/app update.

The server's protected `/etc/gaute/convex.env` contains the instance identity and root secret; `/etc/gaute/convex-deploy.env` contains local administrative CLI configuration. Neither belongs in Git or client environment variables. Install the pinned Compose definition at `/opt/gaute/convex/compose.yml` and start it with `docker compose -p gaute-convex -f /opt/gaute/convex/compose.yml up -d`. The backup service uses Convex CLI 1.47.0 installed under `/opt/gaute/convex-cli`.

The backend currently uses the Functional Source License with an Apache 2.0 future grant. The JavaScript SDK uses Apache 2.0. See upstream licenses when redistributing infrastructure.

## Verification evidence and stopping rule

`npm run check:review-map` checks complete, nonoverlapping ownership of production inputs in [readiness-coverage.json](readiness-coverage.json), named test references and discovered entrypoints. Convex runtime exports include aliases and re-exports; HTTP and controller discovery covers literal route registrations and declared public methods, so dynamically composed behavior still requires review. This is an inventory check. [readiness-lifecycle.json](readiness-lifecycle.json) records each action's failure boundaries, named evidence and justified non-applicability; omitted evidence stays uncovered. A mapped file or a clean review does not establish execution coverage.

Run `node scripts/readiness.mjs static`, `npm run test:coverage`, `node scripts/readiness.mjs build`, then `backend` and `integration` against an explicitly configured disposable loopback Convex instance. The latter require `CONVEX_SELF_HOSTED_URL` and its local `CONVEX_SELF_HOSTED_ADMIN_KEY`. CI uses `build-signed` for the existing signed main-release preparation. Integration seeds known identities, votes, receipts and durable work before export, then verifies authenticated data, deduplication and schedule recovery after import. Restore fixture credentials are local mode-0600 files and are excluded from uploaded evidence.

Evidence is written to ignored `artifacts/readiness/`. Each phase records the complete repository digest and rejects changes during execution. Reuse requires matching production inputs, plus all tests for the test phase or integration helpers for integration; static checks and closure reviews require the complete digest. Documentation-only edits therefore retain unaffected build evidence while reopening static checks and review. Test evidence includes actual named outcomes and observed V8 coverage; missing, cancelled, skipped, stale or unmatched required tests cannot pass. Unobserved modules remain explicit. V8/tsx attribution and custom VM harnesses have limits; observed lines and representative assertions do not prove every path. Export artifacts are JavaScript bundles, not signed native binaries. Integration enforces convergence, while logged p95 has no implied acceptance threshold.

Test and build receipts also bind the effective environment, SDK-selected development/production dotenv files and referenced native/signing configuration files. The installed Expo SDK's environment parser resolves precedence and interpolation. A local HMAC key prevents receipts from exposing private configuration; `artifacts/readiness/environment-key` is mode 0600 and must never be uploaded. Reporting never recreates a missing key. Missing, changed or non-private keys invalidate reusable proofs. Environment/configuration changes during execution also fail verification. Build evidence hashes the actual release and native export files, including assets; a checksum manifest alone cannot validate changed output bytes.

`npm run check:readiness` writes the combined report and exits nonzero while closure is incomplete. `--report-only` emits diagnostics for CI without converting missing evidence into a pass. Current browser/native/live/production acceptance remains unverified; this tool cannot promote it through an acknowledgement. Collect the listed device/session/runtime/artifact evidence before a release decision. The reported iPhone long-session slowdown remains open until measured on the affected release setup.

Freeze the tree for closure. Require the complete invariant/failure matrix and actual external acceptance, rerun affected phases after changes, and obtain two independent reviews against that same digest: one attacks the behavioral contract, the other audits evidence and missing coverage. Fix every substantiated defect and reopen its affected invariants. Stop the automated loop only when required assertions and receipts pass; report external acceptance as outstanding whenever it has not been executed. A clean broad review or a larger test count is insufficient.

## Downloadable map data

Map data is independent of application releases and remains outside Git, APKs, OTA assets, and web shell caches. The static `gaute-maps` service serves `/var/lib/gaute/maps` read-only through the managed Caddy `/maps/*` route. Install `scripts/deploy/maps.compose.yml` at `/opt/gaute/maps/compose.yml` and run `sudo docker compose -p gaute-maps -f /opt/gaute/maps/compose.yml up -d`. The service uses the existing Docker network and has bounded CPU/memory.

The manual **Publish downloadable maps** workflow uses the official Protomaps extraction binary, verifies its GitHub release digest, extracts configured city bounds, and publishes immutable versioned files before atomically replacing `manifest.json`. Its optional `catalogue_url` selects staged upcoming catalogue/city metadata for a new city; otherwise it reads the currently published catalogue. It reuses the existing deployment secrets and SCP/SSH actions. Run it on `main`; normal main pushes do not regenerate maps. Regional extraction avoids downloading or processing a full planet on the server or developer PC.

For local preparation, set `GAUTE_MAP_SOURCE` to a dated Protomaps v4 build URL, `GAUTE_MAP_VERSION` to a new immutable identifier, `GAUTE_MAP_CATALOGUE` to the staged upcoming catalogue path/URL for a new city, and optionally `PMTILES_BIN` to the official CLI path, then run `npm run maps:prepare`. `GAUTE_MAP_CITIES` also accepts a JSON city-array/metadata path or URL. Output defaults to ignored `data/maps`. Fonts, sprites, and their license notices are published and downloaded separately from application bundles. Do not replace the bytes behind an already-published versioned URL. Older installed maps remain usable while a replacement downloads.

Deployment transport uses `scripts/deploy/ssh.mjs` with the runner's OpenSSH. The
configured SHA256 host fingerprint must match before authentication; private key
files are mode 0600 in a temporary directory and are removed after each command.
No SSH/SCP helper executable is downloaded from a release endpoint at runtime.
