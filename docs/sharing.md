# Shared groups and synchronization

The Expo app shares the same queue, map, route, rating, and payment features between Android and web. Self-hosted Convex stores shared groups and publishes reactive query results to Android and web. Public catalogue data is maintained separately from live groups.

## Permissions and privacy

Group invitation tokens grant either editing or viewing access. Member credentials authenticate personal actions; public member IDs are not credentials. Creator credentials authorize restricted actions such as revealing an unfinished rating round. View invitations cannot mutate group data and must not expose editor credentials or private scores.

Private 1–5 ratings remain hidden from other members until every eligible participant votes or the creator reveals the round. New members participate in the next round. Saved routes belong to the group and preserve the walking plan that was shared.

Beer counters use authenticated per-member increments and decrements. Counts are bounded to 0–999 per bar. Planned prices do not imply actual spending. [Round payments](round-payments.md) track who pays next separately from personal beer counts.

## Offline edits and live updates

The app stores edits in a durable local outbox and retries after reconnection. Convex mutations deduplicate durable operation IDs and apply changes transactionally. Concurrent edits must preserve unrelated fields, counters, additions, and tombstones. Convex subscriptions deliver group changes to editors and viewers according to their permissions.

Queue dragging reorders pending and visited bars within their own sections. Move-earlier/later controls remain available for keyboard and screen-reader access. View-only groups cannot reorder. Drops resolve against the latest plan so concurrent edits are preserved.

Routes require real coordinates. Empty, single-stop, and offline queues do not invent walking paths. Group check-ins and journey state use server-validated venue identities and timestamps. An ETA passing does not automatically check a member in.

## Operations

`convex/` implements authorization, validation, transactions and push scheduling. Group records, members, items, rating rounds, routes and notifications are stored separately. Private scores and credential hashes never enter public projections. `server/hosted/` serves the catalogue, website, Play availability metadata and signed updates.

The `gaute-backup.timer` service exports Convex data and file storage daily through the official Convex CLI, with 14-day retention through systemd-tmpfiles, into `/var/lib/gaute/backups/convex`. Exports do not include deployed code, environment variables or pending scheduled-function state. Source code is in Git; instance credentials and environment configuration are kept separately under `/etc/gaute/`. Restoring requires redeploying the recorded source version and environment configuration. A Convex cron automatically recreates missing push schedules from durable delivery records while preserving receipt delays. Verify restores in an isolated deployment.

Production uses the version-pinned image in `scripts/deploy/convex.compose.yml`, with persistent storage outside application releases. The dashboard can be run on an administrator's machine against the self-hosted URL; it is not exposed publicly on the server. Follow [Convex's self-hosting guide](https://github.com/convex/convex-backend/tree/main/self-hosted) for backend upgrades.
