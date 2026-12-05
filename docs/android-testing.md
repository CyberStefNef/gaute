# Android development and validation

The app uses Expo SDK 58 and React Native 0.88 with native MapLibre, SQLite, and signed Expo updates. Expo Go cannot load the required native modules. Build a development client, install it on the device, then connect to Metro:

```bash
npm run dev:build
npm start -- --lan
```

For the T3 emulator, build the development client locally for x86_64 only:

```bash
npm run android:emulator
```

It installs on the running emulator without starting Metro (`npm run review:device`
serves the bundle). Release and EAS builds keep their own architectures. Gradle's
build cache is on machine-wide, so unchanged modules are reused across worktrees.

The development app is **Gaute Dev** (`dev.stef.gaute.dev`, scheme `gaute-dev`). It runs JavaScript from Metro and has production OTA updates disabled. The release is **Gaute** (`dev.stef.gaute`, scheme `gaute`), with the stable release signing identity. Both apps can be installed together. Rebuild the development client when native dependencies or configuration change.

## Release validation

Release builds run through the guarded manual GitHub workflow. See [deployment](deployment.md) for native-input checks, signing, artifacts and recovery. Install the supported Android release through [Gaute Play testing](https://play.google.com/apps/testing/dev.stef.gaute). Production bundles target ARM64; development builds retain emulator support. Main pushes publish web/OTA only. There is no standalone release APK download.

A browser preview checks web behavior. Native release validation also needs:

- Installation over the previous release with the same package and signing identity.
- Cold launch, native map rendering, panning, location permissions, and invite links.
- Phone and tablet layouts, including system-bar insets, split-screen resizing, sheets, and the QR camera preview. Current native releases are portrait-only; include landscape checks when rotation is enabled in a future native release.
- Camera permission and actual QR recognition, clipboard, and secure credentials.
- Queue dragging, offline counters, persistence, reconnection, and shared-group access.
- Downloading and launching a signed OTA compatible with the installed runtime.

Use a test group and record which device, OS, artifact, and runtime were exercised. A development client does not prove that a production APK works; a passing export does not prove native gestures or OTA installation.

Production signature checks, embedded-runtime checks, lint, formatting, types, unit tests, and isolated server integration tests run in CI. Physical-device results must be recorded separately from automated checks.
