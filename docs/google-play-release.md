# Google Play releases

The Android package and iOS bundle identifier are `dev.stef.gaute`. Native compatibility changes on `main` and manual binary releases build and sign an AAB on GitHub Actions. Testing uploads target the replacement listing's `internal` and closed `alpha` tracks once the `PLAY_TESTING_ENABLED` repository variable is `true`. Routine JavaScript changes deploy web/API and signed OTA without rebuilding or resubmitting binaries. Production Play releases remain manual.

See [deployment](deployment.md) for Actions secrets, native fingerprints, signing checks, version codes, artifact retention, and retries. Both the production AAB and website APK target ARM64; development builds retain emulator architecture support.

## Testing releases

The workflow uses the configured testing publisher with `r0adkll/upload-google-play`. Tester lists and country selection are managed separately for the new listing in Play Console. A successful submission does not guarantee immediate availability: verify Google's release lifecycle for each track before announcing that a build is published.

- [Replacement Play Console listing](https://play.google.com/console/u/0/developers/8955959901821829647/app/4974544692838693972/app-dashboard)
- Closed testing opt-in URL after activation: https://play.google.com/apps/testing/dev.stef.gaute

The internal testing link must be copied from the replacement listing after its first release; the old listing's link does not install the new package.

Do not upload an already committed version code again. Promote the existing bundle when appropriate, or create a new release with a higher version code. Keep the existing application signing identity so installed users can upgrade.

## Package migration status

On 20 October 2026, a replacement **Gaute** draft was created in Play Console with the available package `dev.stef.gaute`. The developer display name is now **Gaute Apps**; Google rejected the exact developer name **Gaute** as already used. The public developer URL and publisher search did not identify a current holder; Google support must confirm the reservation. The app title remains **Gaute**, and its package identity can be retained as the app expands beyond beer. Current beer branding and `gaute.beer` remain in use. Firebase project `gaute-beer` now contains Android registrations for `dev.stef.gaute` and `dev.stef.gaute.dev`. The downloaded SDK configuration and GitHub `GOOGLE_SERVICES_JSON` secret include both registrations and the former package, so existing releases remain buildable.

Before enabling automatic Play uploads:

1. Build the renamed AAB using the GitHub workflow. Signed artifacts remain available even while Play uploads are disabled, and the website APK can deploy independently.
2. Upload the first AAB manually to the replacement listing, signed with the separate Play upload key. Google rejected reuse of the website APK signing key as an upload key. Play App Signing uses its generated app signing key; App Links include that certificate and the website APK certificate.
3. Complete the new listing's store metadata, app access, privacy/data safety, content rating, audience and country settings. Review answers against the current app; the rename does not itself change its age rating.
4. The testing publisher now has app-specific read access and permissions to publish testing releases and manage testing tracks for the new app. Configure the internal and closed `alpha` tracks and their tester lists, then verify a manual release.
5. Set `PLAY_TESTING_ENABLED=true` in GitHub repository variables after the new listing accepts uploads through the publisher account, then dispatch a manual workflow with **Build native** enabled to exercise the new target even if the website APK already has the current runtime. Until then, CI builds and deploys the renamed website APK but skips Play submission. Manual EAS submissions also require the replacement listing to be ready.
6. Invite testers to the new listing. Its dashboard currently requires at least 12 opted-in testers for 14 days before requesting production access; the former listing's testers and testing history do not transfer automatically.

The [former listing](https://play.google.com/console/u/0/developers/8955959901821829647/app/4974467927041887823/app-dashboard) uses `dev.stef.gautesbeercorner` and remains intact. A new package installs separately and cannot update the former app or automatically inherit its local data. Existing installations retain their App Links association and compatible OTA runtime. Rejoin shared groups using their invite links in the new app.

The iOS bundle identifier is prepared in source; registering it in Apple Developer and creating its App Store Connect record still require active Apple Developer membership. Manual EAS builds use the updated `GOOGLE_SERVICES_JSON` file variable in production, preview and development. The existing Firebase project's FCM v1 credential is associated with both new Android packages in EAS Credentials, and the existing Play publisher credential is associated with `dev.stef.gaute`. Push delivery still needs verification on a device running the renamed binary. Google Play currently uses its generated app signing key (`3B:F2:66:2D:66:76:7C:89:6B:E8:A3:EC:9E:05:AC:DA:03:AB:C8:78:40:D2:E5:3D:34:81:A8:87:F9:8D:98:1D`); App Links include it alongside the website APK's existing signing certificate. Binaries signed by those different keys cannot replace each other in place.

## Manual builds and production

EAS remains available through the `play:build` and `play:submit:*` npm commands. Before an EAS build, advance its remote Android version counter above the latest GitHub-built version code using the procedure in [deployment](deployment.md). Select the exact intended build when submitting.

Keep store descriptions, app-access instructions, graphics, and screenshots under `store/google-play/` current. Review the selected track and submitted artifact before a manual production publication. Store metadata updates and tester administration are separate from ordinary application deployments.

The EAS `production` profile uses remote credentials containing the separate Play upload key. The `preview` and `development` APK profiles use the ignored local `credentials.json` and existing APK keystore. Follow [Expo's credentials setup](https://docs.expo.dev/app-signing/local-credentials/); preserve each signing identity and keep private signing files outside Git. The Play upload certificate is not the certificate of the APKs that Google delivers.
