# Shared groups and synchronization

The Expo app shares the same queue, map, route, rating, and payment features between Android and web. The production Node service stores groups in SQLite WAL. Public catalogue data is maintained separately from live groups.

## Permissions and privacy

Group invitation tokens grant either editing or viewing access. Member credentials authenticate personal actions; public member IDs are not credentials. Creator credentials authorize restricted actions such as revealing an unfinished rating round. View invitations cannot mutate group data and must not expose editor credentials or private scores.

Private 1–5 ratings remain hidden from other members until every eligible participant votes or the creator reveals the round. New members participate in the next round. Saved routes belong to the group and preserve the walking plan that was shared.

Beer counters use authenticated per-member increments and decrements. Counts are bounded to 0–999 per bar. Planned prices do not imply actual spending. [Round payments](round-payments.md) track who pays next separately from personal beer counts.

## Offline edits and live updates

The app stores edits in a durable local outbox and retries after reconnection. The server deduplicates operation IDs and applies mutations in SQLite revision transactions. Concurrent edits must preserve unrelated fields, counters, additions, and tombstones. Live event streams deliver group changes to editors and viewers according to their permissions.

Queue dragging reorders pending and visited bars within their own sections. Move-earlier/later controls remain available for keyboard and screen-reader access. View-only groups cannot reorder. Drops resolve against the latest plan so concurrent edits are preserved.

Routes require real coordinates. Empty, single-stop, and offline queues do not invent walking paths. Group check-ins and journey state use server-validated venue identities and timestamps. An ETA passing does not automatically check a member in.

## Operations

`server/queue/` implements group authorization and mutations; `server/hosted/` serves the HTTP API, SQLite adapter, APK, and signed updates. `drizzle/` contains the queue schema migrations. The current deployment and rollback procedure is in [deployment](deployment.md).

The `gaute-backup.timer` service takes private daily SQLite snapshots, retaining the latest 14 under `/var/lib/gaute/backups`. `scripts/deploy/backup-queues.mjs` uses SQLite's online backup API so committed WAL data is included. Inspect the timer with `sudo systemctl list-timers gaute-backup.timer` and request a snapshot with `sudo systemctl start gaute-backup.service`.

Keep backups outside immutable application releases. Verify restoration against an isolated database before destructive maintenance. A Git checkout and application release artifact do not back up live groups.
