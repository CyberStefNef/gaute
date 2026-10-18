# Shared queues, ratings and routes

Current deployment and build automation is documented in [deployment.md](deployment.md). Release-specific commands and observations below are historical where they differ.
The complete Expo app runs at [https://gaute.beer](https://gaute.beer), with the same queue, map, route and rating screens as Android. Strato (`87.106.39.130`) runs Node 24 behind Caddy. The primary group database is SQLite WAL at `/var/lib/gaute/data/queues.sqlite`. Public prices, queues, APK downloads and signed updates work independently of the research laptop and require no app account or Tailscale connection.

## Group behavior

Use the **Invite** button fixed at the top of **Tonight**, visible in Plan, People and Ratings, which opens the **Join group** invitation directly. Use the **View only** button to switch to a read-only invitation. Inviting from a personal plan creates a shared group with your planned bars and your own beer counts automatically; your personal plan is backed up before sharing. Your name and other controls remain under **People → Group settings**. The invite opens a scannable QR code with the Gaute logo in the center; friends can scan it with their phone camera. A single **Share link** button opens the system share sheet or copies the link when browser sharing is unavailable. If sharing and copying both fail, the invite appears as selectable text. QR codes contain the same permission-specific invite URL and are generated on the device. **Join group** lets friends add bars, reorder them, remove them, mark them visited and update their own beer counts. **View only** shows the queue, maps, saved routes, meeting point, personal check-ins and revealed ratings without registering another member or permitting edits. Viewer route sharing preserves viewing permission. Viewers cannot vote, rename members, save/delete routes change the meeting point or check in.

**Stops** is the shared group’s single evening flow: **Visited → Here now → Up next / Later**. The next pub has **Head here**, which opens the arrival estimate (5, 15, 30 or 60 minutes). Everyone sees **On our way**, the destination and an approximate arrival time. **We’re here** confirms arrival: one server mutation changes the group’s current pub, marks the previous stop visited, preserves its beer counts and checks in the confirming member. Other members’ personal check-ins remain truthful; they can use **I’m here too** at the current stop. Cancelling a journey restores the previous current pub without changing history. An elapsed estimate never automatically checks anyone in. Reordering, removal and historic beer counts remain in each pub’s menu. The current pub exposes the beer counter directly. The map returns to the same Stops flow. Personal plans retain their existing plan and visited-bar controls.

**People** shows members, their beer totals and their last shared check-in or destination. It has no separate meeting-point picker or status editor. Group settings and saved groups remain here. Status is manually shared and does not collect GPS. Viewers can follow the journey but cannot change it.

**Ratings** shows active rounds, who has yet to vote, the saved personal score and revealed averages. Scores stay private until all eligible members have voted or the host confirms an early reveal. Earlier results collapse under Past ratings.

Clients save their installation identity, group credentials, last snapshot and pending edits locally. Joining backs up the personal queue; leaving restores it. Switching or leaving is blocked while edits remain unsynced. Tonight's **Your groups** list reopens saved groups using their existing identities rather than registering another member.

Gaute starts with new shared groups. Previous groups, memberships and shared-group identities are not transferred; the former public service is retired. The installed app retains personal saved beers, which can seed a new group. All edit, view and saved-route links use `https://gaute.beer`; old invites and servers are unsupported. New Gaute identities survive browser reloads and reopen through Your groups. Browser storage remains scoped to the profile and origin; Gaute cannot read another origin's localStorage.

Any member can advance the shared journey through **Stops**. Add or reorder pubs in Tonight to choose the next stop. Members and viewers receive departure, ETA and arrival changes live. While travelling, the queue map does not label the previous pub as the group’s current location. The journey is selected manually; starting a rating round does not move it. Legacy clients retain their existing presence API, and a legacy group-location change clears the group’s pending destination.

The creator starts private 1–5 rating rounds. Participants are fixed when a round starts. Each participant can see their own score; other scores are absent from API responses until everyone eligible votes or the creator reveals early. New members participate in the next round. Saved walking routes belong to the group and reopen with their original map and walking plan.

The queue map follows the distinct planned bars in order. Missing coordinates remain visible in its list. Empty, single-stop and offline queues never show an invented walking line. Counts, votes, visited status and current-bar changes do not recalculate an unchanged walk.

## Synchronization and security

Clients submit idempotent item operations. Independent fields merge; concurrent changes to the same field follow server application order. Tombstones prevent stale offline edits from restoring deleted items. The shared queue handlers use atomic SQLite batches and revision checks for metadata, items and operation IDs, retrying races.

An authenticated `/api/live-sse` stream sends personalized snapshots. Credentials travel in headers, not request URLs. The shared server handler checks an indexed revision every second and rotates streams after about 20 seconds. Normal rotations do not reload the page, reset the UI or perform a queue GET. Failures use a recovery read, replay durable operations and back off up to 30 seconds. Background apps close streams; foreground/online recovery reconnects. Stale HTTP responses cannot overwrite newer live state.

Group invitations are random 256-bit capabilities in `#session=` URL fragments. Anyone holding one can read/edit the queue and join the group. A distinct domain-separated view capability in `#view=` allows reading only, even with forged editor identity headers. Repeated sharing returns the same view link. Member and creator privileges use additional device-held secrets; public member/installation IDs do not grant those roles. Links never include member or creator secrets. Unrevealed scores and stored credential hashes are excluded from public projections. The UI has no member-removal or invite-revocation control.

SQLite stores group metadata, bar entries, per-member beer counters, ratings and saved routes. Legacy note fields remain for compatibility with saved plans and older clients. Local storage also keeps credentials and offline data. Keep runtime databases, test credentials and signing keys outside source control and public assets. Map tiles and route/place searches go to the providers named in the app.

Limits are 300 item IDs including tombstones, 2,000 characters per note, 50 members, 30 rounds and 20 routes. Start a new group for another evening. Queue JSON requests allow 64 KiB; route requests allow 256 KiB and at most 5,000 coordinates across their paths. Clients send small operation batches and retry connectivity failures.

Web invites offer **Open in app**, preserving viewing permission and the saved route through the `gaute` native scheme. Android 1.1.2 registers verified HTTPS `/join` links for `gaute.beer` only; `/.well-known/assetlinks.json` serves the signing association. Install the current [APK](https://gaute.beer/apk) for this native configuration. Old domains and the former app scheme are unsupported.

## Source and deployment

- `src/`: shared Expo app and local persistence.
- `server/hosted/`: Node HTTP server, SQLite D1-compatible adapter, static app, downloads and signed update delivery.
- `server/queue/queue.ts` and `queue-stream.ts`: shared authorization, queue mutations, ratings, routes, presence and live projections.
- `drizzle/`: canonical queue schema and additive push-subscription/outbox migration, applied at Node startup.
- `scripts/deploy/`: Strato environment template, systemd unit, release installer and Caddy configuration installer.

Production uses `/etc/gaute/gaute.env` and `gaute.service`. Releases live under `/opt/gaute/releases/<release-id>`; `/opt/gaute/current` selects the immutable release. Persistent SQLite and OTA assets remain under `/var/lib/gaute` across releases. The Oslo web cutover is selected separately through `/var/lib/gaute/web-current` (`GAUTE_WEB_DIR`), while independently published API data remains at `/var/lib/gaute/data-current/catalogue.json`. The [app release ledger](../evidence/oslo-app-release.json) records web/runtime-2 hashes, preserved backend/APK/data/queue facts and rollback paths; this release does not run the whole-server installer. The supplied production environment binds the server to the private Docker bridge for Caddy; the development default is loopback port 4790.

`node scripts/build-gaute.mjs` builds `artifacts/gaute-release/` from the pinned APK and current source. It includes the exported website, Node server, canonical queue schema, catalogue JSON and matching normalized SQLite snapshot. `release.json` records the source commit and artifact checksums. `install-release.sh` verifies these checksums, switches the current symlink and restarts the service with a health check. Its inputs are a new release identifier and uploaded archive path. `install-caddy.sh` validates and reloads only its managed Gaute block, preserving the previous configuration. Keep secrets out of archives and preserve the persistent data directory when deploying or rolling back.

The [optimized APK-only release](../evidence/optimized-apk-release.json) independently pins `GAUTE_APK_FILE` to `/opt/gaute/releases/20261017T130243Z-optimized-apk-11/gaute-0.1.0-11-arm64.apk`. It retains the current server, website, catalogue, signed updates and queue database. Its deployment record includes the previous APK path and private environment backup for rollback. Do not run the full-server installer for an APK-only replacement.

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

Beer counters use authenticated per-member increment/decrement operations in the existing durable outbox. The server deduplicates operation IDs and applies counters within the same SQLite revision transaction as other changes. Each per-bar count is bounded to 0–999; viewers can see counts but cannot change them. New bar entries may have no price, and planned prices are never treated as actual spending. Existing personal counts are attributed to the creator when sharing; joining and leaving a group preserve the separate personal plan. This feature requires the updated queue service as well as the app; it needs no database schema migration.
