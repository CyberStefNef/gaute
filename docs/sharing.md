# Shared groups and synchronization

The Expo app shares the same queue, map, route, rating, and payment features between Android and web. Self-hosted Convex stores shared groups and publishes reactive query results to Android and web. Public catalogue data is maintained separately from live groups.

## Permissions and privacy

Group invitation tokens grant either editing or viewing access. Member credentials authenticate personal actions; public member IDs are not credentials. Creator credentials authorize restricted actions such as revealing an unfinished rating round. View invitations cannot mutate group data and must not expose editor credentials or private scores.

Private 1–5 ratings remain hidden from other members until every eligible participant votes or the creator reveals the round. New members participate in the next round. Saved routes belong to the group and preserve the walking plan that was shared.

Beer counters use authenticated per-member increments and decrements. Counts are bounded to 0–999 per bar. Planned prices do not imply actual spending. [Round payments](round-payments.md) track who pays next separately from personal beer counts.

## Offline edits and live updates

The app stores edits in a durable local outbox and retries after reconnection. Convex mutations deduplicate durable operation IDs and apply changes transactionally. Concurrent edits must preserve unrelated fields, counters, additions, and tombstones. Convex subscriptions deliver group changes to editors and viewers according to their permissions.

Temporary failures retry while the app is active, with delays bounded from one to 30 seconds. Permanent operation rejections stay actionable: users can discard rejected edits and changes that depend on a rejected addition while preserving unrelated pending work. Removing a bar cancels its pending edits before queuing removal. Browser tabs merge operations transactionally; deletion revokes saved identities so stale tabs cannot restore deleted data. An explicit viewer-invite reopen uses a fresh storage generation.

Creation and joining save prepared credentials on the device before sending a request that can create a named member. Retrying after a lost response recovers the same identity. Creation receipts contain only credential hashes and status; anonymous preparations expire after 24 hours and are cleaned hourly. Deletion removes their recovery authority. Group transitions publish the new active plan only after persistence succeeds and preserve edits made while a transition is pending.

Membership erasure processes reports, queued deliveries and operation receipts in bounded transactions. The server returns `{deleted: false, pending: true}` while work remains; the client keeps the identity and repeats the request until `{deleted: true}`. An interrupted request resumes from durable progress. Internal continuations complete erasure if the client disappears; a five-minute recovery scan recreates missing schedules after restore. Each continuation must match the current durable marker, so stale jobs cannot act on another deletion. Snapshots remain readable during this transition, while other mutations return a temporary error so new records cannot appear behind the cleanup cursor. Only the final transaction removes the membership and confirms erasure. Queued device notifications are cleared during this transition; peers retain their in-app events.

Queue dragging reorders pending and visited bars within their own sections. Move-earlier/later controls remain available for keyboard and screen-reader access. View-only groups cannot reorder. Drops resolve against the latest plan so concurrent edits are preserved.

Routes require real coordinates. Empty, single-stop, and offline queues do not invent walking paths. Group check-ins and journey state use server-validated venue identities and timestamps. An ETA passing does not automatically check a member in.

Starting a rating reuses an existing voting round for that venue, preserving its votes and original eligibility. Retrying a lost start response recovers the original round even after reveal; an uncommitted start must refresh if that venue’s rounds changed. Online actions save their request identity and payload before sending, with at most 20 unfinished requests and 512 KiB per saved group identity. Uncertain actions survive restart and can be explicitly retried from group controls; they are never replayed automatically. Authenticated server receipts retain small request digests and result references until membership or group deletion, so retrying a saved route, vote, payment, report, pub invitation or journey action cannot repeat an old effect over newer peer state. An invitation that never committed is rejected if the sender changes check-in before retrying; a committed invitation returns its original receipt without sending another notification. Browser tabs merge unfinished requests and acknowledgements transactionally. Deletion revokes this retry authority. Leaving or deleting the active group prepares the validated personal-plan backup before changing group state; delete-all can explicitly erase an unreadable backup. Deleting profile and group data rejects new group transitions and plan edits until server memberships, personal-plan storage and the profile clear all finish, so a concurrent join cannot survive a successful deletion confirmation.

Receipt lookup precedes conflict checks: a committed action recovers its original result. An action that never committed must still match the relevant state before changing it. Journey and presence versions, the actor's rating state, and payment rotation identity/version prevent an old retry from replacing newer work, including a stopped and restarted rotation. A conflicting unfinished action is removed and the current state refreshed so the user can review before acting again.

## Morning closure

Each group evening ends automatically at 06:00 in the timezone supplied when it
is created or restarted. The server freezes that deadline, including across DST
and travel. Closing ends participation and group-linked live activity, closes
unfinished rating rounds, and clears the current venue and journey. Members,
saved names, stops, routes, counters and private scores remain available; starting
another evening uses the existing reset and requires other members to join again.
Future social events remain separate and survive this reset.

Ended groups offer **Create new group** in Tonight and Group. This restores the
personal plan before creating a separate group, retaining the old group and its
history in Your groups. Pending group edits require review first. Admins can
also choose **Start another evening** in Group to reuse the same crew.

A versioned scheduled mutation closes each evening without an open client. A
minute recovery scan handles missed jobs and restored databases. Reads and edits
also check the deadline while recovery is pending. Existing groups and older
clients without a timezone use Europe/Oslo. Legacy groups use creation time (or
last update for a restarted evening) to establish their first frozen deadline,
since no original evening start timezone was stored.

## Operations

`convex/` implements authorization, validation, transactions and push scheduling. Group records, members, items, rating rounds, routes and notifications are stored separately. Private scores and credential hashes never enter public projections. `server/hosted/` serves the catalogue, website, Play availability metadata and signed updates.

Content reports allow ten submissions per reporter per day and at most 100 retained reports per group. Capacity errors direct urgent concerns to support; unresolved evidence is never discarded to admit another report. Resolved reports expire after 90 days. Push delivery queues admit at most 1,000 jobs per group, including receipt waits and retries. At capacity, check-ins and invitations still appear in the app. Each delivery rechecks membership and both block lists; recovery reclaims obsolete jobs in bounded pages.

The `gaute-backup.timer` service exports Convex data and file storage daily through the official Convex CLI, with 14-day retention through systemd-tmpfiles, into `/var/lib/gaute/backups/convex`. Exports do not include deployed code, environment variables or pending scheduled-function state. Source code is in Git; instance credentials and environment configuration are kept separately under `/etc/gaute/`. Restoring requires redeploying the recorded source version and environment configuration. A Convex cron automatically recreates missing push schedules from durable delivery records while preserving receipt delays. Verify restores in an isolated deployment.

Production uses the version-pinned image in `scripts/deploy/convex.compose.yml`, with persistent storage outside application releases. The dashboard can be run on an administrator's machine against the self-hosted URL; it is not exposed publicly on the server. Follow [Convex's self-hosting guide](https://github.com/convex/convex-backend/tree/main/self-hosted) for backend upgrades.

### Repairing oversized legacy group records

Shared mutations strip undeclared item, operation, route and access fields. Estimate explanations are limited to 2,000 characters, at most ten public source URLs of 2,000 characters each, and at most 20 alternative serving volumes. Counters contain at most 50 bounded member IDs with whole counts from 0 to 999. Items must fit a 16 KiB serialized UTF-8 budget, and route plans a 128 KiB budget, both before and after public normalization. Note/counter changes recheck the stored item budget. The 300-item and 20-route limits therefore leave room below Convex's 16 MiB read and return limits, including counter and nested evidence data.

Older records can contain undeclared payloads large enough to prevent the ordinary group snapshot from loading. The operator-only internal mutation `moderation:repairSharedRecords` scans one item or route per call. It strips undeclared fields and invalid optional metadata, preserves valid notes, counters, completion state, ownership and deletion markers, and increments the affected group's revision when it changes a record. Unusable inferred price/volume evidence becomes an unpriced bar (`kind: 'bar'`, zero price and volume); it never becomes an apparently verified price. Irrecoverable items and routes with invalid price evidence or private GPS endpoints are removed. Oversized counter metadata may be dropped when needed to recover a record.

After taking a backup, use the configured administrator CLI for the intended deployment. Preview an item page with:

```sh
npx convex run moderation:repairSharedRecords '{"table":"items","cursor":null,"dryRun":true}'
```

An optional `groupId` limits the scan to a known group document ID without loading its snapshot. To repair, omit `dryRun` or set it to `false`. Pass the returned `continueCursor` as `cursor` on each subsequent call until `isDone` is true. Keep the same `table` and `groupId` throughout a pass. Run a separate pass with `table: 'routes'`, starting with a null cursor. Results contain counts and bounded byte totals, rather than personal item or route contents. Repeating a completed pass is safe.

The repair hardcodes `numItems: 1`, `maximumRowsRead: 1`, and a 1 MiB pagination byte budget, with no post-query filters. Each transaction reads at most one legacy record and its group revision document instead of collecting the group. Convex's 1 MiB document limit bounds even a single poisoned record; these reads remain comfortably below its 16 MiB transaction limit. See the official [pagination bounds](https://docs.convex.dev/api/interfaces/server.PaginationOptions) and [document/transaction limits](https://docs.convex.dev/production/state/limits). Confirm that snapshots load again and review repaired/removed totals before closing the incident.

Push consent is ordered per saved membership, including restored copies on other devices. A durable monotonic consent revision prevents older subscribes or delayed callbacks from undoing an opt-out. Independently joined memberships keep separate consent. Confirmed and uncertain tokens remain revocable; native token authority stays in the OS vault. Registration uncertainty is shown separately from enabled alerts, and observers do not re-enable uncertain registrations automatically. Leaving disables push for this saved membership across its restored copies.
