# Shared queues, ratings and routes

The complete Expo app runs at [https://gaute.beer](https://gaute.beer), with the same queue, map, route and rating screens as Android. Strato (`87.106.39.130`) runs Node 24 behind Caddy. The primary group database is SQLite WAL at `/var/lib/gaute/data/queues.sqlite`. Public prices, queues, APK downloads and signed updates work independently of the research laptop and require no app account or Tailscale connection.

## Group behavior

Use the **Invite** button fixed at the top of **Tonight**, visible in Plan, People and Ratings, then choose **Join & edit** or **View only**. Inviting from a personal plan creates a shared group with your planned beers automatically; your personal plan is backed up before sharing. Your name and other controls remain under **People → Group settings**. The invite opens a scannable QR code with the Gaute logo in the center; friends can scan it with their phone camera. **Share link**, browser **Copy link** and **Show link** are available on the same screen. QR codes contain the same permission-specific invite URL and are generated on the device. **Join & edit** lets friends add beers, edit notes, reorder, remove and mark them done. **View only** shows the queue, maps, saved routes, meeting point, personal check-ins and revealed ratings without registering another member or permitting edits. Viewer route sharing preserves viewing permission. Viewers cannot vote, rename members, save/delete routes change the meeting point or check in.

**Plan** keeps the beer queue compact; notes, moving and removing beers are behind each row’s menu, and finished beers collapse into a separate section. **People** separates the group meeting point from each member’s manually shared bar check-in. Check-ins include a timestamp, can only be changed by that member and are visible to group members and view-link holders. They do not collect GPS. A member can clear their own check-in without moving the meeting point. Older app clients can continue setting the group bar through the existing presence API.

**Ratings** shows active rounds, who has yet to vote, the saved personal score and revealed averages. Scores stay private until all eligible members have voted or the host confirms an early reveal. Earlier results collapse under Past ratings.

Clients save their installation identity, group credentials, last snapshot and pending edits locally. Joining backs up the personal queue; leaving restores it. Switching or leaving is blocked while edits remain unsynced. Tonight's **Your groups** list reopens saved groups using their existing identities rather than registering another member.

Gaute starts with new shared groups. Previous groups, memberships and shared-group identities are not transferred; the former public service is retired. The installed app retains personal saved beers, which can seed a new group. All edit, view and saved-route links use `https://gaute.beer`; old invites and servers are unsupported. New Gaute identities survive browser reloads and reopen through Your groups. Browser storage remains scoped to the profile and origin; Gaute cannot read another origin's localStorage.

Any member can set or clear **Current bar** using bars in the queue or searching the full venue directory. No beer purchase needs to be planned first. Members and viewers receive that change live; the queue map marks it in amber and shows **Here now**, independently of beer completion. This is a selected meeting place, not automatic GPS tracking. Starting a rating round does not move the group.

The creator starts private 1–5 rating rounds. Participants are fixed when a round starts. Each participant can see their own score; other scores are absent from API responses until everyone eligible votes or the creator reveals early. New members participate in the next round. Saved walking routes belong to the group and reopen with their original map and walking plan.

The queue map preserves visit order, combines consecutive beers at one bar and retains later return visits. Missing coordinates remain visible in its list. Empty, single-stop and offline queues never show an invented walking line. Notes, votes, completion and current-bar changes do not recalculate an unchanged walk.

## Synchronization and security

Clients submit idempotent item operations. Independent fields merge; concurrent changes to the same field follow server application order. Tombstones prevent stale offline edits from restoring deleted items. The shared queue handlers use atomic SQLite batches and revision checks for metadata, items and operation IDs, retrying races.

An authenticated `/api/live-sse` stream sends personalized snapshots. Credentials travel in headers, not request URLs. The shared server handler checks an indexed revision every second and rotates streams after about 20 seconds. Normal rotations do not reload the page, reset the UI or perform a queue GET. Failures use a recovery read, replay durable operations and back off up to 30 seconds. Background apps close streams; foreground/online recovery reconnects. Stale HTTP responses cannot overwrite newer live state.

Group invitations are random 256-bit capabilities in `#session=` URL fragments. Anyone holding one can read/edit the queue and join the group. A distinct domain-separated view capability in `#view=` allows reading only, even with forged editor identity headers. Repeated sharing returns the same view link. Member and creator privileges use additional device-held secrets; public member/installation IDs do not grant those roles. Links never include member or creator secrets. Unrevealed scores and stored credential hashes are excluded from public projections. The UI has no member-removal or invite-revocation control.

SQLite stores group metadata, items, notes, ratings and saved routes. Local storage also keeps credentials and offline data. Avoid sensitive notes; keep runtime databases, test credentials and signing keys outside source control and public assets. Map tiles and route/place searches go to the providers named in the app.

Limits are 300 item IDs including tombstones, 2,000 characters per note, 50 members, 30 rounds and 20 routes. Start a new group for another evening. Queue JSON requests allow 64 KiB; route requests allow 256 KiB and at most 5,000 coordinates across their paths. Clients send small operation batches and retry connectivity failures.

Web invites offer **Open in app**, preserving viewing permission and the saved route through the `gaute` native scheme. Android 1.1.2 registers verified HTTPS `/join` links for `gaute.beer` only; `/.well-known/assetlinks.json` serves the signing association. Install the current [APK](https://gaute.beer/apk) for this native configuration. Old domains and the former app scheme are unsupported.

## Source and deployment

- `src/`: shared Expo app and local persistence.
- `server/hosted/`: Node HTTP server, SQLite D1-compatible adapter, static app, downloads and signed update delivery.
- `hosting/lib/queue.ts` and `queue-stream.ts`: shared authorization, queue mutations, ratings, routes, presence and live projections.
- `drizzle/`: canonical three-table schema, initialized once at Node startup.
- `scripts/deploy/`: Strato environment template, systemd unit, release installer and Caddy configuration installer.

Production uses `/etc/gaute/gaute.env` and `gaute.service`. Releases live under `/opt/gaute/releases/<release-id>`; `/opt/gaute/current` selects the immutable release. Persistent SQLite and OTA assets remain under `/var/lib/gaute` across releases. The supplied production environment binds the server to the private Docker bridge for Caddy; the development default is loopback port 4790.

`node scripts/build-gaute.mjs` builds `artifacts/gaute-release/` from the pinned APK and current source. It includes the exported website, Node server, canonical queue schema, catalogue JSON and matching normalized SQLite snapshot. `release.json` records the source commit and artifact checksums. `install-release.sh` verifies these checksums, switches the current symlink and restarts the service with a health check. Its inputs are a new release identifier and uploaded archive path. `install-caddy.sh` validates and reloads only its managed Gaute block, preserving the previous configuration. Keep secrets out of archives and preserve the persistent data directory when deploying or rolling back.

```bash
# Workstation: export the shared Expo browser app.
node scripts/build-web.mjs

# Development Node server; all GAUTE_* file/directory overrides must be absolute.
GAUTE_DATA_DIR="$PWD/var/hosted" node --import tsx server/hosted/index.ts

# Production inspection through the existing SSH alias.
ssh Strato 'sudo -n systemctl status gaute.service --no-pager'
ssh Strato 'sudo -n journalctl -u gaute.service -n 80 --no-pager'
curl --fail https://gaute.beer/health

# Signed Android OTA: uploads assets before runtime/current manifests.
GAUTE_UPDATE_DEPLOY=Strato npm run update:publish
```

Production OTA files are `/var/lib/gaute/updates/{current.json,runtimes/,assets/}`. The app verifies the signed manifest with its bundled certificate. Signing keys remain on the publishing workstation. JavaScript updates do not require the laptop to remain online after publication; native changes need a new APK.

## Backups

The installed `gaute-backup.timer` takes a verified private SQLite snapshot daily and retains the latest 14 snapshots in `/var/lib/gaute/backups`. `scripts/deploy/backup-queues.mjs` uses SQLite's online backup API, including committed WAL data. Inspect the timer with `sudo systemctl list-timers gaute-backup.timer`; run a snapshot with `sudo systemctl start gaute-backup.service`.

The production SQLite database starts empty and stores only new Gaute groups. No previous group database or device membership is imported. All public group activity uses Gaute.

Any remaining D1, `.wrangler/` or former hosting build metadata is historical tooling, not live group storage. Strato deployment uses `scripts/deploy/`; the laptop service is only for research and archives.

Before storage changes, make a consistent SQLite backup and retain it outside the release directory. Use SQLite's backup API rather than copying only a live `.sqlite` file and losing WAL changes. For example, on Strato with the service user's permissions:

```bash
node --input-type=module <<'JS'
import {DatabaseSync, backup} from 'node:sqlite';
const db = new DatabaseSync('/var/lib/gaute/data/queues.sqlite', {readOnly: true});
try {
  await backup(db, '/var/lib/gaute/data/queues-backup.sqlite');
} finally {
  db.close();
}
JS
```

Move/rotate backups securely and verify restoration on a separate database before destructive maintenance. A Git checkout or release archive does not back up live groups.

## Validation

```bash
npm run lint
npm run typecheck
npm test
npm --prefix hosting run typecheck
npm --prefix hosting test

# These create isolated test groups on the selected backend.
# Run from hosting/ because the catalogue fixture is resolved relative to it.
cd hosting
QUEUE_TEST_BASE=https://gaute.beer node tests/hosted.integration.mjs
QUEUE_TEST_BASE=https://gaute.beer node tests/live.integration.mjs
QUEUE_TEST_BASE=https://gaute.beer node tests/view-presence.integration.mjs
```

The HTTP suites check the exact catalogue, memberships, score privacy, creator authorization, concurrent fields, idempotent retries, saved routes, live peer edits, viewer restrictions and current-bar updates. Their saved test credentials belong only in ignored `hosting/work/`. Deployment checks must also confirm first-event streaming before connection close, Android association JSON, APK range downloads and signed runtime-compatible update responses.
