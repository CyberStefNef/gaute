# Gaute’s Beer Corner

A personal Oslo beer map and evening checklist, built with Expo SDK 57, React Native and TypeScript. Styling uses NativeWind and React Native Reusables components following shadcn patterns. Android uses native MapLibre; the browser preview uses Leaflet. No app account or Expo account login is required to use the installed APK, build locally or publish to the configured private update server.

Explore the map or price list, search by venue, area or beer, and compare ordinary draught lager prices per 0.5 L. Every price card also shows the actual serving and amount paid. “0.5 L glasses” requires an actual 500 ml serving; “Menu checked” is enabled by default and limits results to offers checked on venue menus; turn it off to include guide-reported prices. Regular-price and Oslo-time filters distinguish ordinary prices from eligible timed offers. Source dates, menu links and available evidence appear in venue details. On Android, nearby pins group to keep the map readable; “+N” means more places and tapping expands the group.

The information screen opens a searchable venue directory with checked, unconfirmed and pending coverage, including unpriced discoveries. Those unpriced places appear in the directory without being assigned an invented price.

“Tonight” saves individual beers, notes, order and checked-off status, with a total based on actual serving prices. Location is requested when the locate button is tapped and used locally for distances. Walking directions open the maps app. Map imagery needs a network connection; the saved price catalogue and checklist remain available offline.

## Run locally

Use a current Node.js version with `node:sqlite` support (this workspace uses Node 24), npm and the lockfile:

```bash
npm ci
npm run server
```

In another terminal:

```bash
npm run web
```

The web app reads the local API at `http://127.0.0.1:4783`. For Android development, use `npm run android` with the Android SDK and an emulator or USB-debugging device available. The native map requires a native build; the browser preview is also useful for layout and checklist checks.

```bash
npm run lint
npm run typecheck
npm test
```

## Data and refreshes

The service stores venues, offers, fetch metadata and visual menu reviews in `data/pils.sqlite` using SQLite WAL mode. `PILS_DATA_DIR` can relocate this server database. The Android app has its own `pils-oslo.sqlite`, containing saved catalogue and checklist state; the browser adapter uses localStorage. `src/data/catalogue.json` is the bundled offline seed. The repository also includes a self-contained normalized SQLite snapshot at `data/catalogue.sqlite`; the service copies it to the runtime database on first start.

Pilsguiden is the baseline, not blanket first-party confirmation. Venue menus are reviewed independently and keep their own source, observation date and evidence. OSM candidates are discovery records without beer-price verification. See [DATA_SOURCES.md](DATA_SOURCES.md) for scope, provenance, live count queries and known limits.

```bash
npm run data:sync
# Bypass the six-hour guide detail cache when needed:
npm run data:sync -- --force
# Import the already-reviewed local visual evidence and regenerate the seed:
node --import tsx scripts/import-evidence.ts
# Import the local OSM candidate file without assigning beer prices:
node --import tsx scripts/import-osm.ts
# Save a fresh standalone SQLite snapshot and app seed after imports:
npm run data:snapshot
```

`data:sync` fetches the Oslo guide list and venue details with two paced workers, then runs the narrowly supported menu checks in `server/menus.ts`. A failed venue fetch keeps its prior saved data. Most visual menu audits are local evidence imports rather than general automatic menu scraping. After reviewing or changing evidence, re-run the evidence importer; do not turn a discovered venue, delivery price or unknown serving size into a verified draught price.

The service checks sources every six hours and when started with an old or missing completed-sync timestamp. The app fetches the saved server catalogue at startup, on returning to the foreground, every five minutes while active, and on manual refresh. Refreshing the app downloads the server’s current snapshot; it does not trigger a new visual audit.

## Private service and signed app updates

The configured endpoint is `https://stef-laptop.tail2c84a9.ts.net:8443`. The service binds to loopback port 4783 and Tailscale Serve exposes it privately over HTTPS. The phone must have access to the same tailnet. Tailscale has its own device/account setup; the beer app has no login screen.

```bash
bash scripts/start-service.sh
systemctl --user status gautesbeercorner.service
journalctl --user -u gautesbeercorner.service -n 80
curl --fail http://127.0.0.1:4783/health
```

`start-service.sh` installs/enables a user systemd service and configures Tailscale Serve on HTTPS port 8443. The laptop and user service must remain running and reachable for new prices, evidence downloads and OTA updates. Previously saved prices and the checklist still work when it is offline.

```bash
npm run update:publish
```

This exports the Android JavaScript/assets, signs an Expo update manifest and atomically publishes `updates/current.json`; hashed assets live in `updates/assets/`. The installed app trusts `certificates/update-certificate.pem` and runtime `gautesbeercorner-native-1`. Updates are checked on launch, downloaded in the background and applied on a later launch. The information screen also offers “Check for app update” and an explicit restart after download. Native dependency or runtime changes require a new APK; keep the runtime in `app.config.ts`, the publisher and the service in agreement.

Signing private keys, the release keystore and password are kept outside this repository under the existing local signing setup. `PILS_UPDATE_KEY` can select the OTA private key. The public certificate belongs in the app; never commit private keys or passwords. Changing the configured hostname requires updating `app.config.ts`, `scripts/publish-update.ts` and the evidence URL origin in `server/db.ts`, then rebuilding the affected native configuration.

## Build the Android APK

```bash
mkdir -p artifacts
npm run build:apk
```

The local script uses Java 17 and the Android SDK, runs Expo prebuild, builds a signed release for `arm64-v8a` and `x86_64`, verifies it with `apksigner`, and writes:

- `artifacts/gautesbeercorner.apk`
- `artifacts/gautesbeercorner.apk.sha256`

Its default toolchain is the prepared local setup under `~/.local/share/pils-oslo-tools`; `JAVA_HOME`, `ANDROID_HOME` and `GRADLE_USER_HOME` can be overridden. The script expects the existing external release-signing files and Android build-tools 36.0.0. This is a CLI build and does not require EAS. See [Android testing](docs/android-testing.md) for installation, emulator/device checks and evidence limits.
