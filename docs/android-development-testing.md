# Android phone testing

Use the `development` EAS profile for a private Gaute Dev installation. It uses
`dev.stef.gaute.dev`, the `gaute-dev` scheme and disabled OTA updates, and can be
installed alongside the store app. Development builds do not claim production
`gaute.beer` Android App Links. No store submission or production update is
needed.

## Isolated feature testing

The phone session prepared on 24 October 2026 uses the existing local application
proof backend, exposed through a temporary HTTPS gateway. Only the app's public
query/mutation/action, authenticated auth and subscription endpoints are routed;
backend administration endpoints are blocked. The catalogue is the local reviewed
catalogue. The backend has a bounded automatic cleanup deadline recorded in the ignored
`output/application-preview.json` descriptor. A renewed session must preserve the
isolated data deliberately and report its new connection address and deadline.

The build is staged from the existing worktree without committing or pushing.
The staged development profile enables `EXPO_PUBLIC_SOCIAL_ENABLED=1`,
`EXPO_PUBLIC_PREVIEW=1` and sets `EXPO_PUBLIC_CONVEX_URL` to the phone test origin.
That origin supplies the native catalogue and invitation URLs too. The development
scheme opens invitations in Gaute Dev. Missing native preview configuration fails
before silently choosing a production backend.

The staging directory, dedicated development keystore, credentials, runtime
descriptor and build responses remain ignored under `output/`. No production
signing key is used. Local and cloud builds use the same Firebase client file and
dependency paths so the fingerprint check can remain enabled. The development-only
`GAUTE_DEV_GOOGLE_SERVICES_JSON` override selects that file without changing the
project's production Firebase environment. Firebase's client
configuration includes the development Android application ID.

After installing the development APK, open `/phone-test` at the HTTPS test origin
and choose **Open Gaute Dev**. Metro supplies this worktree's JavaScript. The
gateway and test backend must remain running. The same APK can connect to a later
session; the phone test address and isolated data are session-specific.
The prepared session runs as the transient user service
`gaute-phone-dev-<date>.service`, independently of T3, and stops at the backend's
configured cleanup deadline. On 24 October the session was explicitly renewed
for two hours to finish the group-management test, preserving its database. A T3 restart does not restart the phone test origin.
Metro runs without CI mode so source edits are watched. The initial launcher
incorrectly used CI mode, which left an old default Android bundle after the
first native-window fix. Its cache was cleared and the corrected default bundle
and a later watched edit were verified directly. Metro-only restarts use SIGHUP
on the session supervisor and preserve the tunnel and backend.

## Evidence and limits

- `output/android-phone-runtime-proof.json`: actual HTTPS guest authorization,
  owned reads, reactive WebSocket subscription, catalogue, blocked administration
  endpoints and the native manifest's development scheme/API/disabled updates.
- `output/android-phone-isolation-tests.log`: native invitation/scanner isolation
  and unchanged production routing.
- `output/android-phone-tests.log` and static-check logs: required repository checks.
- `output/android-phone-build-current.json`: latest cloud build result. Failed
  staging/fingerprint attempts are retained in the preceding build logs.
- `output/android-phone-apk-proof.json`: completed APK package, development
  certificate, update/App Link isolation and artifact SHA-256 checks.
- `output/android-phone-install-page-proof.json`: 390px rendered Install/Open
  links, no horizontal overflow and no page errors. Shared Preview snapshots
  failed twice with `Preview automation snapshot timed out after 15000ms.`;
  this check used a separate Playwright context, which was closed afterward.

EAS's Expo Doctor reported 19/20 checks passing: newer recommended SDK 58 patch
versions were available than the worktree's locked packages. This warning was
retained; dependency exclusions and fingerprint-check bypasses were not added.

The Android bundle is compiled before handoff. This does not prove installation
or lifecycle behavior on the user's physical phone. Device permissions, camera,
notifications and background/restart behavior require that phone pass. Push
delivery is not inferred from Firebase configuration alone.

Apple Calendar remains disabled. The isolated backend does not contain live
Google calendar or account-recovery provider credentials. Live calendar consent,
provider recovery and gated public community aggregation are separate acceptance
steps; an installation does not close them. Test identities and groups belong to
this isolated backend, so production invitations/accounts are not test fixtures.
The original feature plan is preserved unchanged.

## Cached groups after a test-address change

A saved group from another origin must never crash rendering or send its credentials
to a different database. It remains unavailable/read-only with a reconnect message;
a new invite or returning to the personal plan is available. Pending group edits
remain protected by the existing switch guard.

For a verified address move of the same temporary backend, the ignored launcher
uses `android-phone-origin-history.json`, bound to that backend's run ID, to pass
an explicit previous-origin list to Metro. Hydration may relocate those cached
records while preserving their exact permissions and queued operations. Incoming
invite links still require the exact current origin. History must start empty
for a fresh backend; do not reuse an expired backend's history for another dataset.
The 26 October 2026 test session uses `gaute-phone-dev-20261026.service` and a fresh
backend. Its public address/deadline are read from the ignored runtime descriptor.
