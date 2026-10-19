# Google Play release

## Current testing release process

Google's API confirms **build 1012 is published to both internal and closed Alpha testers** as of 19 October 2026, 05:03 UTC. Production, tester configuration, and countries remain unchanged. The signed arm64 APK is live, and the Play bundle retains all four architectures. This release introduces fingerprint-based native compatibility; users on older `gaute-native-*` binaries need this APK or Play update before receiving future fingerprint-based OTAs. A newer web/API and signed OTA deployment completed in four minutes while this binary was compiling and remained active after APK publication. See [release evidence](../evidence/native-release-cadence-1012.json) and the [successful native workflow](https://github.com/CyberStefNef/gaute/actions/runs/39161443411).

Native compatibility changes on `main` and manual binary releases submit the signed GitHub-built AAB to both existing testing tracks, `internal` and closed `alpha`, after the matching website/API deployment succeeds. Routine JavaScript pushes deploy web/API and signed OTA without rebuilding or resubmitting binaries. The existing Gaute testing publisher is configured in GitHub Actions secrets. The Play bundle retains arm64, ARMv7, x86, and x86_64 support; the separate website APK stays arm64-only. Production Play releases remain manual. See [deployment](deployment.md) for the current workflow, secrets, version codes, and retry procedure.

The dated release records below describe earlier releases. A committed Play edit confirms submission, not publication: verify Google's release lifecycle before announcing that a new build is available to testers.

## Native notifications — code 16, Google Play testing release

Google confirms **build 16 is published to internal testers**. The same bundle is
submitted to the existing **closed Alpha track and is in Google review**; Alpha's
currently published build remains 14 until approval. Existing tester lists, countries
and production track are unchanged.

The uploaded `artifacts/gaute-0.1.0-16.aab` is the tested Firebase push build. Its
SHA-256 matches Play's bundle record. It includes group check-in and Come here push,
automatic opt-in after upgrading or joining a group, and remembered dismissal.
The standalone APK and signed updates remain available.

The dedicated `gaute-play-publisher@gaute-beer.iam.gserviceaccount.com` now has the
owner-granted Gaute testing permissions, and its private credential is assigned in
EAS. Future releases can use EAS Submit without a Play Console browser login. The
internal submission profile now completes its rollout instead of leaving a draft.
Use the exact tested EAS build ID; avoid re-uploading a version already in Play.
Promote the existing bundle when releasing that same version to another track.

[Internal testing](https://play.google.com/apps/internaltest/4701417266883682671) ·
[Closed Alpha](https://play.google.com/apps/testing/dev.stef.gautesbeercorner) ·
[Release evidence](../evidence/google-play-notifications-release.json)

## One-off member cleanup — 17 October 2026

The current groups were cleaned once at the user’s request, keeping the latest registration for each repeated name. Six redundant registrations across two groups were removed from visible membership and payment queues, including the unnamed Host placeholder. Totals and old authenticated access are preserved. Host labels are removed through the deployed web release and signed runtime-2/runtime-3 OTAs. No automatic merge-by-name policy was added. See [cleanup details](group-member-cleanup.md) and [evidence](../evidence/group-member-cleanup.json).

## Compatible runtime-2 OTA — 17 October 2026

While code 14 awaits closed Alpha review, the compatible JavaScript changes are also published to existing `gaute-native-2` installs. Signed update ID: `49d24009-cb08-4320-be65-dc19a52b98ca`. This includes round payments, beer counters, bars/invite wording, compact layouts and route/map/GPS changes. Existing binaries keep move buttons instead of long-press dragging, a system share sheet/selectable link instead of native Clipboard, and paste-invite instead of QR scanning. SQLite credentials are preserved; SecureStore migration remains exclusive to code 14. The runtime-3 APK and update response remain unchanged.

Preparation uses [prepare-runtime2-ota.mjs](../scripts/prepare-runtime2-ota.mjs), which snapshots source into ignored output, applies explicit compatibility overrides and rejects imports of unavailable native modules. The native-code-10 preflight passed cold launch, offline counters/reordering and a real paid-round action. The unmodified code-10 APK then downloaded and launched the signed OTA; its native update database recorded one successful launch and zero failures, and its existing shared group, next payer and round totals remained visible. Public manifest signature and all 32 downloaded asset hashes passed. See [OTA evidence](../evidence/runtime2-rounds-ota.json) for verification and rollback.

## Round payments and native tools — 17 October 2026, code 14

The signed [EAS build](https://expo.dev/accounts/stefnef/projects/gaute/builds/cedf5d7e-a5dc-4b2d-be31-edc5bc4ea4b9) is complete: public version **0.1.0**, Android code **14**, runtime **gaute-native-3**, same package and signing identity. The [standalone arm64 APK](https://gaute.beer/apk?v=0.1.0-14), web app and round-payment backend are live. The first round rotation is shuffled once, then repeats in that order; per-person totals and undo are shared with the group. Native invite scanning, clipboard, secure credential migration and long-press queue dragging are included.

Play confirms code 14 **available to internal testers**, published 17 October at 19:34 Console time. The closed Alpha release was submitted for review and is awaiting Google pre-checks/review; it is not yet confirmed available. Both releases use the same uploaded bundle and release ID 2. Existing tester lists and countries are unchanged. [Internal opt-in](https://play.google.com/apps/internaltest/4701417266883682671) · [Closed Alpha opt-in](https://play.google.com/apps/testing/dev.stef.gautesbeercorner).

Play reports **zero previously supported devices lost**. The AAB is 103,417,363 bytes; the public arm64 APK is 57,897,212 bytes. Full public download checksum, signatures, 16 KB native-library/ZIP alignment, emulator upgrade/offline migration and dragging, camera permission/preview, 56 focused client tests, 11 backend tests and 8 production API checks passed. Physical QR recognition remains untested. Three pre-existing catalogue test failures prevent claiming the complete suite passes. See [release evidence](../evidence/runtime3-rounds-release.json) for hashes, deployment paths and rollback. Code-10 metadata is retained in [release-10.json](../store/google-play/release-10.json); the dated sections below are historical.

## Standalone APK optimization — 17 October 2026

The website download now serves [Gaute 0.1.0, native code 11](https://gaute.beer/apk?v=0.1.0-11), an arm64 APK of 50,451,335 bytes signed with the existing app key. Local artifact: `artifacts/gaute-0.1.0-11-arm64.apk`; SHA256 `783bdae47e3ae69b337633b82c08e1a8cc815500d868c6b78411c75daee02cfa`. This replaces the public 166 MB code-10 APK. Play tracks and their uploaded code-10 bundle remain as recorded below; this publication changes only the standalone download. The [deployment record](../evidence/optimized-apk-release.json) records public verification and rollback. The optimized app fetches its catalogue from the server and caches it for offline use. Physical Pixel 10 crash resolution remains unconfirmed.

## Play Console progress — 17 October 2026

The public **developer name** is now saved as **Gaute Beer**, per the user’s latest preference. A fresh Console home-page load confirms the change. The public closed-test invitation also confirms Gaute Beer after reloading. The **app title remains Gaute**.

App creation is now unlocked. **Gaute** was created as a free app with English (United States) as the default language, package `dev.stef.gautesbeercorner`, and Console app ID `4974467927041887823`. [Open Gaute](https://play.google.com/console/u/0/developers/8955959901821829647/app/4974467927041887823/app-dashboard).

The existing app signing key was exported with Google’s PEPK tool, encrypted using the Console-provided public key, and imported into Play App Signing. The Console’s resulting app-link JSON showed the expected existing SHA256 fingerprint `86:9C:F9:8D:6A:A5:2B:49:C4:01:5C:73:78:26:00:45:0C:19:49:16:C9:19:72:79:25:DD:1E:FB:D5:7D:3D:F1`. The original keystore is retained outside the repository.

**Gaute 0.1.0 is published to the internal test track.** The Console confirms “Für interne Tester verfügbar” and “Veröffentlicht am 17. Okt. 13:41”. The existing uploaded bundle (artifact ID `4860241589330640679`, version code 10) was reused; no duplicate build or upload is needed. The internal opt-in URL is https://play.google.com/apps/internaltest/4701417266883682671.

**The closed Alpha release is approved and available to selected testers.** The Console confirms “Für ausgewählte Tester verfügbar” and “Veröffentlicht am 17. Okt. 14:11”, following submission of the release and 14 setup changes on 17 October 2026. Closed track ID: `4699214521728682440`, release ID: `1`. The opt-in URL is https://play.google.com/apps/testing/dev.stef.gautesbeercorner. This is closed testing; production access remains locked.

All app-content declarations are saved: privacy, unrestricted reviewer access, no ads or advertising ID, adult-only audience/minor restriction, IARC ratings, data safety, no government, finance or health features. The English listing is saved with the Gaute title, descriptions, icon, feature graphic and four actual Android screenshots. The icon and feature graphic are labeled as AI-assisted assets; the screenshots are actual captures. The test targets 37 selected countries, uses the **Gaute testers** email list with four authorized accounts, and receives feedback at the public support email. The browser was reopened under the existing signed-in profile; normal snapshots, asset selection and publication confirmation now work.

Google’s dashboard explicitly shows production access locked behind a closed test with at least 12 testers continuously opted in for 14 days. Four eligible accounts do not meet that requirement; list membership alone does not count as an opt-in. No recruitment post, community account, testing commitment, or paid service was created. The standalone APK and website remain publicly available.

### Free tester recruitment options

Checked on 17 October 2026. These are providers’ published offers, not independently verified delivery guarantees. Reciprocal testing requires real participation and useful feedback.

- [r/AndroidClosedTesting](https://www.reddit.com/r/AndroidClosedTesting/new/): developers post requests and offer to test one another’s apps. Coordinate participants and retention yourself.
- [Twelve Testers](https://twelvetesters.com/how-it-works): free app listings and mutual testing requests with private QA feedback. Requires an email-verified account and actual Play closed-test links.
- [Testers Community](https://www.testerscommunity.com/testers-community-app): free credit exchange. Testing three apps earns 60 credits for a Quick Apps listing; that listing does not promise sustained participation. Its optional free Pack system requires 100 credits and a group of 16 developers testing each other’s apps over 16 days, which is a substantial daily commitment. Paid services are separate and were not purchased.

Get the closed-test release and opt-in link working before posting. Ask for adult testers because Gaute concerns alcohol. Record actual opt-ins and feedback; a recruitment post or an APK download does not start or satisfy Google’s closed-test requirement. [Google’s current requirements](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).

The public app is **Gaute 0.1.0**. Android's separate internal version code is **10**. The signed production [EAS build](https://expo.dev/accounts/stefnef/projects/gaute/builds/83292204-1754-43d4-a3ca-db1d5195fb2a) finished successfully from the frozen source in ignored `output/gaute-0.1.0-source/`; its SHA256 manifest is `output/gaute-0.1.0-source-manifest.json`. Use this 0.1.0 release, rather than the earlier 1.1.3 preparation bundles.

- Play upload: `artifacts/gaute-0.1.0.aab`, SHA256 `7201aedaad4c19eecbbb4a8e284d17c1d707505c6e39f919fa6713791a18edf7`.
- Standalone release: `artifacts/gaute-0.1.0.apk`, derived from that same AAB and signed with the existing release key, SHA256 `f278c53fd119559ece07b4409aba6ac6e5abd2fce9259a842882e6776095e0e2`.
- Live development: `artifacts/gaute-0.1.0-dev.apk` ([EAS build](https://expo.dev/accounts/stefnef/projects/gaute/builds/b9b1c02f-c2d2-4467-a1f9-100db109fda5)). Install **Gaute Dev**, then run `npm start -- --lan`; Expo Go cannot load MapLibre. The development app has its own package, scheme and data and can coexist with the release. See [Android testing](android-testing.md).

Bundletool validation, AAB/APK signatures, the existing signer fingerprint, package `dev.stef.gautesbeercorner`, public version 0.1.0, native code 10 and target SDK 36 passed. The release is not debuggable and has no camera, microphone, overlay, background location or legacy external-storage permission. `MLRNCameraModule`, MapLibre and localization are included. All 52 packaged 64-bit native libraries passed 16 KB ELF alignment, and the APK passed ZIP alignment. Its signed OTA runtime is `gaute-native-2`.

The standalone APK is published at [gaute.beer/apk?v=0.1.0](https://gaute.beer/apk?v=0.1.0), through an APK-only release copied from the active web/server release; website code, catalogue and group data are retained. A full public download matched the tested APK byte count and SHA256.

The actual standalone APK passed Android 16 / API 36 x86_64 emulator checks: map tiles/price markers and pan, venue details, adding a beer, marking it complete, and retaining it through an offline cold launch. No ReactNativeJS or AndroidRuntime errors were recorded. The development APK separately passed live Metro map rendering and panning. Four actual 1080 × 1920 Android release screenshots are in [store/google-play/screenshots](../store/google-play/screenshots/). Reports and captures are in ignored `output/native-verification/`; artifact metadata is in [release.json](../store/google-play/release.json) and [development.json](../store/google-play/development.json).

Workspace lint, TypeScript and all 182 tests passed; Expo Doctor passed 21/21 checks. The frozen release also passed lint, TypeScript and a production Android/Hermes export. Native build sources are frozen so edits arriving from other work cannot change a build halfway through packaging.

The personal Google Play developer account has been created and Google confirmed the authorized US$25 registration payment. [Open the developer account](https://play.google.com/console/u/0/developers/8955959901821829647/app-list). App creation is now unlocked; Gaute 0.1.0 is published to internal testing, and its closed Alpha release and setup changes are approved and available to selected testers. See the dated progress section above. The privacy policy is live at [gaute.beer/privacy.html](https://gaute.beer/privacy.html), with the user-provided public support address.

## Account setup

Registration is complete using the user-selected German personal payments profile. The public and contact email addresses are verified, and the user-supplied contact number is saved in Google. The user explicitly authorized the agreements, age declaration and US$25 payment. No identity documents or private contact number are stored in this repository.

The user reports completing verification, and the Console now allows app creation. Earlier identity/address, real-device and contact-phone checks had blocked it. Recheck any current Console notices; do not repeat the paid registration.

1. Registration and payment are complete and app creation is unlocked. Gaute already exists; continue its setup rather than creating a second app.
2. The existing **Gaute** app uses default language **English (United States)**, type **App**, pricing **Free**. Use `stef.mue02@gmail.com` for the required public support address and `https://gaute.beer` for the website. Complete the Console's agreements as the account owner.
3. New personal accounts must run a **closed test with at least 12 testers opted in continuously for 14 days**, then apply for production access. An internal test does not satisfy this requirement. See [Google's testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).

## Build with the existing signing identity

```bash
npx eas-cli@latest login
npx eas-cli@latest init
npm run play:credentials
npm run lint
npm run typecheck
npm test
npm run play:build
```

`eas init` must link/create the real project and save its `extra.eas.projectId` in `app.config.ts`; no placeholder ID is supplied. Keep `extra.apiUrl`, the existing signed update URL, certificate and runtime intact. Do not run `eas update:configure`: Gaute serves its own signed updates.

`play:credentials` writes an ignored, owner-readable `credentials.json` referencing the existing external `pils-oslo` keystore. It refuses to overwrite an existing file. The defaults match `build:apk`; `PILS_KEYSTORE` and `PILS_STORE_PASSWORD` can override the file and password. EAS uploads the signing credentials for the requested build. Keep backups outside Git. The local signing config plugin skips its workstation-only Gradle setup when `GAUTE_EAS_BUILD=1`, allowing EAS to inject these credentials.

The normal Play build is now the GitHub-produced AAB; for production, promote an existing tested bundle in Play Console. GitHub allocates version codes as `1000 + github.run_number`; build 1006 is the latest confirmed internal release recorded above. The public version remains `0.1.0`. The manual EAS production profile is a separate build path with its own remote counter and automatic increments. If it is used, coordinate its counter with the GitHub sequence before building and uploading; never reuse an uploaded code or produce a lower upgrade version. `npx eas-cli@latest build:version:set --platform android --profile production` sets the EAS counter, but does not change GitHub's sequence.

The `.easignore` excludes private environment files, generated native projects, credentials and the large research archive. EAS regenerates Android from the app configuration. `preview` produces an installable APK with the same signing input; it is not a development client.

## Store listing and declarations

Listing text is in [store/google-play/en-US](../store/google-play/en-US/). The public privacy policy source is [public/privacy.html](../public/privacy.html); it must be reachable at `https://gaute.beer/privacy.html` before submitting. Settings links to the policy and support email.

The **512 × 512 PNG app icon** and **1024 × 500 feature graphic** are prepared in [store/google-play/graphics](../store/google-play/graphics/), derived from the existing Gaute icon and social card. Upload them alongside **at least two real Android screenshots**. Capture the actual release on a device or emulator, including the map, a venue and Tonight. Web screenshots do not prove native behavior. Follow [Google's asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en). The actual 0.1.0 Android captures are prepared in `store/google-play/screenshots/`.

Complete every current App content task in Console. Suggested factual inputs to review:

- Category: **Food & Drink**. Intended audience: **18 and over**. Answer the content rating questions accurately for beer/alcohol content and private user-created names, notes and ratings; Google assigns the rating.
- Free app, no ads, no in-app purchases, no alcohol ordering or delivery. No login is needed for browsing or personal plans. Shared groups use invite links and pseudonymous membership identities; explain how reviewers create a group and test the invite flow.
- Foreground location is optional. No background location permission or background tracking. Map requests reveal the viewed area; walking services receive route coordinates, including a GPS start when chosen; place search sends the typed query to Photon. Do not claim location never leaves the device.
- Shared group names, IDs, notes, ratings, check-ins and saved routes are transmitted to Gaute. Review the relevant **Name**, **User IDs**, **Other user-generated content**, **Precise location** and **App interactions** categories against Google's definitions and the final binary. Network providers see IP/request data. Evaluate collection, sharing, optionality, purposes and ephemeral handling separately for each data flow; do not mark “no data collected” merely because there is no login.
- Cloud analytics is disabled in the Play build profile. If enabled in a future release or OTA, reassess Data safety and the policy before publication. Never declare analytics absent while distributing an analytics-enabled update to the same listing.
- Shared data currently has no automatic expiry. Visible removals and leaving groups are not complete server deletion. Users can request deletion through the public policy contact. Review Google's account-deletion questions against the actual anonymous membership flow rather than assuming “no login” exempts it.
- HTTPS is used for network services. Do not claim client encryption provides end-to-end encryption for shared groups.

These are source-based preparation notes, not a completed or submitted Data safety form. Review the actual Console questions with [Google's Data safety guidance](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) and [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).

## Upload and testing

For the first release, downloading the EAS `.aab` and uploading it in Play Console makes it possible to finish Play App Signing and setup interactively. If existing sideloaded installations must upgrade directly to the Play version, use the existing signing key as the **app signing key** through Google's supported enrollment process; accepting a different Google-generated app signing key changes the installed signing identity. The existing key can still be used as an upload key. See [Play App Signing](https://developer.android.com/studio/publish/app-signing#app-signing-google-play).

For EAS Submit, create a Google service account with appropriate release access to this specific app and assign its key through:

```bash
npx eas-cli@latest credentials --platform android
```

Select the production build profile, then **Google Service Account → Manage your Google Service Account Key for Play Store Submissions**. Store the key through EAS; do not commit it. See [Expo's current Android submission guide](https://docs.expo.dev/submit/android/).

```bash
# Choose the exact finished build when prompted.
npm run play:submit:internal
# After app setup, use the closed testing track and add real testers in Console.
npm run play:submit:closed
```

`internal` uploads and rolls out the verified build to internal testing. `closed` uses the default `alpha` closed track; create/configure it in Console. Add tester email lists or a Google Group, send the opt-in link to intended adult testers, and track real feedback. No testers are recruited automatically.

Run the native smoke tests in [android-testing.md](android-testing.md), including map rendering, location grant/denial, persistence, shared groups and offline behavior. Check Play's pre-launch report. Complete the listing, contact, privacy, Data safety, content rating and country availability tasks. After the testing requirement and production-access approval, promote the tested release in Console, or submit an eligible build with:

```bash
npm run play:submit
```

`play:submit` requests a completed production release; Google may hold it for review or outstanding account/setup requirements. Upload success is not evidence that the app is publicly available. Verify the live listing before announcing publication.
