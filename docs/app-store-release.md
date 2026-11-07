# App Store release

Apple Developer team: `9Z6Y9X5J88`. Bundle identifier: `dev.stef.gaute`. App Store Connect app: [6824974588](https://appstoreconnect.apple.com/apps/6824974588/distribution).

The App Store name is exactly **Gaute**. Apple rejected the English (U.S.) name. The English (U.K.) localization accepted capitalized Gaute and is the final primary localization. Store text lives in `store/apple/en-GB/` and `store/apple/sv/`. The app interface remains English and Norwegian. Keep the listing name exactly **Gaute**.

Apple rejected adding Norwegian metadata because the name is reserved by another app in that localization; the in-app Norwegian interface remains available. Do not add a Norwegian listing with a different name without the owner's instruction.

The account's Free Apps Agreement is active, and the account holder declared non-trader status for this personal, non-commercial project. Pricing is free. The age questionnaire declares frequent alcohol references and guest user content, with an 18+ override. Privacy labels declare linked user identifiers, push identifiers, contacts (the in-app friend list), user content, support reports and voluntary venue check-ins and visits, solely for app functionality and without tracking. `store/apple/privacy-details.json` records the answers; update it, the labels and `public/privacy.html` together when data handling changes. Version release notes live in `store/apple/<locale>/release-notes.txt`.

## Signed build

The first successful store archive is version `0.1.0`, build `4`, [EAS build 91ef9526-a631-40d4-b07e-dce83ef8a47e](https://expo.dev/accounts/stefnef/projects/gaute/builds/91ef9526-a631-40d4-b07e-dce83ef8a47e). Its embedded runtime, read from the archive's `EXUpdates.bundle/fingerprint`, is `201704cda915da4aae6c04780783fa50ce2d727a`.

The archive targets iPhone and iPad, requires iOS 16.4+, includes 17 privacy manifests, and requests only camera and foreground location permissions. Its export declaration uses exempt system encryption. Signed updates use `https://gaute.beer/updates` and the existing trusted certificate.

Distribution signing and provisioning, the APNs key and the App Manager API key for submissions are configured in EAS remote credentials. Local backups are under ignored `credentials/apple/`; `credentials.json` and all private material must remain outside Git. OpenSSL exports intended for macOS Keychain use PKCS#12 legacy 3DES/SHA-1 packaging; the modern default package failed Keychain import. This is certificate-container compatibility, not a change to the app's cryptography.

`GAUTE_APPLE_TEAM_ID` is configured in EAS production and GitHub repository variables. `store/apple/ios-releases.json` records each submitted version's build number and native runtime, as reported by EAS. On every main push CI reads the live App Store version from Apple's public lookup and warns when the prepared iOS runtime no longer matches it, so an update would not reach installed iPhones. Deploy the matching backend, privacy page and generated Apple app association before requesting review. A subsequent native fingerprint change requires a new binary; it cannot be sent to this binary through OTA.

## Versions

`package.json` `version` is the single app version: `app.config.ts` gives it to
iOS (`CFBundleShortVersionString`) and Android (`versionName`), and the Play
release name reads it in CI. Build numbers stay separate (EAS remote iOS build
numbers; Android `versionCode = 1000 + run number`). Apple closes a version once
approved, so each App Store submission after approval needs a higher version.
Only the major version is a native fingerprint input, so minor and patch bumps
keep the OTA runtime. Version 0.2.0 is the social release; 0.1.0 build 4 was
the first approved build. 0.2.0 build 7 ([EAS build e1240cab](https://expo.dev/accounts/stefnef/projects/gaute/builds/e1240cab-91e6-4397-abc3-a835fecbc291),
runtime `130b1faa475892ebe79cf3197142a7adeacfbc6b`) was submitted for App Review
on 6 November 2026 with automatic release; build 6 was superseded before review
because it predates the friend/event invite app links.

## Release commands

```sh
npm run appstore:build
npm run appstore:submit -- --id <successful-build-id>
```

`appstore:submit` reads the build's version, build number and runtime from EAS, records them in `store/apple/ios-releases.json` and then runs EAS Submit. Commit the updated record with the release; nothing needs updating after Apple approves it.

The submission profile supplies the existing App Store app ID and team ID. Its initial app-creation name and language are unused because `ascAppId` selects the existing app; App Store Connect controls the final English (U.K.) primary localization. EAS Submit uploads to App Store Connect; it does not itself submit an app for App Review or make it public.

The first upload used Apple's [Build Upload API](https://developer.apple.com/documentation/appstoreconnectapi/build-uploads) with the same signed archive after canceling an EAS submission that remained queued. Apple accepted upload `1e0ee0e8-bf1e-4de1-b090-c2994d419e9b`; no second binary was built.

Use the exact successful build ID, verify Apple processing and the selected version/build, then complete the App Review submission in App Store Connect. Validate invitation links, APNs delivery, camera scanning and release OTA behavior on a physical device before relying on those paths. Cloud simulator screenshots and smoke checks cannot verify physical camera, APNs or universal-link association.

## OTA updates on iOS

App Store build 4 contains `expo-updates`, checks `https://gaute.beer/updates` on launch, and verifies manifests against the bundled update certificate. Its runtime is `201704cda915da4aae6c04780783fa50ce2d727a`. The server selects updates by platform and that exact native runtime; Android bundles and incompatible iOS runtimes are not delivered to it. OTA changes do not change the App Store version or build number.

Launch does not wait for the network (`EXUpdatesLaunchWaitMs=0`): the app opens its cached or embedded bundle while a compatible update downloads. A completed download runs on the next cold launch, or through the app's explicit restart action. Returning from the background can also trigger a throttled check. Restart actions save the user's plan first. Settings shows the running update ID, native build and runtime so a device test can distinguish downloading from actually launching an update.

Publish cities, venues and prices as catalogue data. Use compatible signed OTA updates for JavaScript bug fixes, copy, styling and maintenance of reviewed functionality. Native dependencies, permissions, entitlements and orientation configuration require a new App Store binary. Keep those native changes separate from routine OTA fixes: a changed fingerprint prepares a different runtime, while build 4 retains its last compatible update. Do not override a changed fingerprint to push incompatible code to an installed app.

The production configuration remains portrait-only to match build 4. Rotation support is deferred until a later native release, keeping routine JavaScript maintenance on the normal compatible OTA path.

Apple's [Developer Program License Agreement, APIs and Functionality](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/) permits downloaded interpreted code subject to restrictions, including preserving the advertised app purpose and platform security. [App Review Guideline 2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements) also restricts downloaded code that changes app functionality. Our release practice is to submit substantial new features or changes in app purpose through App Review, rather than use OTA to bypass review. See [Expo's update guidance](https://docs.expo.dev/eas-update/introduction/#frequently-asked-questions-faq).

The build 4 TestFlight and App Store installations use the same production update URL and runtime. They receive the same OTA stream; the TestFlight group is not an isolated OTA staging audience. Use local/export checks and an existing test device before a main push. Any future isolated staging stream needs explicit routing and a test build configured for it; the current server does not separate users by the manifest's `channel` label.

For device acceptance, install the released build on an iPhone, record its running update ID, download a newer compatible update, choose restart, and confirm the running ID changed while the native build stayed 4. Verify the saved plan, current catalogue and offline relaunch. Also test the supported iPad layouts. Server-side signature and asset checks do not establish that a device has launched an update.

iOS Settings currently checks OTA only; it does not discover a newer App Store binary. Native app updates are handled by the App Store. Before relying on an in-app native-upgrade prompt, add a separately verified App Store release check and store link; the Android Play availability check does not provide that functionality on iOS.
