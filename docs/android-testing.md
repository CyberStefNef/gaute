# Android development and validation

The app uses Expo SDK 58 and React Native 0.88 with native MapLibre, SQLite, and signed Expo updates. Expo Go cannot load the required native modules. Build a development client, install it on the device, then connect to Metro:

```bash
npm run dev:build
npm start -- --lan
```

The development app is **Gaute Dev** (`dev.stef.gaute.dev`, scheme `gaute-dev`). It runs JavaScript from Metro and has production OTA updates disabled. The release is **Gaute** (`dev.stef.gaute`, scheme `gaute`), with the stable release signing identity. Both apps can be installed together. Rebuild the development client when native dependencies or configuration change.

The former `dev.stef.gautesbeercorner` package is a separate app. Installing the renamed package does not update that installation or copy its local data; group invite links can be used to rejoin groups. The website retains the former package's App Links association for existing installations.

## Release validation

Heavy release builds run on GitHub Actions. See [deployment](deployment.md) for automatic native-change detection, manual binary releases, signing, artifacts, and rollback. The current standalone arm64 APK is available at [gaute.beer/apk](https://gaute.beer/apk). Both production APK and Play bundle target ARM64; development builds retain emulator support.

A browser preview checks web behavior. Native release validation also needs:

- Installation over the previous release with the same package and signing identity.
- Cold launch, native map rendering, panning, location permissions, and invite links.
- Camera permission and actual QR recognition, clipboard, and secure credentials.
- Queue dragging, offline counters, persistence, reconnection, and shared-group access.
- Downloading and launching a signed OTA compatible with the installed runtime.

Use a test group and record which device, OS, artifact, and runtime were exercised. A development client does not prove that a production APK works; a passing export does not prove native gestures or OTA installation.

Production signature checks, embedded-runtime checks, lint, formatting, types, unit tests, and isolated server integration tests run in CI. Physical-device results must be recorded separately from automated checks.
