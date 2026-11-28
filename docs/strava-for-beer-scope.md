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

On 21–22 November 2026 the owner accepted [evening summaries, records, popular
routes and open evenings](strava-evenings-proposal.md) and asked for its full
implementation. These are owner decisions; the collaborators have not reviewed
them. Decision D1 overrides the plan's exclusion of public individual presence:
anyone in the selected city can ask to join an evening its host has opened, and
the host approves each request. D2–D12 are accepted as proposed. The owner
answered the open questions:

- Public evenings ship enabled, without a separate beta. Hosting for anyone
  nearby needs an account at least seven days old or a linked sign-in. Caps are
  12 members, 20 pending requests per evening and 5 outstanding requests per
  person. `GAUTE_SHARING_PAUSED=1` also pauses discovery and requests.
- Discovery uses the city chosen in the app, never the device location.
- Popular routes inherit the heatmap's accepted profile-farming risk.
- A group evening's summary is visible to its members. Each member can share
  their own stops of a finished group evening with friends; nothing is shared
  automatically.
- In v1 an evening's "area" is its city: venues have no neighbourhood field.

The implementation differs from the proposal in these ways:

- Achievements are a night record (at least three different bars and more than
  any earlier night), distinct-place milestones (10, 25, 50, 100) and a first
  evening in each city, including a person's first city (owner decision, 22
  November 2026). The server learns a venue's city from the catalogue's venue
  index, which every activation imports. A shared city record names the city
  only after that evening ends. First visits to a venue are already visible in
  My places and are not separate achievements.
- A person can send a finished evening of their own to any app through the share
  sheet: a summary, the numbered stops and a Google Maps walking route. Nothing
  is shared while the evening is live.
- Popular routes are built in the same daily community build as the heatmap,
  from contributors who opted into community contributions. They need no
  separate pipeline and share its epoch fence and cleanup.
- A popular route starts an evening from Community → Routes directly rather
  than through the route sheet.
- Record pages reuse the existing social card image; per-type preview images
  need a rasteriser, which is a dependency decision. `/r/` stays crawlable so
  link previews work; the page is `noindex` by meta tag and header. The
  hosted server reads the page through the public `records:publicRecord`
  query rather than an internal one: the token is the capability, and the
  query returns only the page's fields.
- Removing a guest who joined through an approval uses the existing group
  removal and block. As with any invitation, a person who once held the group
  link keeps it; the host's block is the lasting remedy. Block in Group also
  blocks the guest's Gaute identity, and a person whom the group's admin has
  blocked cannot create a new membership through the link. While an evening is
  open to anyone nearby, a new membership through the link also respects the
  12-member cap, which counts approved requesters who have not joined yet.
