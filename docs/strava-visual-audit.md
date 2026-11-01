# Strava UI visual audit

Latest focused follow-up: `output/default-friends-review/review.txt` records
automatic Friends startup, Account-only naming and the caption-free Ghost
action. Actual synthetic browser journeys verified name reuse/rename, unnamed
invite → Account → Back → join, credential-loss recovery without identity
replacement, and explicit review of an offline draft after first connection.
Dark EN/NB screenshots at 390/1280px show 44px Ghost controls, 22px glyphs and
contained active/pending indicators. Required checks pass with 986 tests.
This follow-up does not claim native-device or full-app visual acceptance;
its limits and the preceding architecture review remain separate.

The latest evidence is `output/coherent-navigation-final-audit.md` and
`output/review-r3/`. The final source removes Memories/recaps, uses two stable
Friends sections, one shared header and persistent primary navigation. The
preceding pixel-focused screenshots below are historical; they do not validate
this final architecture or the removed feature.

Current scope update, **23 October 2026**: Memories and recaps were removed at the
user's request. The [scope changes](strava-for-beer-scope.md) supersede historical
recap implementation, review and acceptance statements below. The original plan
is preserved. The current navigation uses Activity and Places under Friends.

The layout/alignment evidence below is historical. The user rejected that pass
as incomplete: the screens still had inconsistent navigation and hierarchy.
The later navigation rework is defined in [Navigation](navigation.md): one shared
normal-page header and persistent primary navigation, stable Friends sections,
contextual Inbox and clean Memories list/detail/editor states, and no duplicate
Tonight title bar. Latest evidence uses `output/coherent-*`; earlier 77px Friends
header figures and loose link-menu screenshots do not describe the current UI.

This local follow-up reviews the application as a whole: important actions first,
secondary tools in compact rows, consistent alignment and stable geometry during
ordinary actions. The original Strava plan remains unchanged. The UI work does
not establish public-pilot, provider, native-device or release acceptance.

## Navigation and hierarchy

- Explore keeps discovery and search. Its extra map-mode navigation row is gone.
- Friends owns its map icon, shared activity and compact secondary destinations.
- Account contains the profile, My places and Settings. Name editing opens inline.
- Settings contains privacy, backup/sync, data access and deletion.
- Tonight shows the actual plan first. Social planning stays in its Plan section;
  People and Ratings show their own content.
- Venue pages show their offer before social check-in. Favourites use a header
  heart action. Joining and scanning offer direct entry without another accordion.
- Repeated introductions and implementation diagnostics are removed. Relevant
  audience, expiry, pending/error states and destructive confirmations remain.

## Layout and interaction rules

Header actions retain the existing 44-pixel target and original header height.
Ghost's glyph shares the other header icons' centerline; its caption is positioned
underneath without entering document flow or changing adjacent action positions.
Full expiry/date/timezone and duration controls remain available in Settings and
accessibility descriptions. Off, loading, active, pending and error states use
the same outer footprint. Restrictive privacy actions retain their durable queue
and acknowledgement rules.

Ordinary buttons animate colours rather than dimensions. Saving a visit leaves
its primary action in place; success appears below its controls. Notification
state badges keep a stable width. Asynchronous friend activity does not briefly
claim to be empty, and late invitations appear below stable planning actions.
Maps show initial loading while their basemap becomes ready. Web accordions
keep their disclosure behaviour without an automatic position/size tween on the
whole root, preventing labels from floating outside their cards during startup.

Mobile page margins, card widths, wrapping actions and paired field alignment
are checked in the rendered application. Event date/time labels reserve equal
height when Norwegian wraps. Recap timestamps are left-aligned with their stop.
My places separates its Favourites card from the map. Route sheet headers match
their own content width and padding; Filters retain their narrower layout. Backup/sync sections have
consistent gaps, omit empty profile/membership sections, and reveal device
renaming only when requested.

## Review coverage

Three delegated agents inspected the actual isolated application alongside the
parent. Their ownership covered all 33 screen routes; `/` and native-intent files
are routing entry points rather than separate visual screens. Coverage refers
to the states recorded below, not every possible permission, error or lifecycle
combination.

| Area                 | Screens and states                                                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Friends and privacy  | Friends, Settings and Tonight planning; named long-name friend activity, availability consent/current status, Ghost off/active/indefinite/pending/offline, connected and unnamed privacy access                 |
| Social and events    | Ask friends, event details/form, friend/event invitations, friend management/places, friends/My places maps, history/corrections, recaps, inbox, notification preferences, safety and gated community           |
| Discovery and groups | Explore, Prices, Tonight Plan/People/Ratings, Filters, venue, route creation/saved route, invitation/join, scanner/pasted link, notifications, queue map and group safety                                       |
| Account and identity | Account edit/cancel/save, backup/sync, data access, unavailable calendar provider, invalid pairing/merge entry; separate real synthetic pairing, matching approval, profile switches and completed merge/reload |

Checks use English and Norwegian mobile web at 390 pixels, plus desktop layouts.
Synthetic identities, a real local group/route and populated event/visit/recap
states are used where recorded. Private browser storage and invite/pairing
capabilities remain under `output/private/` and must not be copied into reports.

## Measured results

- Tonight retains its original 61px header; Friends retains its original 77px
  header. Actions remain 44px high.
- Ghost and adjacent glyphs have 0px vertical-center difference across 14
  English/Norwegian mobile/desktop measurements. Tonight's Account, logo and
  title share center Y30; Friends' map shares center Y38.
- Ghost off/pending/active transitions preserve adjacent control positions.
- Save visit has 0px vertical movement after saving, compared with 36px before.
- Mobile social content has matching 20px side margins. Paired event date/time
  fields are both 169px wide with a 12px gap and matching top edges.
- Saved route header/content edges match at X276/1004 on 1280px desktop and
  X16/374 on 390px mobile.

## Evidence and limits

- Initial/open/close/resize accordion frames: `output/ghost-accordion-final-visual-proof.json`.
- Header states: `output/ghost-aligned-header-visual-audit.json`.
- Populated planning/Settings/venue status: `output/ghost-populated-final-visual-audit.json`.
- Settled original-height header and accordion: `output/ghost-final-settled-visual-proof.json`.
- Social screen inventory and stated limits: `output/social-events-visual-audit.md`.
- Fresh social header proof: `output/social-events-aligned-header-proof.json`.
- Discovery/group inventory: `output/discovery-visual-audit.json`.
- Parent screen evidence: `output/visual-parent/final-proof.json` and screenshots.
- Actual pairing/switch/merge: `output/visual-parent/pair-merge-proof.json`.
- Social screen captures: `output/social-events-final-captures.json`.
- Saved-visit stability: `output/social-events-save-geometry.json`.
- Social symmetry: `output/social-events-symmetry-geometry.json`.
- Earlier header captures with a taller slot or raised glyph are historical;
  final alignment evidence must use the subsequent aligned preview.

Browser automation used isolated contexts after the shared preview automation
repeatedly returned `Preview automation snapshot timed out after 15000ms.`.
No production data, live provider authorization, push delivery, native camera
permission or physical-device acceptance is inferred from the web screenshots.
Community publication remains gated; its actual populated public aggregate is
not manufactured for this audit. Apple Calendar remains disabled. Existing
operational/provider/public-pilot gates remain in the rollout document.

No commits, pushes, deployments or releases are part of this follow-up.

## Validation

The frozen UI source passes 966/966 tests, lint, formatting, typecheck, unused
checks, `git diff --check` and the final Node/web build. Required-check logs use
`output/strava-visual-complete-*`; the final preview is the actual isolated
application at the origin in `output/application-preview.json`. Source/test
hashes are recorded in `output/strava-visual-complete-candidate.json`.
The original plan SHA-256 remains
`b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`.

Build-window HTTP502/obsolete-chunk/blank captures are retained as failed or
historical captures, not counted as successful product states. A concurrent
local build was interrupted to prioritise the preview under host memory pressure;
the final serial build passed (`output/strava-visual-complete-build.log`). No provider or product requirement
was relaxed.
