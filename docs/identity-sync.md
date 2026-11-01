# Identity recovery, device transfer and private synchronization

Gaute remains usable without provider login. `people` owns social records; a live Better Auth session chooses a profile through server-owned `personSessions`. Explicit `personAccess` rows preserve multiple profiles when a destination already contains activity. A matching name or email string grants no access.

Account → **Back up and sync your Gaute** offers configured Google/Apple identity providers, device pairing, profile selection, device names/revocation, and optional private synchronization. Identity login and calendar permission use different configuration and authorization flows. Apple Calendar remains disabled regardless of Apple identity login availability.

## Server configuration

Keep the pinned Better Auth/Expo integration; no custom OAuth implementation is used. Configure `GAUTE_RECOVERY_ENABLED=1` only with reviewed identity clients. Google requires `GAUTE_IDENTITY_GOOGLE_CLIENT_ID` and `GAUTE_IDENTITY_GOOGLE_CLIENT_SECRET`; its requested identity scopes are `openid email`, without calendar access. Apple requires `GAUTE_IDENTITY_APPLE_CLIENT_ID` and `GAUTE_IDENTITY_APPLE_CLIENT_SECRET` for its registered Services ID and supported web/native return flow. Rotate the Apple client secret before its expiry. The provider callback is the configured external `CONVEX_SITE_URL` followed by `/api/auth/callback/google` or `/api/auth/callback/apple`. This deployment exposes the site through `/convex-http`; register the resulting exact public callback, not the private Docker address. Keep `GAUTE_SOCIAL_WEB_ORIGIN` and the application's registered schemes in the reviewed trusted-origin set.

Configure a separate server-only `GAUTE_PRIVATE_DATA_KEYS` ring, JSON `{ "active": "key-id", "keys": { "key-id": "<base64-encoded random 32 bytes>" } }`. Generate fresh keys; do not reuse authentication or calendar keys. AES-256-GCM authenticates every encrypted record against its person/link identifier. Keep older ring keys until encrypted records have been rewritten and restore/rotation checks pass. Exports contain permitted plaintext personal data, never encrypted envelopes, key material, group capabilities or login credentials. All private keys and live test credentials stay in ignored private files or service secret storage.

Production recovery clients have not been configured or live-authorized by the local implementation checks. A disabled provider button is intentional configuration status, not a claim that real provider restore has passed. See the current validation record for remaining release gates. Configuring identity clients does not authorize an application deployment.

## Pairing and ownership

A pairing link contains a three-minute, single-claim capability in its fragment. Opening a link never claims it. The destination explicitly claims, both screens show a matching code, the live source approves, and the destination acknowledges only after verified local credential/archive storage. A populated destination becomes another retained profile. It is never overwritten or implicitly merged.

The source drains pending privacy/history work and requires its group outbox to be synchronized before approval. Approval saves a restart fence and pauses edits while ownership changes. Other browser tabs observe the fence. Closing/replacing subscriptions invalidates callbacks from the previous generation, preventing a late update from being written under the former profile. Cancellation leaves the existing owner usable. The destination can retry an acknowledged transfer idempotently after a lost response or local restoration failure. A read-only pairing receipt lets a revoked source learn completion without granting identity access.

Transfer rotates remembered member/admin capabilities and revokes only the source session after target acknowledgement. Sync pairing retains both sessions. Device revocation rotates group capabilities as well as ending the selected Better Auth session. Remaining legitimate devices restore current capabilities before adopting groups. Existing invitations remain separate permissions; revocation does not recall a publicly distributed invitation or erase already seen content.

Local profile archives commit group credentials to the OS vault before their snapshot/outbox references. Private journal entries remain scoped to their original backend/person. The previous populated profile's local draft, groups and pending operations remain available after an explicit switch back. Freshly authorized profiles restore their own encrypted private state; an existing local copy requires conflict review instead of silent replacement.

## Private sync

The optional coordinator synchronizes the personal plan, appearance, language, city, restricted-venue preference and default visit audience. Friends, confirmed visits, events and Ghost restrictions remain server-owned records for the selected person. Group plans/routes/bookkeeping use the existing group protocol and recovered membership permissions. Pending group operations are not reassigned to another member.

Writes use owner-bound encryption, an expected cloud revision and an immutable operation ID. After a lost acknowledgement the exact operation is retried before any new write. A concurrent local edit prevents applying a stale fetch. Two changed versions produce an explicit choice. Replacing either version preserves it as a reviewable device version first; up to ten distinct versions are retained locally, and a full set requires explicit review/removal before another replacement. These are in-app conflict versions, not manual guest backup/import files. Turning off sync affects this device's private-state coordinator, not server-enforced privacy restrictions or another device.

Ordinary private edits and cloud replacement now share an origin lock and check
the selected profile before persistence. An edit from a stale browser tab keeps
its edited version and the current version for explicit conflict review. Group
refreshes and hydration do not project group items into the saved private plan.
Stopping a coordinator drains outstanding work before another profile restores
or deletion clears local data.

A separate write-ahead recovery history retains immutable snapshots. Completion
names an exact version; it does not remove the only restart checkpoint while
new edits may still arrive. Recovery runs before cloud equality comparisons,
uploads or revision acknowledgement. This history is distinct from the ten
reviewable conflict drafts above, consumes additional local storage, and is
included in authenticated exports and verified owner deletion. Storage errors
stop the operation rather than acknowledge incomplete replacement. Keep the
process open for edits that could not be written at all; no system can recover
never-persisted edits after losing that process. Independent follow-up closed the original recovery/cross-tab races; see the
review record for scope and external acceptance gates.

Profile archives now include their owner's appearance, language, city and
restricted-venue preference, after pending local writes drain. Restoration uses
the synchronized setter path while holding the origin lock and verifies durable
settings before acknowledging ownership or a cloud baseline. All writes settle
even if one fails; a failed transition keeps its fence. Only the current archive
format with validated owner-specific settings is supported. Old archives without
settings are rejected without modification; their inference/upgrade path was
removed at the user's request. Independent follow-up closed the original
owner-settings and premature-acknowledgement defects.
Merge restoration installs the merged server plan while retaining archived target
appearance, language and city; restricted-venue visibility requires both local
and cloud permission, and the default disclosure audience resets to private. The
actual cloud baseline is retained so unsynced target preferences remain eligible
for synchronization. Independent follow-up closed this merge-specific preference
loss. Installing a cloud checkpoint preserves existing conflict review until
explicit resolution, including after a failed transition completion and retry.
Independent round 9 closed that retry correction under the current-format-only
scope, including interruption/restart and both explicit resolution choices.

Saved conflict drafts have stable IDs separate from display timestamps. Legacy
timestamp-only rows migrate with verified writes before display. Removing one
branch never targets every row sharing its timestamp. The independent ID review
verified concurrent documents, forced collisions, restart and failed writes.

## Validation and unfinished work

The actual local Convex proof exercises encrypted private sync, single-use source approval, populated destination preservation/switching, source session revocation and group capability rotation. Mobile-browser UI and Android development-build transfer proofs are recorded separately. These checks do not substitute for live Google/Apple identity authorization, physical iPhone validation or the complete merge acceptance matrix.

The authenticated merge now has a reviewed-version fence, durable bounded phases and retries, ownership/session reconciliation, encrypted group/cloud migration, stable operation aliases, visit/friend deduplication, restrictive privacy and separate calendar destinations with their original credential binding. Superseded source sessions are revoked. Both valid memberships in one evening remain selectable; old group work can only resume as its original member with current capabilities. Old local arrivals are fenced and saved privately, while queued restrictions are preserved. Local drafts and saved versions are included in data access exports without capabilities. Deletion inventories merged aliases before losing access and clears their local data too.

The actual local backend proof passed merge retry/completion, ownership, group and private-state checks. Additional browser/native merge and interruption coverage, live provider authorization, the final platform matrix and operational admission still need their own evidence. The fenced older-backup restore rehearsal has passed; see `social-operations.md`. See [text memories and community discovery](social-discovery.md) for the implemented later feature protocols and their publication gates. No pushes, remote application deployments or production releases are authorized by these checks.
