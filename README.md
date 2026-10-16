# Gaute

An Oslo beer map and evening queue, available at [gaute.beer](https://gaute.beer) and as the [Android 1.1.2 APK](https://gaute.beer/apk). The browser and Android apps use the same Expo SDK 57, React Native and TypeScript screens. Android maps use MapLibre; browser maps use Leaflet. Using the app needs no account, Expo login or Tailscale connection.

Explore venues by map, price list or directory. Search checks all eligible beers, tolerates Norwegian letters and extra spaces, and still finds named venues without matching prices. Prices can be sorted by cheapest or nearest after choosing Near me. Prices compare ordinary draught lager per 0.5 L and show the actual serving and amount paid. The actual-500ml filter requires a 500 ml serving. Official menu offers replace older guide offers for the whole venue; venues without a menu price retain the guide baseline. Oslo-time and regular-price filters select eligible offers. Venue details include source dates, menu links, opening-hours sources and notices. Unpriced discoveries stay searchable without an invented beer price.

Tonight keeps individual beers, notes, queue order, completion and the actual-price total. Tap Invite at the top of Tonight, then choose Join & edit to plan together or View only for read-only access. Friends can scan the QR code with the Gaute logo or use the invite link. Tonight separates Plan, People and Ratings. Members choose a group meeting point and share their own bar check-ins, with timestamps and map links. Check-ins update live within the group and its view link; they do not track GPS or move the meeting point. Ratings show waiting members and stay hidden until everyone eligible has voted or the host reveals early, then show individual scores and the group average. Leaving a shared group restores the saved personal queue.

Route planning accepts an Oslo start and finish, GPS start, 1–5 stops, an extra walking budget and an actual-500ml preference. The default Spread out mode requires 500 m walking between selected bars; Cheapest removes that spacing constraint. Selection uses a bounded candidate search, not a proof of the global optimum. Save complete routes to a shared queue or add their stops to Tonight. The queue map follows queue order, combining consecutive beers at one bar while preserving return visits. Walking services and map tiles need connectivity; saved prices and queues remain available offline.

## Architecture

The canonical website and public API are [https://gaute.beer](https://gaute.beer), served from Strato at `87.106.39.130`. Node 24 runs `server/hosted/` behind Caddy. Persistent groups live in SQLite WAL at `/var/lib/gaute/data/queues.sqlite`; signed updates live in `/var/lib/gaute/updates`. Immutable app releases are selected through `/opt/gaute/current`. The deployment service, environment template and installers are in [scripts/deploy/](scripts/deploy/).

`server/hosted/` reuses the tested queue handlers in `hosting/lib/` through a Node SQLite adapter. Root `drizzle/` defines the canonical three-table queue schema. Gaute starts with a fresh shared-group database: create new groups here. Previous groups and memberships are not transferred. The former public service is retired, with no old-site proxy or old-invite support. Share, view and saved-route links all use `https://gaute.beer`.

The installed app retains personal saved beers. Create a new Gaute group or join a new Gaute invite; previous shared-group identities and links are not restored. New Gaute groups keep their locally saved identity across reloads and appear in Your groups. Browser storage belongs to its profile and origin, so the new website cannot read another origin's localStorage. The current app uses the `gaute` native scheme and only `gaute.beer` for verified HTTPS links. See [sharing and maintenance](docs/sharing.md).

The laptop service remains for research and archived menu evidence. All app APIs, invites, APK downloads and signed updates use Gaute.

## Run locally

Optional on-device statistics can count daily screen and feature use without sending data anywhere or publishing an operator name. Enable, inspect, export or delete it in Sources & updates. Anonymous EU PostHog cloud analytics uses a separate opt-in and requires no personal-name configuration; see [analytics modes and setup](docs/analytics.md).

Use Node 24 and npm with the lockfile:

```bash
npm ci
npm run web
```

Local Expo previews use the configured public catalogue API. To exercise the Node server with an exported browser app:

```bash
node scripts/build-web.mjs
GAUTE_DATA_DIR="$PWD/var/hosted" node --import tsx server/hosted/index.ts
# Open http://127.0.0.1:4790
```

The server defaults to loopback port 4790. `GAUTE_DATA_DIR`, `GAUTE_WEB_DIR`, `GAUTE_CATALOGUE_FILE`, `GAUTE_APK_FILE` and `GAUTE_UPDATES_DIR` accept absolute paths; see [gaute.env.example](scripts/deploy/gaute.env.example). The APK and update endpoints require their configured release files. `npm run server` starts the separate research/import service on port 4783.

For native development, `npm run android` needs the Android SDK and an emulator or USB-debugging device. Native maps require a native build.

```bash
npm run lint
npm run typecheck
npm test
npm --prefix hosting run typecheck
npm --prefix hosting test
```

## Data and refreshes

Research venues, offers, fetch metadata and visual reviews live in `data/pils.sqlite`; `PILS_DATA_DIR` can relocate that research database. This is separate from the production shared-queue database. `data/catalogue.sqlite` is a standalone research snapshot, and `src/data/catalogue.json` is the app's offline seed and public catalogue. Android keeps its saved app state in `pils-oslo.sqlite`; the browser uses localStorage.

Imported prices have not necessarily been independently checked. Prices checked against official venue menus retain their source URLs, observation dates and supporting evidence; imported records must not be presented as independently verified. OSM records discover places without verifying beer prices. See [DATA_SOURCES.md](DATA_SOURCES.md) for provenance, count queries and known limits.

```bash
npm run data:sync
npm run data:sync -- --force
node --import tsx scripts/import-evidence.ts
node --import tsx scripts/import-osm.ts
npm run data:snapshot
```

The guide sync uses paced workers and narrowly supported menu checks in `server/menus.ts`; failed fetches preserve saved data. Most visual audits are reviewed local evidence imports. Refreshing a guide or discovering a venue does not verify its menu, serving size or on-premises price. The private research service checks supported sources every six hours and after starting with stale data.

After reviewing/importing evidence, regenerate the snapshot and deploy the updated catalogue and browser release to Strato. The public Node API serves `GAUTE_CATALOGUE_FILE`, including every serving and timed alternative at `/api/catalogue?full=1`. Android and web select one eligible displayed offer per venue. Clients refresh prices at startup, on foregrounding, every five minutes while active and on manual refresh; this does not run a new visual audit. Update the Android bundle through signed OTA when its bundled offline seed should also change.

## Signed Android updates

Android 1.1.2 uses public [gaute.beer/updates](https://gaute.beer/updates), with hashed assets under `/assets/`. Publish from the workstation with its existing external signing key and the configured SSH alias:

```bash
GAUTE_UPDATE_DEPLOY=Strato npm run update:publish
```

The publisher exports Android JavaScript/assets, signs the Expo manifest, uploads assets before manifests and retains runtime-specific manifests. Without `GAUTE_UPDATE_DEPLOY`, it prepares only the local `updates/` directory. `PILS_UPDATE_KEY` selects another external signing key. No private signing key or keystore password belongs in Git or a release archive.

The installed app trusts `certificates/update-certificate.pem` and runtime `gaute-native-1`. It checks on launch, downloads in the background and applies an update on a later launch. The information screen also offers an update check and explicit restart. Native dependencies, app-link declarations or other native configuration changes require a new APK; JavaScript OTA does not replace native configuration.

## Android release and service maintenance

Download the current APK from [https://gaute.beer/apk](https://gaute.beer/apk). Build locally with the external release-signing setup:

```bash
npm run build:apk
```

The script uses Java 17 and Android SDK build-tools 36.0.0, runs Expo prebuild, builds signed `arm64-v8a` and `x86_64` releases, verifies with `apksigner`, and writes `artifacts/gautesbeercorner.apk` plus its checksum. Toolchain locations can be overridden with `JAVA_HOME`, `ANDROID_HOME` and `GRADLE_USER_HOME`. No EAS account is required. See [Android testing](docs/android-testing.md).

Production deployment uses [scripts/deploy/](scripts/deploy/); see [sharing.md](docs/sharing.md) for release layout, backups and integration checks. Routine read-only checks are:

```bash
curl --fail https://gaute.beer/health
ssh Strato 'sudo -n systemctl status gaute.service --no-pager'
ssh Strato 'sudo -n journalctl -u gaute.service -n 80 --no-pager'
```

The private laptop research service can still be inspected with `systemctl --user status gautesbeercorner.service`; archived evidence may require the tailnet and laptop to be online. Public app operation does not.
