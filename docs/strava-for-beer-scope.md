# Current scope changes

The original [plan](strava-for-beer-plan.md) remains preserved byte-for-byte at
SHA-256 `b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`.
Explicit user decisions supersede its corresponding feature requirements.

On 23 October 2026 the user removed Memories and recaps completely. This removes
the Memories destination, recap drafts/publication/editing, participant attendance
approvals, recap reactions, recap feed entries and recap-specific APIs, tables,
report evidence, merge/export/deletion handling and tests. Friends retains activity and a live map. Personal visit history, visit corrections, favourites,
friend activity, events, Inbox, data export and private sync remain in scope.
This is removal, not deferral or an inaccessible feature flag.

On 27 October 2026 the user consolidated Friends maps into one current-activity
map. The historical friend-place picker is removed from navigation and its route
redirects to the live map. Personal favourites and private visit history remain.
The plan Calendar is separate from optional external calendar synchronization.

Earlier user decisions also exclude photos/media, manual guest backup/import
and legacy profile-archive inference/upgrades. Apple Calendar remains disabled
pending its existing external authorization/device gates. Provider, native-device,
public-pilot and operational acceptance requirements remain intact.

On 24 October 2026 the user replaced Tonight’s Stops/People/Ratings tabs with
one stop list and a Group management destination. Ratings belong to each stop.
The admin can name/save the reusable group and end its evening for everyone.
Every member, including the admin, can leave their own evening participation.
Leaving returns to the personal plan and retains saved crew access. Starting a
new evening keeps the stops, resets counts/bookkeeping and requires the other
members to explicitly join. End/leave withdraw current group activity without
removing private visit history; unrevealed ratings remain private. Delayed edits
are fenced to their original evening and participation, with explicit review
and verified discard rather than silent replay into another evening.

On 6 November 2026 the user released the social product to everyone with a full
cutover: Gaute has no existing users, so nothing old is kept for compatibility.
The unauthenticated capability group API, the client's direct group transport
and every rollout switch were removed. Groups use only the authenticated
`groupPrivacy` API. Social features, sharing, push and community collection and
publication are always on; Google Calendar and recovery providers are available
wherever their credentials are configured. `GAUTE_SHARING_PAUSED=1` remains as the
emergency pause. The pilot admission gates in the rollout notes are superseded by
this decision; Apple Calendar remains disabled.

The public community heatmap ships enabled. The user accepted the known risk
that free anonymous profiles can satisfy the five-contributor threshold
(profile farming) while participation is sparse; anti-farming protection is
follow-up work, and `GAUTE_SHARING_PAUSED=1` withholds output in an incident.

Only the explicitly isolated local phone-test backend is updated for testing.
Earlier entries describe local-only work; the 6 November cutover is released. Historical proof files and review entries describe the candidate
they actually tested; recap evidence is no longer current feature acceptance.

Pending proposal, 15 November 2026: [evening summaries, records, popular routes
and open evenings](strava-evenings-proposal.md) is awaiting review by the
collaborators. If approved, its decision D1 would override the plan's exclusion
of public individual presence, letting anyone in the city ask to join an
evening whose host has opened it. Nothing in that proposal is a scope decision
until the review accepts it and records it here.
