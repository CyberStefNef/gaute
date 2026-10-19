# Google Play releases

The Android package is `dev.stef.gautesbeercorner`. Native compatibility changes on `main` and manual binary releases build and sign an AAB on GitHub Actions, then submit it to the existing `internal` and closed `alpha` testing tracks. Routine JavaScript changes deploy web/API and signed OTA without rebuilding or resubmitting binaries. Production Play releases remain manual.

See [deployment](deployment.md) for Actions secrets, native fingerprints, signing checks, version codes, artifact retention, and retries. The AAB retains arm64, ARMv7, x86, and x86_64 support; the separate website APK targets arm64.

## Testing releases

The workflow uses the configured testing publisher with `r0adkll/upload-google-play`. Existing tester lists and country selection are managed in Play Console. A successful submission does not guarantee immediate availability: verify Google's release lifecycle for each track before announcing that a build is published.

- [Internal testing](https://play.google.com/apps/internaltest/4701417266883682671)
- [Closed Alpha testing](https://play.google.com/apps/testing/dev.stef.gautesbeercorner)
- [Play Console](https://play.google.com/console/u/0/developers/8955959901821829647/app/4974467927041887823/app-dashboard)

Do not upload an already committed version code again. Promote the existing bundle when appropriate, or create a new release with a higher version code. Keep the existing application signing identity so installed users can upgrade.

## Manual builds and production

EAS remains available through the `play:build` and `play:submit:*` npm commands. Before an EAS build, advance its remote Android version counter above the latest GitHub-built version code using the procedure in [deployment](deployment.md). Select the exact intended build when submitting.

Keep store descriptions, app-access instructions, graphics, and screenshots under `store/google-play/` current. Review the selected track and submitted artifact before a manual production publication. Store metadata updates and tester administration are separate from ordinary application deployments.

Manual EAS builds use an ignored `credentials.json` referencing the existing release keystore. Follow [Expo's local credentials setup](https://docs.expo.dev/app-signing/local-credentials/); keep signing files outside Git and preserve the current application signing identity.
