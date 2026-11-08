# Strava for beer: rollout and admission

**Released, 6 November 2026.** The user chose a full cutover with no rollout
gates (see [scope changes](strava-for-beer-scope.md)). The admission checklist
below is historical; its items are follow-up quality work, not release gates.
Production needs only `BETTER_AUTH_SECRET`, `GAUTE_PRIVATE_DATA_KEYS` and
`GAUTE_SOCIAL_WEB_ORIGIN` on the Convex backend, which the main deployment
provisions once from repository secrets and never replaces.

Current scope update, **23 October 2026**: Memories and recaps were removed at the
user's request. The [scope changes](strava-for-beer-scope.md) supersede historical
recap implementation, review and acceptance statements below. The original plan
is preserved. The current navigation uses Activity and Places under Friends.

This describes source implementation, not an admitted pilot or release. Preserve
[the plan](strava-for-beer-plan.md); its scope remains authoritative. No push,
remote deployment, pilot contact, OTA or native production build is authorized.
The local harnesses load the actual application code into isolated pinned Convex
instances; they are test infrastructure, not a separate product implementation.

## Implemented source

- Better Auth anonymous identities, durable native/browser credentials, optional
  separately configured Google/Apple recovery, explicit transfer/sync pairing,
  source approval, session revocation, profile switching and tracked merging.
  Merges retain original group roles/bookkeeping, deduplicate visits, restrict
  historical sharing and namespace retry receipts. Saved local drafts remain
  reviewable. Names or unverified email strings never authorize a merge.
- Friends tab after Tonight with a bounded chronological activity feed, grouped
  by evening/event and filtered through the same authorization projections;
  reviewed friends/QR invitations; direct meetup
  invitations, availability/destinations, explicit I'm coming, expiring presence,
  private/friends/group visits, maps/lists, original-night offline replay and Ghost
  restrictions. Possession-proven existing groups enforce the same privacy policy
  for legacy capabilities, snapshots, ratings, payments and notifications.
- Ask friends, future/date-only/timed events, reviewed friends or existing-group
  audiences, original-member group claims, scoped external browser invitations,
  RSVP/reconfirmation, cancellation/leave/removal, reminders and explicit linkage
  to a proven shared evening. An event/RSVP never creates physical attendance.
- Full private plan/settings/default-audience/favourites sync with saved versions
  and explicit conflict resolution. Private favourites work offline without a
  public name. Owned history, friends' permitted historical discovery and authorized report
  evidence remain separate from live presence. Owners can correct acknowledged
  visit venues/times online; corrections end disclosure and invalidate aggregate
  contributions and group presence while retaining private history.
  No user media/upload infrastructure exists.
- Separate all-time community opt-in, no automatic backfill, daily delayed builds,
  canonical distinct-profile deduplication, sparse suppression, coarse bands,
  MapLibre heatmap/circle/list rendering and transactional withdrawal invalidation.
  Publication defaults off; synthetic fixtures do not establish anonymity.
- Person notification preferences, optional check-in alerts, DST-aware quiet
  hours, device/session ownership, authorized detailed lockscreen previews, final live-session
  authorization, short freshness, deduplication, receipts/retry and persistent
  inbox. Push defaults off until native/provider delivery checks pass.
- Authenticated owner-only export/data requests and durable deletion receipts,
  session/invite revocation, managed-provider cleanup, aggregation invalidation,
  bounded retention, fenced complete restore and content-free operator metrics.
  Only manual **guest** backup/import is excluded; administrative recovery is not
  guest identity restoration. See [operations and retention](social-operations.md).

## Configuration and migration

Load the additive actual `convex/` component/schema/functions beside existing
application data. Never deploy `validation/social-auth` as the application, infer
member ownership from a name, overwrite an existing database with proof fixtures,
or rollback the server privacy policy when rolling back a UI. Numeric merge and
deletion phases are durable protocols: future phase changes need an explicit job
migration/version, not a reordered interpretation of existing pending jobs.

Social features have no rollout switches. `GAUTE_SHARING_PAUSED=1` is the
emergency pause; calendar sync and recovery providers follow their configured
credentials as shown in `.env.example`. Collection requires a fixed disclosed start/policy;
retention requires its published start and explicit admission gate. Preserve the
server's service key rings separately; do not commit values or put them in chat.

Runtime pins are Expo 58, React Native 0.88, Better Auth 1.6.33,
`@convex-dev/better-auth` 0.12.5 and `@better-auth/expo` 1.6.33. Native inputs include
`expo-web-browser` and its config plugin. Verify installed runtime/fingerprint;
web/OTA success alone does not validate a native module. Do not hand-edit CNG
native directories. Production Android authority remains the explicitly requested
Play tester **AAB** workflow; no standalone release APK or forced runtime update.

Venue IDs remain canonical; name aliases are search labels. Reviewed retired-ID
corrections belong in `src/data/venue-id-redirects.json`. The catalogue publisher
adds redirect rows to the backend venue index; current clients resolve the same
mapping. Cycles, live-ID collisions and missing target venues fail review. Keep
historical visit name snapshots; a removed venue without a reviewed replacement
stays historical and receives no invented position, current price or open claim.

## Google and Apple calendars

The live test project is **Gaute / gaute-apps**. Citet is untouched. The local
OAuth client permits `http://localhost:4792/oauth/callback`; credentials are held
only in ignored protected files and the isolated backend. It is not production
consumer configuration. The application callback is
`/convex-http/api/calendar/google/callback`; register/validate the real HTTPS
callback, consent branding, external-user eligibility and grant lifetime before
rollout. Recovery OAuth clients are separate and remain unconfigured for live
proof. Calendar permission never links a provider recovery identity implicitly.

Actual application callback/backend worker proof passed with required Google
consent, a dedicated app-created calendar, offline refresh, all-day creation,
stable-ID update and cancellation after closing the browser. Cleanup removed
only that temporary calendar and application disconnect revoked the grant.
The proof used a local callback relay because of the registered development URI;
it does not prove the actual installed native authorization/return path,
production HTTPS/proxy/cookie handling or long-duration renewal.

Google requests only `calendar.app.created`, never primary-calendar access,
attendees, private notes/RSVPs or unrelated appointments. Eligible event writes use
encrypted backend grants, durable revisions, idempotent IDs, leases, recovery,
late-write compensation and current eligibility at delivery. Reconnection
recomputes old sources before enabling writes; external event deletion remains
suppressed until a material renewed projection. The UI's explicit disconnect
policy keeps delivered entries, fences future writes and revokes permission.
Identity deletion removes managed entries before revoking its grant.

Two uncertain provider effects remain honest support cases: an accepted token
exchange can lose its returned credential, and a secondary-calendar insert can
lose its response without a client-selected idempotency key. Never repeat the
latter blindly, request broader scopes to inspect unrelated calendars, or claim
an unknown empty calendar was removed. Retain blocked setup and follow the
managed-account permission-removal/support procedure. Delivered external copies
cannot universally be recalled.

**Apple Calendar is hard disabled on every platform.** Approved backend access
and independent provider/device lifecycle validation are required. Approval
receipt: `8T6A6G7R4T`. No physical iPhone was supplied. This Linux device host
reports “iOS Simulators need macOS with Xcode.” A released app does not establish
Apple calendar authorization. No foreground-only substitute is advertised.

## Verification and admission

Required commands: lint, format:check, typecheck, tests, unused checks and Node/web
build. Relevant real-backend proofs:

- `npm run test:social-auth -- --regression`: actual application APIs, ownership,
  privacy, events, merging, deletion, compiled 24-client hosting,
  durable auth throttling and signing-key availability.
- `npm run test:social-auth -- --restore`: official old snapshot import, premature
  admission refusal, complete encrypted current-state recovery and privacy checks.
- `npm run test:calendar-sync -- --regression`: real scheduled worker against the
  local provider's crash/retry/restart fault cases; no external provider account.
- `npm run test:social-auth -- --application` then
  `GAUTE_PREVIEW_OFFLINE=1 npm run preview:social`: actual web/native application
  against synthetic data. The descriptor expires; never redirect a proof to a
  production URL. Use supported T3 Preview/device tools. Protect tokens, private
  dumps, pairing grants and download artifacts under ignored output.
- `npm run test:google-calendar -- <private-client-file>`: separate live adapter
  proof. Actual consumer callback/worker evidence is recorded independently.

The validation log names evidence scope and remaining checks. Passing source and
synthetic tests is not pilot admission. Before inviting groups, require:

1. Production-equivalent browser routing/cookies/CSRF and supported installed
   native storage, recovery, transfer, profile/merge interruption, calendar return,
   permissions, denied/offline and notification lifecycle proofs.
2. Actual supported older clients against current server redactions; meaningful
   device accessibility, English/Norwegian layouts, battery/network and realistic
   web performance samples. Do not substitute an emulator for a physical-device
   battery measurement.
3. Named support/moderation coverage, acknowledged retention/privacy/store notice,
   monitoring thresholds, sharing incident and administrative restore rehearsals,
   service-key/off-host recovery coverage and an agreed recovery-point objective.
4. For community publication, real-participation sparse/repeated-release,
   differencing and profile-farming assessment. Keep unsafe releases unpublished;
   empty data is a valid product state. Apple approval/proof stays its own gate.
5. Explicit user authorization for deployment/release and public-pilot contact,
   agreed pilot success measures and consent-compatible feedback collection.

An emergency sharing pause suppresses new disclosures and current projections
while preserving private access and restrictive controls. See the exact switches,
incident steps and fail-closed restore procedure in `social-operations.md`.
