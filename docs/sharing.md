# Shared queues, ratings and routes

The complete Expo application runs at https://gautesbeercorner.stef-mue02.chatgpt.site with no installation, account or Tailscale required. Prices, GPS filtering, venue details, route planning, queues and ratings use the same screens as Android. The website and API run on Sites with persistent Cloudflare D1 storage, using the included hosting. Shared groups and public prices continue working while Stef's laptop is offline. Research/evidence and signed Android updates still use the separate private laptop service.

## Group behavior

Create a group from Tonight, enter your name and share its invite. Friends can add beers, edit notes, reorder, remove and tick them off. Browser and Android clients save their installation identity, group credentials, last snapshot and pending edits locally. A personal queue is backed up before joining and restored when leaving. Joining another group or leaving is blocked while changes remain unsynced.

Active membership, display name and creator permissions survive browser reloads. Tonight’s “Your groups” list reopens previously joined groups using their saved identities; reopening does not register a new member. Browser storage is local to that browser profile and origin. Already joined invite pages forward to the restored queue or saved route after hydration.

The creator can select the current bar and start a private 1–5 rating round. Its participant list is frozen when the round starts. Each participant sees their own score; no other scores are returned by the API until everyone has voted or the creator chooses early reveal. New members participate in the next round. Saved walking routes belong to the group and can be viewed through the same invite in a browser.

Clients submit idempotent operations rather than replacing the whole queue. Different item fields merge independently; concurrent writes to the same field use server application order. Tombstones prevent stale offline edits from restoring deleted items. D1 batches and revision checks commit item changes, operation deduplication and group metadata atomically, retrying races.

Clients keep an authenticated event stream at `/api/live-sse` and receive personalized snapshots while editing, voting or sharing routes. Credentials travel only in request headers, never URLs. Sites did not provision a Durable Object binding in the production WebSocket trial, so the deployed transport watches D1's indexed revision on the server every second. There is no recurring client queue-read timer or page reload. Streams rotate after20 seconds or before40 D1 queries, staying within the Free per-invocation limit; normal rotations do not reset the UI or run a queue GET. Network failures perform one recovery read, replay saved operations and back off up to30 seconds. Background apps close their streams; foreground/online recovery reconnects automatically. Lower-revision and stale equal-revision HTTP replies cannot overwrite a newer live snapshot. Production first-event streaming and multi-client push are mandatory deployment checks.

Tonight’s “View queue map” opens actual walking directions in queue order, with numbered visits and completion state. Consecutive beers at the same bar share a visit; later returns retain their own visit number. Missing coordinates remain visible in the list. Empty/single-stop/offline queues never display an invented walking line. Notes, votes and completion changes update the display without recalculating an unchanged walk.

Limits are 300 total queue item IDs including tombstones, 2,000 characters per note, 50 members, 30 rating rounds and 20 saved routes. Start a new group for another evening. Queue requests allow 64 KiB; route requests allow 256 KiB and at most 5,000 coordinates across their paths. Clients send queue operations in small batches and retry connectivity failures.

## Invite and identity security

An invite is a randomly generated 256-bit capability in the URL fragment. The fragment is not sent with ordinary HTTP requests; the client sends the capability through an Authorization bearer header. Anyone holding the invite can read and edit the queue, join the group and view revealed ratings and saved routes. Keep it within the intended group. There is no individual member removal or invite revocation control in the current UI.

Member and creator privileges use separate random 256-bit secrets, stored locally and sent in dedicated headers. D1 stores only token hashes; live connection attachments retain the credentials needed for personalized projections. Public member IDs or installation IDs cannot reclaim a role. Even the creator cannot fetch other people's scores before reveal. There is no public group-list endpoint. The page sets a no-referrer policy and bundles its scripts locally; OpenStreetMap receives map tile requests.

D1 persists group names, queue items and notes, rating scores and saved routes. Local app/browser storage also retains group credentials and offline data. Avoid sensitive information in group notes. Source control and packaged assets must exclude runtime databases, ignored test credentials and private signing keys.

## Source and maintenance

Everything is in this repository: `src/` contains the shared Expo screens; `hosting/` contains the public Worker, API and tests. Root `.openai/hosting.json` retains the deployed Sites project identity, and root `drizzle/` contains canonical D1 migrations. `npm run build` exports Expo for web, verifies/stages the pinned public APK and builds a complete Sites deployment in root `dist/`. Generated browser assets remain ignored. Sites applies D1 migrations during publication; never create or alter schema in request handlers or rewrite applied migrations.

```bash
npm --prefix hosting run typecheck
npm --prefix hosting test
npm run build
QUEUE_TEST_BASE=https://gautesbeercorner.stef-mue02.chatgpt.site npm run hosting:test:integration
QUEUE_TEST_BASE=https://gautesbeercorner.stef-mue02.chatgpt.site node hosting/tests/live.integration.mjs
```

The integration test creates an isolated group and checks memberships, score privacy, authorization, automatic and forced reveal, concurrent fields, retries and route persistence. Its credentials are written only to ignored `hosting/work/`. Production data resides in hosted D1, not the repository's local `.wrangler/` preview database. Use the hosting provider's database backup/export tools before destructive storage work; a Git checkout alone is not a backup of shared groups.

The earlier laptop SQLite/Funnel service is retained for existing legacy invites and tests. It is not the current cloud backend. Native sessions remember their original endpoint, so old invites retain their original hosting requirements.
