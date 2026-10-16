# Shared queues, ratings and routes

Friends open https://gautesbeercorner.stef-mue02.chatgpt.site through an invite, with no app, account or Tailscale required. The public browser page and API run on Sites with persistent Cloudflare D1 storage, using the included free hosting. Shared groups continue working while Stef's laptop is offline. The private catalogue and signed Android update service still run on the laptop over Tailscale; that service is separate from sharing.

## Group behavior

Create a group from Tonight, enter your name and share its invite. Friends can add beers, edit notes, reorder, remove and tick them off. Browser and Android clients save their installation identity, group credentials, last snapshot and pending edits locally. A personal queue is backed up before joining and restored when leaving. Joining another group or leaving is blocked while changes remain unsynced.

The creator can select the current bar and start a private 1–5 rating round. Its participant list is frozen when the round starts. Each participant sees their own score; no other scores are returned by the API until everyone has voted or the creator chooses early reveal. New members participate in the next round. Saved walking routes belong to the group and can be viewed through the same invite in a browser.

Clients submit idempotent operations rather than replacing the whole queue. Different item fields merge independently; concurrent writes to the same field use server application order. Tombstones prevent stale offline edits from restoring deleted items. D1 batches and revision checks commit item changes, operation deduplication and group metadata atomically, retrying races.

Limits are 300 total queue item IDs including tombstones, 2,000 characters per note, 50 members, 30 rating rounds and 20 saved routes. Start a new group for another evening. Queue requests allow 64 KiB; route requests allow 256 KiB and at most 5,000 coordinates across their paths. Clients send queue operations in small batches and retry connectivity failures.

## Invite and identity security

An invite is a randomly generated 256-bit capability in the URL fragment. The fragment is not sent with ordinary HTTP requests; the client sends the capability through an Authorization bearer header. Anyone holding the invite can read and edit the queue, join the group and view revealed ratings and saved routes. Keep it within the intended group. There is no individual member removal or invite revocation control in the current UI.

Member and creator privileges use separate random 256-bit secrets, stored locally and sent in dedicated headers. The server stores only token hashes. Public member IDs or installation IDs cannot reclaim a role. Even the creator cannot fetch other people's scores before reveal. There is no public group-list endpoint. The page sets a no-referrer policy and restricts scripts to its own origin; OpenStreetMap receives tile requests when viewing a saved route.

D1 persists group names, queue items and notes, rating scores and saved routes. Local app/browser storage also retains group credentials and offline data. Avoid sensitive information in group notes. Source control and packaged assets must exclude runtime databases, ignored test credentials and private signing keys.

## Source and maintenance

Everything is in this repository: `hosting/` contains the public Worker, browser page, API, schema and tests. Root `.openai/hosting.json` retains the deployed Sites project identity, and root `drizzle/` contains canonical migrations. `npm run build` stages a complete Sites deployment in root `dist/`, including migration metadata. Sites applies migrations during publication; never create or alter schema in request handlers or rewrite applied migrations.

```bash
npm --prefix hosting run typecheck
npm --prefix hosting test
npm run build
QUEUE_TEST_BASE=https://gautesbeercorner.stef-mue02.chatgpt.site npm run hosting:test:integration
```

The integration test creates an isolated group and checks memberships, score privacy, authorization, automatic and forced reveal, concurrent fields, retries and route persistence. Its credentials are written only to ignored `hosting/work/`. Production data resides in hosted D1, not the repository's local `.wrangler/` preview database. Use the hosting provider's database backup/export tools before destructive storage work; a Git checkout alone is not a backup of shared groups.

The earlier laptop SQLite/Funnel service is retained for existing legacy invites and tests. It is not the current cloud backend. Native sessions remember their original endpoint, so old invites retain their original hosting requirements.
