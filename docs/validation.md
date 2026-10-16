# Delivery validation — 16 October 2026

Gaute’s Beer Corner 1.0.0, Expo SDK 57 / React Native 0.86, runtime `gautesbeercorner-native-1`.

## Automated checks

- TypeScript and Expo lint pass.
- 16 tests pass: safe source parsing; atomic SQLite refresh/rollback; pricing and Oslo-time eligibility; menu precedence; retained 500 ml alternatives; visual-review preservation; OSM matching/idempotency; and dense map grouping/selection.
- Expo Doctor: 21/21 checks passed.
- Browser workflow passes: map rendering, default menu filter, Phuket’s first-party 69 kr price, add/check/note/reload persistence, clear completed beers, and directory search.
- SQLite integrity and foreign keys pass. All 18 priced first-party venues have archived evidence whose SHA-256 matches its filename.

## Installed Android release

Tested the signed release in an Android 16 / API 36 x86_64 emulator with native MapLibre, SQLite and Expo Updates; Metro is not required.

- Native price badges render and select the matching venue. Grouped badges expand on tap; the larger guide baseline remains responsive.
- Added different beers, checked off, reordered, edited notes, cleared completed beers and removed items. The total used actual purchase prices: 55 kr / 500 ml plus 48 kr / 400 ml equals 103 kr.
- Checklist, note, order and checked state survived force-stop, APK replacement and completely offline cold launch.
- Foreground location permission and Oslo coordinates were exercised using the emulator’s mock position; the map moved and distances appeared. Location lookup has a bounded waiting state.
- A signed OTA update was downloaded, verified and launched. On-device `updates.db` recorded update `a5ad8f76-9562-4fa5-8cf4-e54735b597ca` with `isVerified=true`, one successful launch and zero failed launches. The checklist survived the update.
- APK signing, ZIP 16 KB alignment and ELF LOAD alignment of all 52 packaged native libraries pass for the arm64/x86_64 release.

Build logs, screenshots, update launch proof, database audit and the APK checksum are retained locally in `artifacts/`. See `artifacts/gautesbeercorner.apk.sha256` for the delivery file’s checksum.

## Data scope and operation

The app catalogue contains 695 venues and 673 price records. 50 menu-review records, including unsuccessful checks, support 18 venues with usable first-party prices; the remaining coverage is explicitly unconfirmed. The normalized SQLite snapshot contains 696 raw venues, retaining one excluded wrong-city source entry for audit.

The checklist and saved catalogue work offline. Fresh map tiles require connectivity. Price refreshes, archived evidence and signed updates use the private Tailscale service and require the laptop/service to be online. See [data sources](../DATA_SOURCES.md) and [Android testing](android-testing.md).
