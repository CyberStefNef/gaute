# GitHub deployment

The private repository is `CyberStefNef/gaute`. `.github/workflows/ci.yml` validates pull requests and automatically deploys pushes to `main`, including Google Play's existing internal and closed Alpha testing tracks. The workflow can also be dispatched manually on `main`. Validation, signed build, server deployment, and Play testing are separate jobs; rerunning a failed deployment reuses its verified signed artifact. Google Play production publication remains a separate manual operation.

## Actions used

- `actions/checkout`, `actions/setup-node`, `actions/setup-java`: checkout and toolchains.
- `android-actions/setup-android`: Android SDK 36 and build tools.
- `jlumbroso/free-disk-space`: removes unused .NET/Haskell installations from the temporary build runner; Android, preinstalled runtimes, and swap are retained.
- `gradle/actions/setup-gradle`: wrapper validation and the basic GitHub-backed dependency cache.
- `ilharp/sign-android-release`: signing with the existing Android identity.
- `actions/upload-artifact`, `actions/download-artifact`: complete signed release retained for 14 days and handed to the deployment job.
- `appleboy/scp-action`: transfer to a new immutable server release directory.
- `appleboy/ssh-action`: execute the existing application activation hook.
- `r0adkll/upload-google-play`: uploads the signed AAB once and assigns it to both `internal` and `alpha`, sending changes for Google's review. It does not target production.

All actions are pinned to full commit hashes. Dependabot proposes updates. There is no custom SSH transport, installer framework, or alternative hosting provider. The small activation hook in `scripts/deploy/install-release.sh` handles the server-specific systemd service, atomic symlink, health check, and rollback. `scripts/publish-update.ts` generates the signed Expo protocol manifest required by the installed apps; transfer is handled by the SCP action.

## Repository configuration

Actions requires these repository secrets:

| Secret                      | Value                                                          |
| --------------------------- | -------------------------------------------------------------- |
| `ANDROID_SIGNING_KEY`       | Base64 of the existing Android keystore                        |
| `ANDROID_KEY_ALIAS`         | Existing keystore alias                                        |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password                                              |
| `ANDROID_KEY_PASSWORD`      | Key password                                                   |
| `UPDATE_SIGNING_KEY`        | PEM private key matching `certificates/update-certificate.pem` |
| `GOOGLE_SERVICES_JSON`      | Firebase Android SDK configuration JSON                        |
| `PLAY_SERVICE_ACCOUNT_JSON` | Existing Gaute testing publisher service-account JSON key      |
| `DEPLOY_HOST`               | Existing server hostname/IP                                    |
| `DEPLOY_USER`               | Server release account                                         |
| `DEPLOY_SSH_KEY`            | Dedicated GitHub Actions SSH private key                       |
| `DEPLOY_HOST_FINGERPRINT`   | Verified SSH host SHA-256 fingerprint                          |

Repository variables:

- `ANDROID_CERT_SHA256`: Android certificate digest without colons; the workflow checks the signed APK against it.
- `PUBLIC_PRIVACY_EMAIL`: optional public contact included in the release.

The `production` GitHub environment is used for server deployment status; `play-testing` records Play submissions. Deployments run only for `refs/heads/main`; pull requests do not receive signing/deployment credentials. Main runs serialize and are not cancelled halfway through activation.

## What a main push does

1. Installs from the npm lockfile, then runs Oxlint, Oxfmt check, TypeScript, and all unit tests.
2. Generates Android from Expo configuration and builds with Java 17 and Gradle, with a 4 GiB heap, 1 GiB metaspace, and the standard build cache enabled. Builds the small standalone APK for arm64 and the Play AAB for arm64, ARMv7, x86, and x86_64, preserving the previous Play bundle's architectures. CI sets `GAUTE_EXTERNAL_SIGNING=1` so the generated release archives are unsigned; the signing action signs both with the existing Android key, and the workflow verifies both certificates.
3. Uses Android version code `1000 + github.run_number`, so successive workflow builds can upgrade installed APKs. A rerun retains its version code.
4. Prepares an update signed by the existing update key for `runtimeVersion` in `app.config.ts`.
5. Builds a standalone Node server and website, adds the APK/update, and writes `SHA256SUMS`.
6. Exercises the compiled server against an isolated temporary SQLite database.
7. Uploads to `/opt/gaute/releases/github-RUN-ATTEMPT-COMMIT/` using the SCP action.
8. Verifies checksums and backs up the live queue database. Saves the previous application/configuration/update pointers, switches `/opt/gaute/current`, restarts `gaute.service`, and checks local health. Failure restores the previous application and manifests.
9. Copies content-addressed update assets before atomically replacing the current runtime manifest. Older runtime manifests and assets remain available.
10. Checks public health and APK download. The APK is hosted by the existing server; the signed server/Play artifacts are also retained in Actions for 14 days. No additional GitHub Release or tag is required.
11. Downloads the separately preserved Play bundle and R8 mapping, then submits the bundle to the existing `internal` and closed `alpha` tracks. Tester lists, countries, store declarations, and production are not changed. Submission can succeed while Google's review is still pending; check the track's published lifecycle state before claiming testers can download it.

`GAUTE_WEB_DIR` and `GAUTE_APK_FILE` select the active release's `web/` and `gaute.apk`. Other service configuration is preserved. Application deployments leave the database and the independently reviewed catalogue at `GAUTE_CATALOGUE_FILE` untouched. SQL migrations must remain backward-compatible for application rollback; the database backup is available for a separately reviewed recovery if needed.

The APK requires an update when native dependencies/configuration change. Bump the native runtime in that case; old installed runtimes keep their previous compatible manifests until users install the new APK. Never publish a JavaScript bundle needing new native APIs to an older runtime.

## Existing server prerequisites

The server already provides Node 24 at `/usr/local/bin/node`, `gaute.service`, the Caddy route, `/etc/gaute/gaute.env`, and persistent state under `/var/lib/gaute/`. The release account needs writable `/opt/gaute/releases`, `/var/lib/gaute/backups`, `/var/lib/gaute/updates`, and `/var/lib/gaute/deploy.lock`, plus permission to switch `/opt/gaute/current`, preserve the environment file, and restart `gaute.service`.

The verified host fingerprint is pinned in the workflow. A dedicated restricted SSH key is authorized for Actions. Private signing/SSH material is stored in Actions secrets rather than the repository or release artifact.

## Manual operations

Inspect the Actions run and the server service logs after a failed deployment. Activation failures roll back automatically. To select a previous successful release, use its recorded immutable directory and corresponding environment/update backups under `/var/lib/gaute/backups/`, then restart the service. Do not restore a SQLite backup over live groups as part of ordinary application rollback.

For local Android release builds, set `JAVA_HOME`, `ANDROID_HOME`, `GAUTE_KEYSTORE`, `GAUTE_KEY_ALIAS`, `GAUTE_KEYSTORE_PASSWORD`, and optionally `GAUTE_KEY_PASSWORD`, then run `npm run build:apk`. The output defaults to `artifacts/gaute.apk`.

If a Play upload has already been committed, do not upload that version code again. Promote its existing bundle in Console when appropriate, or dispatch a new main workflow for a new version code. If only the server deployment failed, rerun its failed job to reuse the retained signed artifacts.

For local signed-update preparation, set `GAUTE_UPDATE_KEY` to the external PEM file and run `npm run update:publish`. This only prepares files under ignored `updates/`; it does not upload them.

Before a manual Play build, use `npx eas-cli@latest build:version:set --platform android` to advance the EAS remote Android counter above the latest GitHub APK version code. Local release builds also need a `GAUTE_ANDROID_VERSION_CODE` above the installed version.

EAS remains available for development builds and manual Google Play build/submission through the `dev:build` and `play:*` commands. Automatic main-push testing submissions use the GitHub-built AAB and the standard Play upload action, requiring no EAS build token or cloud build queue.
