# Gaute’s Beer Corner

A personal Oslo beer map and evening checklist, built with Expo SDK 57, React Native and TypeScript. The complete browser app is available at https://gautesbeercorner.stef-mue02.chatgpt.site and uses the same Expo screens as Android. Styling uses NativeWind and React Native Reusables components following shadcn patterns. Android uses native MapLibre; the website uses Leaflet. No app account or Expo account login is required to use the installed APK, build locally or publish to the configured private update server.

Explore the map or price list, search by venue, area or beer, and compare ordinary draught lager prices per 0.5 L. Every price card also shows the actual serving and amount paid. “0.5 L glasses” requires an actual 500 ml serving; the lowest eligible official menu price replaces all older guide offers for that venue; venues without an official price use the guide baseline. There is one displayed offer per venue, with source links under details. Regular-price and Oslo-time filters distinguish ordinary prices from eligible timed offers. Source dates, menu links and available evidence appear in venue details. On both platforms, nearby pins group to keep the map readable; “+N” means more places and tapping expands the group.

The information screen opens a searchable venue directory including unpriced discoveries. Those unpriced places appear in the directory without being assigned an invented price.

“Tonight” saves individual beers, notes, order and checked-off status, with a total based on actual serving prices. “Near me” requests foreground GPS and filters cheapest-first results to 0.5, 1, 2 or 5 km. The map locate button only recenters. Entire cards open details; “Show on map” selects and centers the venue, including venues without a current price. “Route” accepts an Oslo start and finish (or GPS start), 1–5 beer stops, an extra walking-time budget, an actual-500ml preference, and Spread out or Cheapest mode. Spread out is the default and requires at least 500 m walking distance between every pair of selected bars. Its shortlist includes cheap bars across the walking corridor rather than concentrating on a single cheap cluster; this is bounded route optimization, not a proof of the global optimum. Add its ordered stops directly to Tonight, save the complete route in a shared queue, or share a route link that opens its saved map. If the requested spaced stops do not fit the walking budget, the planner returns fewer and suggests changing the mode or budget. Walking directions can also open the maps app. Map imagery needs a network connection; the saved price catalogue and checklist remain available offline.

## Shared evening queues

Expand “Plan with friends” in Tonight, then share the current queue. “Invite” opens Android’s share sheet. Friends can open the HTTPS invite in a browser, search/add beers and edit the same ordered queue without installing the app or creating accounts. The installed app can also paste an invite to join. Each installation keeps a local identity and offline operation outbox in SQLite; updates merge per item/field, retry automatically and avoid replacing another person’s entire queue. Leave the shared queue to restore the backed-up personal queue.

The public invite service is hosted at https://gautesbeercorner.stef-mue02.chatgpt.site using the connected Sites service and Cloudflare D1 (SQLite). Shared queues work independently of this laptop. Friends need neither Tailscale nor a separate service account. No additional paid infrastructure or external billing plan was enabled. The private research, evidence and signed-update service on 8443 still runs on the laptop. Android prices refresh from the public service and work without Tailscale.

Group members choose a name and rate the current queued bar from 1–5 privately. Other members, including the creator, cannot read an individual score before reveal. The last eligible vote automatically reveals the round; the creator can end voting and reveal submitted ratings early. Each round uses the membership present when it starts. Member/admin credentials stay on each device and are excluded from shared invite and route links.

The app, hosted service, SQLite migrations, source evidence, and tests live in this repository. `hosting/` contains the public web/API package; `drizzle/` contains its schema migrations. Root commands build and check both packages. See [shared queue deployment](docs/sharing.md) and [version 1.1.1 validation](docs/validation-1.1.1.md).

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

The hosted web app reads its same-origin API; localhost previews use the configured public catalogue API. `npm run server` remains available for research/imports. For Android development, use `npm run android` with the Android SDK and an emulator or USB-debugging device available. The native map requires a native build.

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

The private research service checks supported sources every six hours and when started with an old or missing completed-sync timestamp. Publish the hosted package after importing or refreshing data to update its bundled public catalogue. The app downloads that published catalogue at startup, on returning to the foreground, every five minutes while active, and on manual refresh. Refresh does not trigger a new visual audit. The public complete-catalogue endpoint retains serving and timed-offer alternatives; the app still displays one selected price per venue.

## Private service and signed app updates

The configured endpoint is `https://stef-laptop.tail2c84a9.ts.net:8443`. The service binds to loopback port 4783 and Tailscale Serve exposes it privately over HTTPS. The phone needs access to the same tailnet for signed JavaScript updates and archived evidence. Public prices and shared queues do not need the tailnet. Tailscale has its own device/account setup; the beer app has no login screen.

```bash
bash scripts/start-service.sh
systemctl --user status gautesbeercorner.service
journalctl --user -u gautesbeercorner.service -n 80
curl --fail http://127.0.0.1:4783/health
```

`start-service.sh` installs/enables a user systemd service and configures Tailscale Serve on HTTPS port 8443. The laptop and user service must remain running and reachable for research refreshes, archived evidence downloads and OTA updates. Public price downloads and group planning use the hosted service. Previously saved prices and the checklist still work when it is offline.

```bash
npm run update:publish
```

This exports the Android JavaScript/assets, signs an Expo update manifest and atomically publishes `updates/current.json`; hashed assets live in `updates/assets/`. The installed app trusts `certificates/update-certificate.pem` and runtime `gautesbeercorner-native-2`. Updates are checked on launch, downloaded in the background and applied on a later launch. The information screen also offers “Check for app update” and an explicit restart after download. Native dependency or runtime changes require a new APK; keep the runtime in `app.config.ts`, the publisher and the service in agreement.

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
