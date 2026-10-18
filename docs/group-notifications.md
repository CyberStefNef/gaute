# Group notifications

Current deployment and build automation is documented in [deployment.md](deployment.md). Release-specific commands and observations below are historical where they differ.

## Deployment — 17 October 2026

The server and website are live at https://gaute.beer. Android build **16**
(`gaute-native-4`) is published at https://gaute.beer/apk. Firebase/FCM is configured
in the dedicated `gaute-beer` project and attached to Gaute in Expo. The Android
config is stored as an EAS secret file for production and preview; the sender
credential is private and is not in the repository.

Native group members receive a one-time notification choice after installing the
upgrade, and new members receive it after joining a group. Enable opens Android's
permission prompt before registration. “Not now” survives restarts and later
JavaScript updates; users can enable alerts later from Notifications.

Signed updates for runtimes 2 and 3 retain the inbox and Come here invites and
exclude native push imports. They offer the APK upgrade once. Native push requires
installing the new binary. The runtime-4 signed update also includes the latest
route dismissal changes. Existing installs can reopen online, let the update
download, and reopen again if needed. Google Play build 16 is now published to internal testing and submitted to closed
Alpha review. See [Play release evidence](../evidence/google-play-notifications-release.json).

The published APK was downloaded in full and verified against its SHA-256;
signature and 16 KB alignment checks passed. On an Android 16 Google APIs emulator,
background check-in delivery, Come here delivery with the app stopped, notification
taps, opt-out, preserved membership, automatic upgrade/new-member prompts, and
remembered dismissal passed. Lint, typecheck, and 20 focused tests passed. A physical
phone has not been tested. The existing backend, catalogue and group records were
preserved. See [Firebase release evidence](../evidence/firebase-push-setup.json) and
[initial backend deployment](../evidence/group-notifications-release.json).

A personal check-in adds a group activity event for the other members who belong
at that moment. Repeating the same check-in, clearing it, and changing the group
meeting point do not create alerts. The People panel's **Come here** button invites
the group to the sender's checked-in bar, with a server-enforced one-minute
cooldown. It does not move anybody's check-in or change the meeting point.

The bell opens the current group's most recent 50 events. Unread state is saved
per member on the server; view-only guests cannot receive or send notifications.
An event's map action opens its bar. Native group members are asked once whether to enable phone notifications, including
existing members after the notification upgrade. “Not now” is remembered across
restarts and subsequent updates; the inbox remains available to change the choice.
Older binaries offer the native app upgrade once. Web users have the activity inbox. Leaving a group disables
push for that group on this device. Switching saved groups retains subscriptions.
Tapping a push opens its saved group inbox; pending offline edits must sync before
switching groups.

An initial runtime-3 prompt export omitted generated theme styles and was withdrawn.
The corrected signed update was verified on the previously failing Android install.
Exports now reject missing compiled theme flags/variables before signing, and
isolated release builds watch their real dependency folder.

## Delivery and deployment

- Node: starting the hosted server applies `drizzle/0001_group_notifications.sql`
  automatically. Its worker processes the durable outbox every five seconds.
- Workers: apply that D1 migration before deploying the new handlers. They kick
  delivery after presence/invite writes. Configure an external scheduler to POST
  `/api/push-delivery` once a minute with `Authorization: Bearer <PUSH_CRON_SECRET>`;
  set the matching Workers secret. This scheduler is needed for retries and receipt
  checks when there is no app activity. This change does not create a cloud schedule.
- Set `EXPO_ACCESS_TOKEN` on the server if enhanced Expo push security is enabled.
  The Node worker and Workers scheduler support it; immediate Workers sends should
  use the same secret (see the request handlers).
- Push jobs are committed in the same transaction as the event. Workers lease each
  delivery, retry network/rate errors with backoff, expire unsent invitations after
  an hour, check Expo receipts after 15 minutes, and remove unregistered devices.
  A crash after Expo accepts a send but before its ticket is saved can deliver a
  duplicate on retry; Expo/FCM/APNs do not provide exactly-once delivery.
- Payloads contain the group identifier and event/bar IDs, never invite or member
  credentials. Push registrations are private, limited to five devices per member,
  and the native device token is stored in SecureStore with the other credentials.

## Native build

`expo-notifications` requires a new native binary (`gaute-native-4`); do not publish
this JS bundle to runtime 2 or 3. The compatible runtime-2/runtime-3 releases above exclude native push; the runtime-4 native build is recorded in [Firebase setup evidence](../evidence/firebase-push-setup.json).

For Android, provide the Firebase `google-services.json` path through the
`GOOGLE_SERVICES_JSON` EAS file environment variable (or a local file path) and set
up FCM v1 credentials on the EAS project. For iOS, configure APNs credentials and
sign the `dev.stef.gautesbeercorner` bundle. Build using the existing EAS profiles.
See the [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)
and [sending guide](https://docs.expo.dev/push-notifications/sending-notifications/).

Validate on two supported devices in the same group: enable alerts as the
recipient, background the app, check in as the sender, then tap the notification.
Send Come here, verify its destination and cooldown, disable alerts and verify
that new events still reach the inbox without a push. Also test a cold launch,
switching saved groups, denied permission, and token renewal. The release validation used a Google APIs Android emulator; repeat on physical
phones before a wider store release.
