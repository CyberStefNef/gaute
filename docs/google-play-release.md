# Google Play releases

The Android package and iOS bundle identifier are `dev.stef.gaute`. Only an explicitly requested manual workflow run with `build_native=true` and a changed Android native runtime builds and signs an AAB on GitHub Actions. The checkbox defaults to false; main pushes never publish native binaries. Review the fingerprint changes before requesting a release, because configuration-only changes can alter the hash without changing Android native code. Explicit native releases target the Gaute listing's `internal` and closed `alpha` tracks. Routine JavaScript changes deploy web/API and signed OTA without rebuilding or resubmitting binaries. Production Play releases remain manual.

See [deployment](deployment.md) for Actions secrets, native fingerprints, signing checks, version codes, artifact retention, and retries. Production AABs target ARM64; development builds retain emulator architecture support. The tester programme is the Android release authority; standalone release APKs are not built or distributed.

## Testing releases

The workflow uses the configured testing publisher with `r0adkll/upload-google-play`. Tester lists and country selection are managed in Play Console. A successful submission does not guarantee immediate availability: verify Google's release lifecycle for each track before announcing that a build is published.

- [Gaute Play Console listing](https://play.google.com/console/u/0/developers/8955959901821829647/app/4974544692838693972/app-dashboard)
- Closed testing opt-in URL after activation: https://play.google.com/apps/testing/dev.stef.gaute

Copy the internal testing link from the Gaute listing after its first release.

Do not upload an already committed version code again. Promote the existing bundle when appropriate, or create a new release with a higher version code. Keep the existing application signing identity so installed users can upgrade.

## Play and Firebase setup

The app title is **Gaute**, the developer display name is **Gaute Apps**, and the website is `gaute.beer`. Firebase project `gaute-beer` contains Android registrations for `dev.stef.gaute` and `dev.stef.gaute.dev`. Build SDK configuration supplied through `GOOGLE_SERVICES_JSON` must include these two packages.

The current listing is already configured. For a new listing, complete these prerequisites before native publication:

1. Build the AAB using the GitHub workflow. An unchanged native fingerprint cannot create a new binary. Reuse the existing verified AAB for track administration.
2. Upload the first AAB manually to the Gaute listing, signed with the separate Play upload key. Play App Signing uses its generated app signing key; App Links trust only the current Google Play app signing certificate.
3. Complete the listing's store metadata, app access, privacy/data safety, content rating, audience and country settings. Review answers against the current app.
4. The testing publisher has app-specific read access and permissions to publish testing releases and manage testing tracks. Configure the internal and closed `alpha` tracks and their tester lists, then verify a manual release.
5. A native release always targets this listing through the guarded manual workflow. Upload success does not advance `/android-release`; the metadata refresh verifies Google's `PUBLISHED` lifecycle and the known bundle hash first. Pending review reuses the uploaded candidate rather than building duplicates.
6. Invite testers to the Gaute listing and satisfy the testing requirements shown in its Play Console dashboard before requesting production access.

The iOS bundle identifier is prepared in source; registering it in Apple Developer and creating its App Store Connect record still require active Apple Developer membership. Manual EAS builds use the `GOOGLE_SERVICES_JSON` file variable in production, preview and development. The Firebase project's FCM v1 credential is associated with both Android packages in EAS Credentials, and the Play publisher credential is associated with `dev.stef.gaute`. Push delivery still needs verification on a device running the production binary. Google Play uses its generated app signing key (`3B:F2:66:2D:66:76:7C:89:6B:E8:A3:EC:9E:05:AC:DA:03:AB:C8:78:40:D2:E5:3D:34:81:A8:87:F9:8D:98:1D`); App Links trust that Play certificate only; retired standalone signing identities are not supported.

## Manual builds and production

Production Android build/submission uses the guarded manual workflow. Direct npm Play build/submit commands have been removed. Use the existing verified AAB for unchanged-runtime track setup or promotion; use EAS for development clients and separate iOS operations.

Keep store descriptions, app-access instructions, graphics, and screenshots under `store/google-play/` current. Review the selected track and submitted artifact before a manual production publication. Store metadata updates and tester administration are separate from ordinary application deployments.

The EAS `production` profile uses remote credentials containing the separate Play upload key. Private development APK profiles use the ignored local `credentials.json` and existing development/recovery keystore. Follow [Expo's credentials setup](https://docs.expo.dev/app-signing/local-credentials/); preserve each signing identity and keep private signing files outside Git. The Play upload certificate is not the certificate of the APKs that Google delivers.
