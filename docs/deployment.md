# GitHub deployment

The private repository is `CyberStefNef/gaute`. `.github/workflows/ci.yml` validates pull requests. Every push to `main` deploys the website/API and signed Android and iOS OTA updates. APK and Google Play binaries for `dev.stef.gaute` require a manual workflow run with `build_native=true` and an Android native fingerprint different from the last successfully published binary. The checkbox defaults to false. Main pushes never publish native binaries, and manual runs cannot force a rebuild of an unchanged runtime. iOS store builds are manual; compatible JavaScript and asset updates use OTA.

Static checks and unit tests run alongside web/OTA generation on separate GitHub runners. Deployment waits for both jobs to pass. A newer push cancels superseded validation and artifact generation; manual releases have independent validation groups. Web/OTA deployment completes independently of the expensive native job. New main pushes can deploy while an earlier native build runs. Server activation is serialized briefly, with version guards that prevent an older queued run from replacing a newer release. Native builds serialize separately and recheck the published fingerprint after waiting, avoiding a duplicate build if a preceding run has just published the same runtime.

The production deployment is complete when the `deploy` job passes; the overall workflow can continue compiling or submitting a required native release. Main pushes always skip native compilation. A changed fingerprint is reported for review; inspect whether it represents an actual Android native change before requesting a binary. Heavy release builds run on GitHub, rather than the maintainer's PC.

`/android-release` reports the runtime and version code from the record beside the currently downloadable APK, with caching disabled. Android checks this on launch, eligible foreground returns, and manual update checks. A newer binary with a different runtime offers Google Play and website download choices; a compatible OTA remains an in-app restart. An unavailable release check cannot produce an “Up to date” result.

## Actions used

Pull requests also run `.github/workflows/native-compatibility.yml` with read-only permissions and no signing/deployment credentials. It fingerprints both platforms on the proposed merge and its first parent, reinstalling each revision's own dependencies. Changed native inputs produce an advisory warning and a job summary before merging. Batch those changes with a store release to avoid leaving subsequent OTA updates targeting a runtime that users do not have. An unchanged comparison only confirms compatibility with the target branch; the released-runtime checks still determine compatibility with installed binaries.

- `actions/checkout`, `actions/setup-node`, `actions/setup-java`: checkout and toolchains.
- `android-actions/setup-android`: Android SDK 37 and build tools.
- `jlumbroso/free-disk-space`: removes unused .NET/Haskell installations from the temporary build runner; Android, preinstalled runtimes, and swap are retained.
- `gradle/actions/setup-gradle`: wrapper validation and Gradle setup.
- `actions/cache`: rolling Gradle dependency and task-output snapshots, with a new key per source commit.
- `Mozilla-Actions/sccache-action`: compiler-output caching for C/C++ through GitHub's cache backend.
- `ilharp/sign-android-release`: signs the website APK with its existing Android identity and the AAB with a separate Play upload key.
- `actions/upload-artifact`, `actions/download-artifact`: web/OTA, signed APK, and Play bundle artifacts retained separately for 14 days.
- `appleboy/scp-action`: transfer to a new immutable server release directory.
- `appleboy/ssh-action`: execute the existing application activation hook.
- `r0adkll/upload-google-play`: when `PLAY_TESTING_ENABLED=true`, uploads the signed AAB once and assigns it to both `internal` and `alpha`, sending changes for Google's review. It does not target production.

All actions are pinned to full commit hashes. Dependabot proposes updates. There is no custom SSH transport, installer framework, or alternative hosting provider. The small activation hooks in `scripts/deploy/` handle the server-specific systemd service, atomic web/APK pointers, health checks, and rollback. Expo's installed `expo-updates runtimeversion:resolve` CLI supplies the native fingerprint; there is no filename-based native-change heuristic or custom build service. `scripts/publish-update.ts` generates the signed Expo protocol manifest required by the installed apps; transfer is handled by the SCP action.

## Repository configuration

Actions requires these repository secrets:

| Secret                         | Value                                                           |
| ------------------------------ | --------------------------------------------------------------- |
| `ANDROID_SIGNING_KEY`          | Base64 of the existing Android keystore                         |
| `ANDROID_KEY_ALIAS`            | Existing keystore alias                                         |
| `ANDROID_KEYSTORE_PASSWORD`    | Keystore password                                               |
| `ANDROID_KEY_PASSWORD`         | Key password                                                    |
| `UPDATE_SIGNING_KEY`           | PEM private key matching `certificates/update-certificate.pem`  |
| `GOOGLE_SERVICES_JSON`         | Firebase Android SDK JSON including `dev.stef.gaute`            |
| `PLAY_SERVICE_ACCOUNT_JSON`    | Testing publisher JSON key with access to the new Gaute listing |
| `DEPLOY_HOST`                  | Existing server hostname/IP                                     |
| `DEPLOY_USER`                  | Server release account                                          |
| `DEPLOY_SSH_KEY`               | Dedicated GitHub Actions SSH private key                        |
| `DEPLOY_HOST_FINGERPRINT`      | Verified SSH host SHA-256 fingerprint                           |
| `CONVEX_SELF_HOSTED_ADMIN_KEY` | Administrative key for the self-hosted Convex deployment        |

Play bundle signing also requires `PLAY_UPLOAD_SIGNING_KEY` (base64 upload keystore), `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEYSTORE_PASSWORD`, and `PLAY_UPLOAD_KEY_PASSWORD`. These are separate from the delivered APK signing key: Google rejects an upload key that is already used to sign APKs delivered to users. The same upload key is held in EAS remote credentials for `dev.stef.gaute`.

Repository variables:

- `ANDROID_CERT_SHA256`: website APK certificate digest without colons; the workflow checks the signed APK against it.
- `PLAY_UPLOAD_CERT_SHA256`: Play upload certificate digest without colons; the workflow checks the signed AAB against it. Google Play re-signs delivered APKs with its own app signing key.
- `PUBLIC_PRIVACY_EMAIL`: optional public contact included in the release.
- `GAUTE_APPLE_TEAM_ID`: public Apple Developer team ID, also configured in EAS production, for iPhone invitation links.
- `GAUTE_IOS_RELEASED_RUNTIME`: verified native runtime from the latest signed iOS store build, used to report OTA compatibility.
- `PLAY_TESTING_ENABLED`: set to `true` only after the `dev.stef.gaute` listing, first manual upload, testing tracks and publisher permissions are ready. While unset, native builds and website APK deployment continue but Play submission is skipped. See [Play and Firebase setup](google-play-release.md#play-and-firebase-setup).

The `production` GitHub environment records web/API deployment; `play-testing` records native testing releases. Deployments run only for `refs/heads/main`; pull requests do not receive signing/deployment credentials. Activation jobs are not cancelled halfway through their pointer swaps.

## What a main push does

1. Installs from the npm lockfile, then runs Oxlint, Oxfmt check, TypeScript, and all unit tests.
2. Resolves the Android native runtime using the installed Expo SDK's fingerprint policy, with the production configuration. A stable relative Firebase configuration path avoids runner-specific fingerprint changes. Store version counters, npm command definitions, and `.gitignore` text are excluded; native dependencies, config/plugins, signing certificate, and native assets remain inputs. Native setup belongs in config plugins, whose contents are fingerprinted. Generated Android/iOS projects are excluded because this project uses CNG. The balanced fingerprint preset is used; explicit native inputs remain protected: `fingerprint.config.js` includes them through Expo's supported `extraSources` option.
3. Reads `/opt/gaute/native-current/native-release.json` through the standard SSH action. A different runtime is reported for review, without scheduling a native release on a push. Missing or malformed publication metadata fails the decision instead of implicitly bootstrapping a binary. The record exists only after APK activation and, when Play uploads are enabled, successful Play submission; a failed release therefore remains eligible for retry.
4. Exports Android, iOS and web together through Expo's multi-platform export, starting Metro once with two workers and one clean transform cache. Native files listed in Expo's metadata move to `dist-update` before the web service worker is prepared, keeping native bundles out of the web/PWA payload. Each platform gets its own resolved runtime and signed manifest, with the native theme-style guard and the existing trusted update key. Android manifests remain at `updates/runtimes/`; iOS manifests use `updates/ios/runtimes/`. Content-addressed assets are shared. The server checks the requested platform and runtime against the signed manifest metadata before returning it.
5. Builds the standalone Node server and website, includes the signed update, and writes `SHA256SUMS`. The APK is independent and is not copied into every web artifact.
6. Tests the compiled server against an isolated Convex service, uploads the web artifact, and transfers it using the standard SCP action.
7. Deploys Convex functions through the official CLI while preserving the independently published venue index. Verifies release checksums, preserves the application/environment/update pointers, switches `/opt/gaute/current`, restarts `gaute.service`, and checks local health. Activation failure restores the previous application and manifests. Convex data is backed up separately by the daily export timer.
8. Copies content-addressed OTA assets before atomically replacing that runtime's manifest. Older runtime manifests remain available. Public health and APK download are checked; a JavaScript-only release leaves the current APK and Play tracks unchanged.

Play testing build 1051 (`dev.stef.gaute`, runtime `0ac4c5310e30e8ff161253299ab56c63f72c8b1e`) receives current JavaScript through an audited OTA bridge while the published Android runtime remains `80c36f6e4ba8009c610a7c345960b9320d5a4615`. The compatibility record in `scripts/deploy/android-runtime-compatibility.mjs` identifies both source builds and APK hashes: their 32 ARM64 native libraries and update trust certificate match. Every ordinary OTA publication signs a fresh manifest for each approved runtime using the same verified bundle/assets; deployment validates the declarations and installs/restores these manifests under its existing lock. A signed compatibility marker prevents an unnecessary binary-upgrade prompt. This does not extend to older packages, SDK57, iOS, or a future native fingerprint. Audit native APIs and test the actual installed binary before adding another record; keep binary releases separate from server-only city/data publication.

When a reviewed native change requires a release, an explicit manual workflow run with `build_native=true` starts a separate job that generates Android from Expo configuration and builds using Java 17 and Gradle with the standard build cache, 4 GiB heap, and 1 GiB metaspace. Both production APK and Play AAB target ARM64; development builds retain emulator architecture support. One Gradle invocation builds both outputs, sharing compilation, JavaScript bundling, and R8 work. Gradle state is restored from the latest compatible cache prefix and saved under the current commit, avoiding a permanently stale exact cache hit. Sccache separately reuses C/C++ compilation outputs through CMake's supported compiler-launcher environment variables. Gradle timing reports and fingerprint sources are retained as `gaute-native-timings-RUN` artifacts; compiler cache statistics appear in the action logs.

The native job verifies its freshly resolved input fingerprint against the web job, then passes it to Expo's build resource generator using `EXPO_UPDATES_FINGERPRINT_OVERRIDE` and `EXPO_UPDATES_WORKFLOW_OVERRIDE`, matching [EAS Build's own Android builder](https://github.com/expo/eas-cli/blob/main/packages/build-tools/src/builders/android.ts). This preserves the verified input identity when Gradle rewrites a dependency's manifest during compilation. Both signed archives are checked for that embedded runtime. The APK certificate is checked against `ANDROID_CERT_SHA256`, and the AAB against the distinct `PLAY_UPLOAD_CERT_SHA256`. The version code is `1000 + github.run_number`; reruns keep the same version.

When `PLAY_TESTING_ENABLED=true`, the signed AAB and R8 mapping are submitted to the Gaute listing's `internal` and closed `alpha` tracks through `r0adkll/upload-google-play`. After successful submission, or with Play uploads disabled, the signed APK and native publication metadata are staged under `/opt/gaute/native-releases/github-RUN-ATTEMPT-COMMIT/`, checksummed, and activated by atomically switching `/opt/gaute/native-current`. A compatible signed OTA must already be available. The installer also retains the current APK when the candidate has the same native runtime, even if its version code is higher. Native activation never switches the website or rewinds its newer OTA manifest. Google's review can remain pending after a successful submission. Production Play publication remains manual.

`GAUTE_WEB_DIR=/opt/gaute/current/web` and `GAUTE_APK_FILE=/opt/gaute/native-current/gaute.apk` select independent releases. Convex storage and the independently curated catalogue remain outside release directories. Application rollback does not restore Convex functions or data; restore a Convex export only as a separate recovery operation.

Signed updates are selected by native fingerprint. Older `gaute-native-*` installs keep their existing compatible manifests until users install a current APK or Play update. A changed fingerprint produces a review warning; native binary publication requires an explicit manual request after confirming an actual native change. Never send incompatible JavaScript to an older native runtime.

## Device OTA recovery

Restoring a server deployment does not force an installed app to choose an older cached OTA. For an incompatible or faulty OTA within a supported native runtime, prepare a signed instruction that returns that runtime to its embedded bundle:

```sh
npm run update:rollback -- --platform ios --runtime <installed-native-runtime>
```

Set `GAUTE_UPDATE_KEY` to the same private-key file used for publishing. The command verifies it against the trusted certificate and writes `updates/ios/rollbacks/<runtime>.json`; Android uses `updates/rollbacks/<runtime>.json`. It does not upload or activate anything. Use the installed binary's runtime, not a newly generated incompatible fingerprint. Prepare each affected platform/runtime separately, with a synchronized clock after the faulty update was published.

On the update server, stage the resulting file outside the served directories, then atomically install it as `/var/lib/gaute/updates/ios/rollbacks/<runtime>.json` (or `/var/lib/gaute/updates/rollbacks/<runtime>.json` for Android), holding `/var/lib/gaute/deploy.lock`. Create the platform's `rollbacks` directory, install into a temporary filename in that directory, and rename it to the final name before releasing the lock. These explicit recovery overrides take precedence over ordinary runtime manifests and survive normal deployments. No service restart is necessary. Confirm `/updates` with the affected `expo-platform`, `expo-runtime-version`, and `Accept: multipart/mixed` headers returns the signed `rollBackToEmbedded` directive. Wrong platforms/runtimes cannot receive that instruction.

Expo processes the directive on launch. The foreground and Settings checks also fetch it even though Expo reports `isAvailable=false` and `isNew=false`. The app offers its existing restart action; both normal updates and rollbacks save pending local/group writes before reloading. Failed writes leave the app running for retry. Native startup recovery still operates if JavaScript cannot start. This cannot repair a broken native binary or an unusable embedded bundle.

To resume OTA delivery, publish a fixed compatible update with a fresh ID and a creation time later than the rollback directive. Verify the fixed manifest/assets, then remove only the affected runtime's recovery override under the deployment lock. Previously rolled-back devices can then select the newer fixed update. Do not remove the override while the faulty manifest is still being served. Test download, restart, embedded launch, offline data and subsequent fixed-update delivery on a release-mode device for each platform before relying on this operationally.

## Group safety and deletion

Group safety accepts private content reports, filters shared text and lets members block each other. Blocking filters the server projection and prevents group invitations and push alerts between the two identities. Managers can suspend a membership for everyone. Guest identities do not identify a real person across devices: someone with an invite can create another identity. Keep invitations private and review repeated abuse manually.

The operator must review reports daily and act promptly on abusive content; shipping the reporting form does not provide human moderation by itself. With the usual self-hosted Convex environment configured, run `npx convex run moderation:pending '{}'` to list the oldest open reports. Use the reported `groupId` to inspect the relevant group records in the protected Convex dashboard. These reports include private user text: do not paste them into public issues or logs. Resolve a report with `npx convex run moderation:resolve '{"reportId":"REPORT_ID","resolution":"suspend"}'` for a member, `remove` for an item or route, or `dismiss` after review. Group-wide reports require inspecting the context and reporting/actioning a specific offending member or item. Only the internal functions can resolve reports; the public API cannot impersonate the operator. A daily cron expires resolved reports within 90 days after resolution.

The Account screen offers deletion of a saved group membership or every membership saved on that device. Group safety also offers deletion of the current membership. Deletion is authenticated by the private member credential, commits atomically, and removes the member's linked data, authored items/routes, notes, votes, counters, subscriptions, pending push jobs and related reports. Deleting the manager transfers management to the next active member and revokes the old admin credential. Deleting the last membership deletes the group. Check that deletion requests are reapplied before bringing a backup restoration online. Previously delivered notifications or copies on other devices cannot be recalled.

## iOS preparation

Both platforms use the embedded store bundle on first launch or when no compatible cached update is available. Expo checks for signed updates on launch; the app rechecks after returning to the foreground after five minutes and provides a manual check. Restart buttons persist the current plan and shared offline edits before switching bundles. Development launchers do not call production update APIs.

The native fingerprint includes the app's major version so a future major release cannot silently update an older store binary. Compute releases and fingerprints on the pinned Linux/Node/npm CI environment and keep native build variables identical in EAS and CI. After the first signed iOS store build, set repository variable `GAUTE_IOS_RELEASED_RUNTIME` to that build's verified runtime. CI reports compatible iOS OTAs and warns when the current runtime needs a new store binary; it never silently changes the old runtime or submits an iOS binary. Main pushes can prepare updates before an iOS binary exists, but those bundles cannot reach a device until its matching store build is installed. The same rule applies to native module, entitlement or permission changes; compatible JavaScript fixes and assets need no new binary. App Store review rules still apply to OTA-delivered behavior.

The bundle identifier is `dev.stef.gaute`. Production builds declare `applinks:gaute.beer`. After enrollment, set public `GAUTE_APPLE_TEAM_ID` in the EAS production environment and the same GitHub repository variable for website builds. `prepare-web.ts` generates `/.well-known/apple-app-site-association`; the server serves it as JSON at both that path and `/apple-app-site-association`, without redirects. If the signed app's application identifier prefix differs from its team ID, also set the website build variable `GAUTE_APPLE_APP_ID_PREFIX` to that real prefix. Until a real team ID is supplied the association list is empty. Custom-scheme opening, QR and pasted invitations remain available. Verify the deployed AASA, Apple CDN response, and signed app entitlement against the app's actual application identifier before testing a cold and warm iPhone invitation. See [Apple associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains).

Run `npx eas-cli@latest build --platform ios --profile ios-simulator` to create a simulator build without paid Apple membership. Running it locally requires macOS/Xcode; browser services such as Appetize can run the cloud-built `.app` archive without a local Mac. EAS archives must include `scripts/apple-app-links.cjs` (imported by app configuration) and `scripts/prepare-map-worker.mjs` (run by npm postinstall). On 20 October 2026, the simulator build passed native compilation and ran in Appetize on iPhone 14 Pro/iOS 17.2: map/prices, venue search, adding a personal-plan venue and incrementing its counter worked. See ignored `output/play-review/ios-simulator-receipt.json` for build and session evidence. Check account allowances before creating another build/session and close streams after testing.

Build the store binary with `npx eas-cli@latest build --platform ios --profile production` after membership activation. Verify iPhone/iPad maps, route planning, invitation links/QR, permission denial, blocking/reporting/deletion, offline startup and APNs notification credentials on real devices. Inspect the resulting privacy manifests and required-reason API declarations. Prepare genuine iOS screenshots, accurate Apple privacy labels and alcohol age-rating answers, export-compliance answers, and a working reviewer group invite. Apple approval and the final assigned age rating remain Apple's decisions.

Group credentials use SecureStore's `WHEN_UNLOCKED` accessibility: foreground-only access, with migration through encrypted device backups. Missing Keychain items during restoration no longer prevent a fresh join. SQLite retains the unavailable membership's snapshot and pending operations under `unavailableGroupState`, while the last displayed plan stays available locally. Those operations are never submitted under a replacement membership. In-app profile/group-data deletion also clears the local recovery records. A locked Keychain or a failed preservation write remains an error rather than being treated as missing credentials. See [Expo SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/).

Offline map downloads remain in Documents so the system cannot purge an intentionally downloaded city. The local `modules/gaute-offline-storage` Expo module applies Apple's `isExcludedFromBackup` resource value to the `offline-maps` directory before loading or downloading files; plans and other Documents data retain their normal backup policy. This module requires a new native binary. Its native source is an explicit fingerprint input, so older binaries cannot receive updates that require it. See [Apple backup guidance](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup) and [Expo local module autolinking](https://docs.expo.dev/modules/autolinking/).

Location access remains foreground-only. Permission descriptions for Always access, motion and temporary precise access are removed through Expo configuration and the final permissions plugin. Approximate access remains sufficient for nearby browsing, where distances are marked approximate. A personal walking route requires a recent fix with at most 150 metres of reported uncertainty and a precise permission grant; otherwise the UI asks the person to choose a point or search. It does not escalate an approximate grant or share a GPS endpoint. See [Expo Location](https://docs.expo.dev/versions/v58.0.0/sdk/location/).

The app privacy manifest declares linked identifiers, shared user content, support reports, and the location revealed by voluntarily checking in at a particular venue, for app functionality only. This is separate from both tracking permission and Google's content-rating questions: a manual venue check-in may reveal a precise place under Apple's definition even without live GPS. `store/apple/privacy-details.json` prepares the corresponding App Store answers; review them against the exact release and provider practices before submitting. Production PostHog remains disabled. See [Apple privacy details](https://developer.apple.com/app-store/app-privacy-details/) and [Expo privacy manifests](https://docs.expo.dev/guides/apple-privacy/).

The export declaration sets `usesNonExemptEncryption: false` for the current system HTTPS/Keychain cryptography, update-signature verification and file-integrity hashes. Reassess it before adding content encryption or a library implementing non-exempt encryption. See [Expo's encryption declaration guidance](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/#exempting-encryption-prompt).

Do not add a fabricated privacy manifest to React Native's Hermes binary: its maintainer [confirmed Apple's listed Hermes is a different SDK](https://github.com/facebook/hermes/issues/1216). Keep Expo's compatible React Native/Hermes artifacts and validate the final distribution archive's applicable SDK manifests and signatures in App Store Connect. Signed OTA remains enabled; native changes require a new binary, and downloaded updates must respect [App Review rule 2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements). Runtime compatibility and cryptographic signatures do not authorize bypassing review for new functionality.

## Dependency maintenance

CI runs `expo install --check` with `EXPO_OFFLINE=1`, validating packages against the installed SDK’s `bundledNativeModules.json` after `npm ci`. This keeps the compatibility check tied to the locked native runtime. Online checks and Dependabot still identify newer SDK patches for a separate tested upgrade.

The application uses Expo 58, React Native 0.88, React 19.3, Tailwind 4 with Uniwind, and TypeScript 7. Run `npm ci` after dependency changes: its postinstall bundles MapLibre's official web worker into an ignored public asset, which Expo exports and the service worker caches. Browser and native maps share MapLibre styles. The Expo package check runs in CI; TypeScript and React DOM types are explicitly excluded because Expo's recommendations still target TypeScript 6 and React 19.2 types. Our typecheck uses TypeScript 7 and types matching React 19.3. The companion engine is an npm workspace with its own declared dependencies.

Expo 58's experimental Rust transformer remains disabled: its documented support excludes custom transform workers, and Uniwind installs one. Keep Expo's supported transformer until this combination is supported. SDK 58's prebuilt Android Expo core and balanced fingerprint preset apply without that experiment.

Dependabot groups Expo, React, and React Native updates to keep SDK upgrades together. GitHub vulnerability alerts and automatic security updates are enabled. The scoped `xcode` UUID override uses the patched 11.1.1 implementation; Expo prebuild and Xcode project ID generation are checked with it.

Two upstream advisories currently have no patched release: [braces nested-pattern exhaustion](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) in build globbing and [node-forge RSA verification](https://github.com/advisories/GHSA-86w9-cpqp-85rv) in Expo certificate tooling. Neither is used by the compiled Hono server; OTA signing uses Node's crypto API and the trusted certificate. Do not apply npm's suggested Expo 44 or expo-updates 0.11 downgrade. Keep reviewing upstream fixes through Dependabot.

## Release retention

Successful activations mark the release with `.activated` and record the preceding web/APK target in `/opt/gaute/web-previous` or `/opt/gaute/native-previous`. Cleanup retains the three most recent successful releases of each kind, plus the active and explicitly recorded previous targets even when an older release has been selected manually. Unmarked uploads have a 24-hour grace period. Old GitHub deployment rollback copies are removed only when their web release is discarded and the copy is at least 24 hours old.

The activation hook installs `gaute-release-cleanup.service` and its hourly timer. The service shares `deploy.lock` with activation, uses low CPU/I/O priority, and runs after successful activation as well as hourly. Its script is installed at `/opt/gaute/maintenance/prune-releases.mjs`, so rolling back to an older application does not remove the maintenance command. Cleanup validates the live pointers before deleting anything, ignores unknown directory names and symlinked release entries, and only removes obsolete GitHub release directories and their deployment rollback copies.

Shared OTA manifests/assets, Convex storage/exports, and curated catalogues are preserved. Published OTA assets remain available for installed clients; discarding an old release removes its duplicate artifact files without removing shared assets. Convex export retention continues to use the separate 14-day tmpfiles policy.

Preview the cleanup plan while holding the deployment lock:

```sh
sudo flock --wait 60 /var/lib/gaute/deploy.lock /usr/local/bin/node /opt/gaute/maintenance/prune-releases.mjs --dry-run
```

Run cleanup with `sudo systemctl start gaute-release-cleanup.service`; inspect results with `journalctl -u gaute-release-cleanup.service`. Never delete release directories solely by age without protecting the active and rollback pointers.

## Existing server prerequisites

The server already provides Node 24 at `/usr/local/bin/node`, `gaute.service`, the Caddy route, `/etc/gaute/gaute.env`, and persistent state under `/var/lib/gaute/`. The release account needs writable `/opt/gaute/releases`, `/opt/gaute/native-releases`, `/var/lib/gaute/backups`, `/var/lib/gaute/updates`, and `/var/lib/gaute/deploy.lock`, plus permission to switch `/opt/gaute/current` and `/opt/gaute/native-current`, preserve the environment file, and restart `gaute.service`.

The verified host fingerprint is pinned in the workflow. A dedicated restricted SSH key is authorized for Actions. Private signing/SSH material is stored in Actions secrets rather than the repository or release artifact.

## Manual operations

For an actual Android native change, review the fingerprint differences against the published binary, then run the workflow manually on `main` with **Build native** enabled. The checkbox defaults to false; an unchanged runtime still skips the native job:

```sh
gh workflow run ci.yml --repo CyberStefNef/gaute --ref main -f build_native=true
```

With `build_native=false` or omitted, a manual run deploys web/API and signed OTA only, even if the fingerprint changed. The serialized native job rechecks the current published runtime so two queued manual requests do not publish duplicate binaries. There is no force-rebuild override.

Inspect the Actions run and the server service logs after a failed deployment. Activation failures roll back automatically. To select a previous successful release, use its recorded immutable directory and corresponding environment/update backups under `/var/lib/gaute/backups/`, then restart the service. Application rollback does not roll back Convex functions or data. Deploy compatible Convex functions through the CLI separately; keep schema changes compatible with supported clients.

Release binaries build on GitHub Actions after reviewing an actual native change. Development builds can use EAS in the cloud. Reuse an existing signed artifact for track setup or promotion when the runtime is unchanged.

If a Play upload has already been committed, do not upload that version code again. Promote its existing bundle in Console when appropriate, or dispatch a new main workflow for a new version code. If web deployment alone failed, rerun its failed job to reuse its artifact. If Play succeeded but native activation failed, use the retained signed native artifact and its activation hook, or dispatch a new native release; do not rerun the committed Play upload.

For local signed-update preparation, set `GAUTE_UPDATE_KEY` to the external PEM file and run `npm run update:publish`. This only prepares files under ignored `updates/`; it does not upload them.

Before a manual Play build, use `npx eas-cli@latest build:version:set --platform android` to advance the EAS remote Android counter above the latest GitHub APK version code.

EAS remains available for development builds and explicit manual Google Play build/submission through the `dev:build` and `play:*` commands. These direct CLI commands are outside the CI publication guard: use release builds only after reviewing an actual native change, and select an existing artifact for unchanged-runtime track operations. Enabled testing submissions run only inside the explicitly requested, changed-runtime native job, using the GitHub-built AAB and standard Play upload action.

## Shared Convex backend

The pinned backend container uses `/var/lib/gaute/convex` and the Docker network shared with Caddy. Caddy sends `/api/*` to Convex, except `/api/catalogue`, which remains on Hono. HTTP actions use `/convex-http/*`. The application uses `https://gaute.beer` as its Convex deployment URL.

The serialized production job runs `npx convex deploy --yes` using the `CONVEX_SELF_HOSTED_ADMIN_KEY` GitHub secret before activating web/OTA. Function/schema deployments preserve the venue index and curated catalogue. The catalogue publisher owns both venue-index replacement and catalogue activation under the deployment lock; a code deployment must never re-import an earlier HTTP snapshot over a newer publication. First-time data provisioning uses the same catalogue publisher. Native build selection and Play testing submission require the explicit manual opt-in and changed-runtime checks described above.

## Publishing cities and venue data without an app release

Installed clients request `/api/catalogue?full=1&cities=all`. The response includes a complete `cities` array alongside `venues`; city discovery, currency, names, bounds and search aliases come from that packet. Add a city by publishing data, without changing an app city list, building an APK, or publishing OTA. Existing installs predating this protocol need the one-time compatible app update; their embedded explicit city allowlists cannot discover arbitrary future cities.

Keep reviewed catalogue files outside Git. Prepare one complete catalogue JSON containing all existing cities and venues plus the new city. Every city requires `id` (lowercase letters/digits separated by hyphens), `name`, `localName`, `country`, `countryCode`, supported `currency` (`NOK`, `SEK` or `DKK`), IANA `timeZone`, `center` (`latitude`, `longitude`) and geographic `bounds` (`[west,south,east,north]`). `aliases` is optional. Swedish licence evidence also requires the city's four-digit `municipalityCode`. Every venue must reference a city declared in that packet. Include the normal `fetchedAt`, `source`, `venues` and optional `beerTypes` fields. This is a full replacement: omitted venues are removed on refresh.

The release includes a standalone publisher. Validate and stage the file on the server first, without changing the live catalogue:

```sh
node /opt/gaute/current/scripts/publish-catalogue.mjs \
  --input /path/to/reviewed-catalogue.json \
  --store /var/lib/gaute/catalogues
```

The command validates metadata, venue references and price/evidence fields, then writes an immutable content-addressed directory containing `catalogue.json` and the corresponding `venues.json` Convex index. It prints the hash and per-city counts. Existing metadata-less six-city files are accepted and enriched in the prepared output; original files are never rewritten.

Before activating a new city, build its map archive and a new overview from the **staged upcoming catalogue**, then publish those immutable assets and their manifest through the independent map workflow. Building from the current live catalogue would omit the upcoming city. Set the workflow's `catalogue_url` to a staged catalogue/`{cities:[...]}` metadata URL, or prepare locally:

```sh
GAUTE_MAP_CATALOGUE=/path/to/reviewed-catalogue.json \
GAUTE_MAP_SOURCE=https://build.protomaps.com/YYYYMMDD.pmtiles \
GAUTE_MAP_VERSION=unique-new-version \
  npm run maps:prepare
```

Publish the generated `releases/<version>/` files before atomically replacing `/var/lib/gaute/maps/manifest.json`, as the map workflow does. Preparation records `cityBounds` from each actual PMTiles archive header. A new city or an enlargement of an existing city's bounds requires archives covering the upcoming rectangle, even when the city identifier stays the same. Venue/price corrections for existing cities reuse the current maps and need only the catalogue command below.

Publish the reviewed file while holding the existing deployment lock:

```sh
flock --wait 60 /var/lib/gaute/deploy.lock \
  node /opt/gaute/current/scripts/publish-catalogue.mjs \
  --input /path/to/reviewed-catalogue.json \
  --store /var/lib/gaute/catalogues \
  --activate /var/lib/gaute/data-current \
  --convex-env /etc/gaute/convex-deploy.env \
  --convex-cli /opt/gaute/convex-cli/node_modules/.bin/convex
```

Run as an account permitted to read the protected Convex environment and switch the data pointer. Activation validates the live `/maps/manifest.json` and requires an archive covering every city's upcoming bounds before importing or switching anything. Missing archives or insufficient `cityBounds` identify the affected cities and leave the current venue index/catalogue active. For legacy manifests without bounds metadata, only the original six cities' unchanged bootstrap rectangles are accepted; future cities and enlarged rectangles require explicit published bounds. PMTiles coordinate rounding permits at most 0.000001 degrees of tolerance. `--maps-manifest URL-or-path` supports a separately hosted manifest or local operational checks; production normally uses the live default. The publisher parses the protected environment literally, imports the new venue index with the official CLI, then atomically switches `/var/lib/gaute/data-current`. A failed validation/import leaves the active catalogue pointer unchanged. The running API detects the new immutable file; no service restart or code deployment is required. Verify the new city in `/api/catalogue?full=1&cities=all`, its filtered `cities=<id>` response and an already-running app's refreshed search. Retain the prior directory for rollback and use the same publisher to restore its matching catalogue/index together.

Venue discovery must not wait for a new app build or an individual map archive download after publication. The API's missing `cities` query deliberately retains the original four-city projection for older incompatible clients; new clients must use `cities=all`, rather than an embedded explicit list.

Venue direct-link HTML and `/sitemap.xml` are rendered from the same live catalogue, including city metadata, prices, names, additions and removals. These responses disable caching. A removed venue returns a non-indexable 404 instead of an obsolete built HTML page, including the older `.html` URL form. The Expo bundle/bootstrap template stays tied to the code release; data publication does not rebuild it. The service worker uses network-first navigation and keeps catalogue APIs/map manifests outside its shell cache, so server-only data does not require a service-worker/app update.

The server's protected `/etc/gaute/convex.env` contains the instance identity and root secret; `/etc/gaute/convex-deploy.env` contains local administrative CLI configuration. Neither belongs in Git or client environment variables. Install the pinned Compose definition at `/opt/gaute/convex/compose.yml` and start it with `docker compose -p gaute-convex -f /opt/gaute/convex/compose.yml up -d`. The backup service uses Convex CLI 1.47.0 installed under `/opt/gaute/convex-cli`.

The backend currently uses the Functional Source License with an Apache 2.0 future grant. The JavaScript SDK uses Apache 2.0. See upstream licenses when redistributing infrastructure.

## Downloadable map data

Map data is independent of application releases and remains outside Git, APKs, OTA assets, and web shell caches. The static `gaute-maps` service serves `/var/lib/gaute/maps` read-only through the managed Caddy `/maps/*` route. Install `scripts/deploy/maps.compose.yml` at `/opt/gaute/maps/compose.yml` and run `sudo docker compose -p gaute-maps -f /opt/gaute/maps/compose.yml up -d`. The service uses the existing Docker network and has bounded CPU/memory.

The manual **Publish downloadable maps** workflow uses the official Protomaps extraction binary, verifies its GitHub release digest, extracts configured city bounds, and publishes immutable versioned files before atomically replacing `manifest.json`. Its optional `catalogue_url` selects staged upcoming catalogue/city metadata for a new city; otherwise it reads the currently published catalogue. It reuses the existing deployment secrets and SCP/SSH actions. Run it on `main`; normal main pushes do not regenerate maps. Regional extraction avoids downloading or processing a full planet on the server or developer PC.

For local preparation, set `GAUTE_MAP_SOURCE` to a dated Protomaps v4 build URL, `GAUTE_MAP_VERSION` to a new immutable identifier, `GAUTE_MAP_CATALOGUE` to the staged upcoming catalogue path/URL for a new city, and optionally `PMTILES_BIN` to the official CLI path, then run `npm run maps:prepare`. `GAUTE_MAP_CITIES` also accepts a JSON city-array/metadata path or URL. Output defaults to ignored `data/maps`. Fonts, sprites, and their license notices are published and downloaded separately from application bundles. Do not replace the bytes behind an already-published versioned URL. Older installed maps remain usable while a replacement downloads.
