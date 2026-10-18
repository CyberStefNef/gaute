# Android build and validation

Current deployment and build automation is documented in [deployment.md](deployment.md). Release-specific commands and observations below are historical where they differ.
The native app is Expo SDK 57 / React Native 0.86 with native MapLibre, SQLite and signed Expo updates. A browser preview validates web behavior but does not prove native map rendering, Android persistence or OTA installation.

The [public APK](https://gaute.beer/apk?v=0.1.0-14) is version 0.1.0, code 14, runtime `gaute-native-3`: 57,897,212 bytes, SHA256 `4b97c9635cfc018ee1e40c7a179765a65d7fe02a511d27b8700b7d3661e4e289`. It passed signature and 16 KB alignment checks. Its matching universal APK passed an in-place code-10 upgrade on Android 16, offline data/outbox preservation, SecureStore migration, long-press bar reordering, beer counters and the camera permission/preview flow. Physical QR recognition and the previously reported Pixel 10 crash still need confirmation on those devices. See the [deployment record](../evidence/runtime3-rounds-release.json).

## Live development with native maps

Expo Go does not contain MapLibre (`MLRNCameraModule`) and cannot run this app. Use the custom development build:

```bash
npm run dev:build
# Install the resulting Android APK on the phone.
npm start -- --lan
```

The development profile sets `APP_VARIANT=development`, enables `expo-dev-client`, and creates **Gaute Dev** (`dev.stef.gautesbeercorner.dev`, scheme `gaute-dev`). `npm start` targets that variant. It uses Metro for JavaScript and has signed production OTA updates disabled. The release remains **Gaute** (`dev.stef.gautesbeercorner`, scheme `gaute`), with the existing signing key and signed OTA endpoint. Both variants include native MapLibre; a new development APK is needed after native dependencies change.

Production AABs and release APKs run independently of Metro. Installing a development APK does not test the production binary. Keep device test results separate for each.

## Build and verify

From the repository root, with the prepared Java 17 / Android SDK toolchain and existing external signing files available:

```bash
npm ci
npm run lint
npm run typecheck
npm test
mkdir -p artifacts
npm run build:apk
sha256sum -c artifacts/gautesbeercorner.apk.sha256
```

`build:apk` runs Expo prebuild and Gradle `assembleRelease`, packages `arm64-v8a` for physical phones, enables R8 code and resource shrinking, disables cloud analytics, and verifies the release signature with `apksigner`. It writes `artifacts/gautesbeercorner.apk`. For an x86 emulator, use `GAUTE_ANDROID_ARCHITECTURES=x86_64 GAUTE_APK_OUTPUT=artifacts/gaute-emulator.apk npm run build:apk`. The EAS preview profile also builds arm64 APKs; production AABs keep Play device delivery. Research catalogues are fetched from the server and cached separately, with no venue JSON embedded in either bundle. Java/SDK defaults and overrides are documented in [README.md](../README.md). Native directories are generated from app configuration; do not hand-maintain generated project settings.

The package is `dev.stef.gautesbeercorner`. Keep the same signing identity for `adb install -r` upgrades. The release keystore, its password and the OTA private key live outside the repository; do not include their contents in logs or reports.

## Install and capture with ADB

The current T3 Android-device capability is disabled, so use the Android SDK’s emulator/device and ADB directly when available. This workaround does not imply a device is present: inspect the connected targets first.

```bash
export ANDROID_HOME="${ANDROID_HOME:-$HOME/.local/share/pils-oslo-tools/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
adb devices -l
emulator -list-avds
```

Start an existing AVD from the list if needed, or connect a physical phone with USB debugging enabled. If multiple devices are connected, add `-s SERIAL` to each ADB command.

```bash
adb install -r artifacts/gautesbeercorner.apk
adb shell am force-stop dev.stef.gautesbeercorner
adb shell monkey -p dev.stef.gautesbeercorner -c android.intent.category.LAUNCHER 1
adb exec-out screencap -p > artifacts/android-launch.png
adb logcat -d -t 2000 > artifacts/android-logcat.txt
```

Wait for launch and check the visible screen before recording a successful smoke test. For boot diagnostics, `adb shell getprop sys.boot_completed` should return `1`. If the emulator cannot start or no target exists, report the blocker and distinguish build/signature checks from device execution.

## Smoke-test the installed app

- Launch into the Oslo map; inspect native map tiles, price labels, marker selection and venue details. Check the price list has the same filtering behavior.
- Search by venue and beer. Compare the normalized 0.5 L price with the actual serving/price. Check one authoritative offer per venue, with source links and dates behind Source details.
- Toggle the exact 500 ml filter and regular-price/time controls. Confirm a documented 500 ml alternative remains available even when a larger glass has a lower normalized price.
- Add beers to Tonight, edit notes, reorder, check off and remove entries. Force-stop and relaunch; verify the list and notes persist. The total must use actual purchase prices.
- Request location from Near me; test grant/denial and 0.5/1/2/5 km radius changes. Verify map-only location recenters, whole cards open details, and Show on map selects the venue.
- Plan a real walking route from Oslo S to Nationaltheatret, change stop count/extra walking, add beers to Tonight, and check the real serving total. Test endpoint selection, cancel, offline failure and retry.
- Create a shared queue, open its link on an independent browser, change notes/done/order, and check both directions of sync and persistence. Check offline changes retry and switching queues cannot discard pending edits. Verify Personal queue restores its backup.
- After one successful online catalogue download, disable network access, relaunch and confirm the cached catalogue and checklist work. On a fresh install without a cache, confirm the app explains that prices need a connection and offers Retry, while Tonight remains usable. Restore connectivity and refresh; confirm the server catalogue replaces the cache, including corrected and removed venues, without reinstalling. Fresh map tiles, evidence and server data require connectivity.
- With the phone on the tailnet and laptop service online, refresh prices and inspect the sources screen. A price refresh reads the server snapshot; it is not a new menu audit.

## Signed OTA check

The deployed code-14 app uses `gaute-native-3`, including Gesture Handler, Camera, Clipboard and SecureStore. Runtime-3 has no OTA manifest yet and launches its embedded bundle; runtime-2 manifests remain unchanged (see [queue reordering](queue-reordering.md)). The embedded signing certificate must have X509v3 Key Usage Digital Signature and Extended Key Usage Code Signing; a plain RSA certificate passes host signature checks but is rejected by the Android update client. Native dependency or configuration changes require a rebuilt APK and appropriate runtime handling. For a JavaScript/assets-only update:

```bash
bash scripts/start-service.sh
curl --fail http://127.0.0.1:4783/health
npm run update:publish
```

Use the installed app’s “Check for app update”. After a successful download, apply/restart and verify the intended change and retained checklist. Startup checks also download updates for a later launch. If the private service is unreachable, existing installed code and saved data continue to work. An update-export success alone does not prove that a device downloaded, verified and launched it.

Keep native screenshots, build logs and a brief record of the actual tested device/emulator and APK checksum in `artifacts/`. State which steps passed and which were blocked; do not infer device validation from web screenshots or a successful Gradle build.

## Marker identity regression — 17 October 2026

A native route could throw `id` cannot be changed when planning added stops: the destination marker retained its React key while its MapLibre ID changed with the array index. A queue marker had the same issue when the first visit at shared coordinates changed. Marker IDs now follow the same stable identity as their React keys. Component regression tests reproduce both failures before the fix and pass afterward; planning a route also reproduced the exact error on the unmodified code-10 APK.

The fix is signed and published for runtimes 2 and 3; see [deployment evidence](../evidence/native-map-id-fix.json). Check creating a route, changing its stop count, replanning and clearing it. Also check deleting/reordering the first queue entry at shared coordinates. To recover a phone stuck on the error screen, fully close and open the app online, allow the launch update to download, then close and reopen once more. Saved data need not be cleared.
