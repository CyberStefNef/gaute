# Strava for beer: implementation and validation log

Tonight hierarchy and plan-row cleanup, **26 October 2026**: the original
Upcoming list still rendered an ISO date, IANA zone and raw tentative status after
the plan-details cleanup. That list now uses the same readable plan summary as
details. Cancellation and reply-reconfirmation remain explicit exceptions; internal
confirmation state is not a routine row label. The empty bar card and duplicate
planning CTA were replaced by compact Stops and Plans sections: one Add a bar
action, a small Group entry, New plan and aligned Inbox/Calendar actions. Reading
plans no longer triggers an Account-name gate; the authenticated SocialEntry guard
remains, and actual group-invitation claims retain their naming gate. Closed groups
still have recovery access and may show future plans; unavailable cached groups
retain their read-only/recovery restrictions. Saved routes, visited bars, counters,
group journeys, map access and lifecycle behavior are preserved.

All **1,039 tests**, lint, format, typecheck and the local web/server build pass.
Regression checks cover raw metadata removal, loading versus empty results,
cancelled/reconfirmation rows, routes, and closed/unavailable group safeguards.
Actual Android dark-mode inspection used populated plan rows and the compact empty
Stops view; New plan, Group, Inbox, Calendar, plan details and Add a bar all opened
and returned successfully. Evidence: `output/tonight-cleanup-native-proof.json`,
`output/tonight-cleanup-dark-android.png`, `output/tonight-cleanup-final-android.png`
and `output/tonight-cleanup-*.log`. An old view-only QA group was exited through
its existing Back to personal plan action; no app storage reset or credential
rebasing occurred. No physical-device, iOS or new provider/operational acceptance
is claimed. The original plan remains unchanged. Nothing was pushed or released.

Plan-details cleanup, **26 October 2026**: replaced the stacked private-event
cards with a compact title/day/time/place summary, Invite friends and confirmation
for the organizer, and compact replies for invitees. Relative/localized dates
replace ISO input formats; a readable city-time hint appears only when a timed
plan’s wall clock differs from the device. The organizer-alone view has no
self-RSVP, self-only attendee list, self-suggestion editor or reminder boilerplate.
Accepted invitees retain place suggestions and private-by-default replies. Editing
uses an isolated form with Cancel. Reminder, linking, report/removal, invite
withdrawal/revocation and cancel/leave controls live in Plan options; cancellation
and leaving have explicit confirmation. Organizer reply controls remain available
there, including reconfirmation after schedule changes. Backend permissions,
schedule/audience checks and privacy-reducing controls remain intact.

Invite friends now creates and opens the share action in one step. Share/copy and
revocation remain available for the last link. Preview invitations use the current
test origin. All **1,035 tests**, lint, format and typecheck pass; build evidence is
in `output/plan-cleanup-build.log`. Actual Android dark-mode checks covered the
compact organizer page, menu, isolated editor/Cancel, cancellation review, plan
confirmation and native sharing. A separate synthetic invitation exercised the
guest UI: private RSVP, accepted-person suggestion and withdrawal without changing
response privacy. Evidence: `output/plan-cleanup-native-proof.json`,
`output/plan-cleanup-guest-proof.json` and their screenshots. Invitation capabilities
and OS share content stayed in private output. An editor audit initially waited
for an accessibility label Android exposes as a value; the corrected repeat passed.
The final organizer-only reply menu entry is covered by a component regression;
the native menu capture predates that additional entry. These are emulator checks,
not physical-device/iOS/operational acceptance. No push, deployment or release was
performed, and the original plan remains unchanged.

Android phone-test recovery, **26 October 2026**: the earlier bounded session
ended at 09:38 Stockholm time. Its normal cleanup stopped the tunnel and removed
the temporary database, so that session’s server-side groups cannot be recovered.
A fresh isolated application backend passed the application integration proof;
it was handed to `gaute-phone-dev-20261026-r2.service`, outside T3’s background
command lifecycle. Phone-local data was not reset. Expired-backend credentials
were not mapped into the new database.

The replacement phone page is
`https://establishment-garmin-appraisal-dealt.trycloudflare.com/phone-test`.
This session ends at **11:55 Stockholm time on 26 October 2026**. It uses the
existing development APK and current worktree, with no store build, OTA, production
change or push. HTTPS auth, owner reads, live WebSockets, the catalogue, blocked
admin paths, the native manifest and real place-suggestion APIs pass. Recovery
records: `output/phone-recovery-r2-*.log` and `output/phone-recovery-r2-proof.json`.

Meeting-place planning and suggestions, **26 October 2026**: the planner now
shows one visible field for a typed location or catalogue bar autocomplete.
Selecting a bar retains its canonical venue identity; replacing it with typed
text clears that identity. Restricted-bar visibility follows the existing setting.
The meeting-place disclosure and the bottom link-sharing explanation are removed.

Accepted current invitees can publish one editable place suggestion to the event’s
current audience, withdraw it, and see eligible suggestions. The organizer can
adopt a suggestion using the existing event-edit authorization/calendar path.
Suggestions require current schedule/audience revisions, owner-bound mutations,
immutable retry identities and a suggestion revision. Stale writes cannot overwrite
or restore withdrawn suggestions. Changed audiences, schedules, privacy revisions,
leaving, removal, merge, suspension and blocking prevent prior disclosure from
silently reappearing. Ghost requires an explicit event exception. Personal export
includes only the author’s suggestion; membership deletion removes it and merges
clear suggestions rather than transferring publication consent.

All **1,027 tests**, lint, format and typecheck pass. The local web/server build
passes. Evidence is in `output/place-suggestions-*.log`. The actual isolated backend
public-API proof verifies acceptance, outsider exclusion, exact retries, organizer
adoption, withdrawal and stale-write rejection:
`output/place-suggestions-public-proof.json`. Only the existing local phone-test
backend was updated; its origin and existing test data were preserved. Android also exercised typed-place creation, catalogue bar search/selection,
suggestion publication and organizer adoption, with visible recipient names.
Evidence: `output/place-suggestions-native-proof.json` and its screenshots. A
transient automation fill failed during a source refresh; the settled repeat
completed with source frozen. Published suggestions now use a compact display
with Change/Remove actions, covered by a component regression; native action
captures precede that final compact-display adjustment. This is an emulator pass, not a physical-device or
iOS acceptance pass. No production service, store release, push or commit was involved. The original plan is unchanged.

Evening-planning form simplification, **26 October 2026**: replaced raw date/time
entry with Tonight/Tomorrow shortcuts, a localized calendar and a selectable time
list. Time stays undecided by default. New plans use the device timezone; editing
retains the event’s saved timezone, exact minutes, calendar duration and repeated-clock
occurrence. Only an existing event in a different timezone shows its city context.
The manual timezone and calendar-duration fields are gone. Notes were removed
from the planner at the user’s request. Meeting place is optional behind Add meeting
place, the title has a usable default, and invitation copy/actions distinguish
creating a link-shareable plan from sending to selected friends. Recipient selection,
Ghost exceptions and DST validation remain intact. No native dependency or rebuild
was added.

Lint, formatting, typecheck and all **1,015 tests** pass, including six new actual
form/picker and calendar regressions. Logs: `output/simple-event-*.log`. Android
screenshots: `output/simple-event-form-android.png`,
`output/simple-event-calendar-android.png` and `output/simple-event-time-android.png`.
The existing development app was reloaded from Metro before inspection. The calendar
selected tomorrow, the time list selected 19:00, and Create plan successfully saved
the event with the default title through the actual isolated backend. Evidence:
`output/simple-event-native-proof.json` and `output/simple-event-created-android.png`.
This is not
a physical-device, iOS or complete-product acceptance pass. The original plan is
unchanged; nothing was pushed, deployed or released.

Group-status presentation correction, **26 October 2026**: removed the
“Viewing a shared plan” strip and group connection errors from Explore and Prices.
Tonight keeps only a compact connection status in its existing Group entry;
reconnect, retry and sharing-review controls live in Group. An unavailable cached
group no longer adds an empty-plan prompt, naming gate or route controls to Tonight.
Group data, read-only permissions and pending-operation protections remain intact;
unavailable pending data can still be exported from Group.

All **1,009 tests**, lint, formatting and typecheck pass. An actual synthetic
view-only invitation was opened on Android, then Explore and Prices were checked
and visually inspected with that group still active: no plan strip, group error
or retry controls remained. Evidence: `output/shared-banner-removed-native-proof.json`
and its two screenshots; required checks are in `output/remove-shared-banner-*.log`.
This pass does not claim a new physical-device or full-product visual acceptance.
The original plan remains unchanged; nothing was pushed or released.

Invite render-crash correction, **26 October 2026**: cached group URLs from a
previous test origin reached `inviteUrl()` while StoreProvider computed its
sharing properties. The strict origin check threw during render. Sharing getters
now fail closed without throwing; unavailable groups remain readable and cannot
send edits or credentials to the current backend. A current invite is required,
and the Group screen exposes a safe return to the personal plan. Direct Invite
entry cannot turn an unavailable group into an empty QR code.

An explicitly configured move of the **same** temporary backend may update cached
origins before hydration, preserving member/view-only permissions, snapshots and
exact queued operations. Only verified preview-origin history is accepted; the
launcher binds that history to the isolated backend run ID. Production, arbitrary
servers, incoming invite parsing and conflicting memberships remain protected.
An origin history containing the current address cannot delete saved groups.

All **1,009 tests**, lint, format, typecheck and the local release build pass. Tests cover the actual sharing
getters, preview hydration, permission preservation, immutable queued edits,
production isolation, membership collisions and the real Invite screen. The
release build is recorded in `output/invite-origin-build.log`; the served Android
bundle and native verification have separate evidence below.

The original bounded phone session expired before this resumed run. A fresh
isolated backend passed the compiled application integration suite and HTTPS
owner/auth/subscription checks. It deliberately starts with empty origin history;
expired-backend credentials are not rewritten into the new database. The installed
Gaute Dev APK loaded the corrected code and rendered the retained old group,
reconnect message and return-to-personal action without a render error. Returning
to the personal plan worked. No app data reset or replacement APK was used.
Evidence: `output/invite-origin-regression.log`, `output/invite-origin-all-tests.log`,
`output/invite-origin-served-proof-20261026.json`,
`output/invite-origin-native-proof-20261026.json` and their screenshots. This native
run exercised the unavailable cached-group path; same-backend relocation is covered
by the actual hydration regression, not claimed as a fresh native pass. A System UI
startup ANR was recovered before the check; no performance acceptance is inferred.
The dedicated emulator is closed after verification. No production deployment,
push, store release, Apple authorization or physical-device acceptance is claimed.
The original plan remains unchanged.

Group management, **24 October 2026**: Tonight now shows its stop list directly,
with ratings in each stop card and a compact, left-aligned Group entry. The
separate Group screen owns members, the saved group name, round bookkeeping,
group activity/safety, admin-only End tonight/Start another evening and
Leave tonight for every member, including the admin. Leaving returns to the
personal plan while preserving crew access. Restart keeps the stops, clears
counts/bookkeeping and requires other members to opt in again.

The server fences both requests and durable operations by evening and membership
participation revisions. End/leave remove current group activity and invalidate
queued alerts without ending a newer personal status or deleting private visit
history. Unrevealed ratings cannot be revealed after closure. Stale edits remain
available for review/export and verified, explicit discard. The saved name follows
its author's privacy/block policy, is erased with that membership, and appears in
that author's data export rather than another participant's export.

All **1,001 tests**, lint, formatting, typecheck and the Node/web release build pass.
The release artifact was built locally; nothing was published. A repeat suite run exposed
an existing clean-sync test checking an intermediate conflict flag before its
checksum/write flight completed. It now awaits the in-flight operation, asserts
no error and retains its original revision/conflict/recovery assertions; no sync
implementation or privacy requirement was weakened. Evidence:
`output/group-management-all-tests.log` and the corresponding static-check logs.

Actual HTTPS guest authorization and public owner-scoped APIs verified save,
non-admin denial, end for all, idempotent restart, explicit peer join, admin leave,
stale-write denial and closure by a departed admin. The guarded local test backend
was updated; no production backend or store release was touched. Evidence:
`output/group-management-http-proof.json` and `output/group-management-test-deploy.log`.

The installed Gaute Dev APK passed native creation using the Account name,
per-stop rating placement, saved-name update, end confirmation, closure/restart
with its stop retained, admin leave to the personal plan, saved-group reopening
and explicit rejoin. Final Tonight was captured after its Upcoming query settled.
Evidence: `output/group-management-native-proof.json` and its screenshots. This
was one English/light-theme synthetic account on the dedicated API 36 emulator,
not a physical-device or push/provider acceptance run. T3 device support failed;
only the owned ADB target was used and it was closed after verification. The first
emulator process was interrupted by T3 and resumed in a bounded standalone service.
Some early captures preceded UI/network completion; final states were rechecked.

The phone session was explicitly renewed for a bounded two-hour window, preserving
its isolated backend data. Its live origin/deadline remain in ignored runtime
files. No replacement APK is required for these JavaScript changes. The original
plan SHA remains unchanged; Apple Calendar and existing external acceptance gates
remain unchanged.

Android launch correction, **24 October 2026**: the user's first physical-phone
launch exposed a browser storage listener guarded only by the existence of
`window`. Native defines that global without the DOM listener methods. The name
hook now verifies both methods and captures the supported event target for
cleanup. Actual-hook regressions exercise a native-style window, selected-owner
name saving, browser storage refresh and listener cleanup. All **991 tests**, lint,
formatting and typecheck pass.

The first hotfix was not reaching the handset: the test Metro process ran with
`CI=1`, disabling file watching and leaving its default bundle stale while error
symbolication displayed the newer source. The test launcher now omits CI mode
and clears the cache. The default served Android bundle was inspected for the
guard and a subsequent watched edit. The original isolated backend and its data
were retained; the refreshed tunnel changes the phone connection address. Future
Metro-only restarts preserve that tunnel. No replacement APK or production update
is required. Evidence: `output/android-window-served-proof.json`,
`output/android-window-regression.log` and `output/android-window-tests.log`.
The installed EAS APK then passed fresh native startup, Account rendering, name
save, Tonight rendering and return-to-Account with the saved name in a separate
API 36 emulator. Evidence: `output/android-window-native-proof.json` and its
screenshots. T3 device support was unavailable, so ADB targeted only the new
owned emulator. A System UI startup ANR was recovered before these checks; no
performance or physical-phone fix confirmation is inferred. The test emulator
was closed after verification.

Android phone handoff, **24 October 2026**: private development build
`2c608939-9b7d-456e-95d5-c423f5ee5ae7` completed on EAS. The downloaded APK was
verified as `dev.stef.gaute.dev` / Gaute Dev, signed by the dedicated development
certificate, with OTA updates disabled and no production Android App Links. Its
SHA-256 is `b81a4671328403b4c66ecad92d47473e200d08e795d13f6f61c75994103ba6d5`.
No store submission or production update occurred.

Native preview catalogue/invites now use the isolated test origin and development
scheme, with missing backend configuration failing closed. The development-only
Firebase file override leaves production configuration unchanged. Actual HTTPS
authorization, owned reads, reactive subscription, catalogue and native manifest
checks passed; the Android development bundle compiled. The 390px install page's
Install/Open links rendered without overflow or browser errors. All **989 tests**,
lint, formatting and typecheck passed; the original plan SHA is unchanged.

Earlier cloud attempts failed from staging paths and differing dependency/Firebase
inputs. The successful attempt retained fingerprint validation after aligning those
inputs. Expo Doctor's newer-SDK-patch warning remains recorded. T3 restarts
interrupted the shell services, so the final local phone session runs independently
as a transient user service while retaining the backend's original cleanup deadline.
The two failed shared Preview snapshots and browser fallback are verification-tool
limits, not successful visual captures.

See [Android development testing](android-development-testing.md),
`output/android-phone-apk-proof.json`, `output/android-phone-runtime-proof.json`
and `output/android-phone-install-page-proof.json`. Physical installation,
permissions, push and lifecycle acceptance remain for the user's handset.
Apple Calendar remains disabled; live Google calendar/recovery credentials and
public-community acceptance are not inferred from this test setup.

Latest startup/name follow-up, **23 October 2026**: Friends now connects
automatically through the existing owner/session coordinator. Lost credentials,
interrupted transitions and deletion fences still prevent guest replacement;
automatic connection does not enable sharing. Account is the sole name editor,
opens the field directly when unnamed, and supplies names to Friends and group
creation/join. Offline name drafts require explicit review/save after connection.
Ghost is a caption-free 44px action with a contained indicator; expiry and privacy
details remain accessible and in Settings.

The final source passes **986/986 tests**, lint, formatting and typecheck
(`output/default-friends-complete-*`). The current browser export and unused
check also passed. Independent review found no verified actionable bugs in fresh
startup, group name reuse/rename, unnamed invite → Account → normal Back → join,
lost-cookie recovery and an initially unbound offline name draft. Ghost was
checked in dark EN/NB at 390/1280px. Evidence and explicit limits are in
`output/default-friends-review/review.txt`; native-device and manual cross-owner
race acceptance are not claimed. No new native dependencies were added.

During review the local test proxy crashed on an interrupted upstream response.
It now buffers the upstream body before committing headers; a real HTTP abort
regression verifies a 502 followed by a healthy request. The same isolated
backend, test data, address and original cleanup deadline were retained. This
does not alter production routing. The original plan SHA remains unchanged;
no push, deployment or release occurred.

Latest navigation overhaul, **23 October 2026**: the user rejected the previous
visual pass as inconsistent. Ordinary pages now share one header, a common content
container and persistent primary navigation. Friends has Activity/Places; Tonight
has no duplicate fixed plan strip. Group activity and personal Inbox have distinct
labels. Explicit scope removal eliminates Memories/recaps end to end; see
[scope changes](strava-for-beer-scope.md). The original plan remains unchanged.
The final source passes **963/963** tests, lint, formatting, typecheck and unused
checks, plus a fresh local Node/web build.
`output/coherent-navigation-final-audit.md` records the revised architecture,
prior failed navigation probes and the latest independent follow-up evidence.
Independent final browser review at390/1280 found no new actionable defects and
closed both observed navigation bugs: same-venue section ownership and cold
Inbox Back. Loaded mobile/desktop checks confirmed61px headers, two Friends
sections, four primary destinations, and preserved normal Back history. Evidence:
`output/review-r3/`. Native/provider/release acceptance was not part of that review.
Earlier test totals and recap-specific acceptance below are historical.

Current scope update, **23 October 2026**: Memories and recaps were removed at the
user's request. The [scope changes](strava-for-beer-scope.md) supersede historical
recap implementation, review and acceptance statements below. The original plan
is preserved. The current navigation uses Activity and Places under Friends.

Latest application-wide visual audit, **23 October 2026**: three delegated
agents and the parent reviewed the 33 screen routes in actual isolated web
contexts. The exact populated, loading, offline and gated states—and states not
exercised—are recorded in the [visual audit](strava-visual-audit.md).
Ghost retains each original header height and shares the adjacent icons' actual
centerline; off/pending/active actions do not move neighbouring controls.
Route header/content edges now match, saved-visit actions stay in place, and
unnecessary web accordion layout motion is removed. The six-frame first-visible,
open/close and resize check confirms its label remains inside its card.
The current UI source passed **966/966** tests, lint, formatting, typecheck and
unused checks. The final Node/web build, fresh preview export and actual synthetic
pairing/switch/merge flows passed. Existing backend/provider/operational admission gates remain open;
no native/provider acceptance or production release is inferred from this UI work.

Latest UI follow-up, **23 October 2026**: the user removed Explore's secondary
map/social row, placed the friends map in the Friends header, moved My places to
Account, removed Account's evening/route/price shortcuts, and moved backup/sync,
data access and deletion to Settings. Repeated introductions, pagination/cache
explanations and normal update/runtime diagnostics were removed or shortened.
Current privacy/status/error information and decision-specific confirmation copy
remain. English and Norwegian mobile-web navigation/copy checks passed against
the isolated preview; no destructive action or live provider account was used.
Evidence: `output/strava-ui-visual-proof.json` and `output/strava-ui-*.png`.
These UI changes follow the independent review candidate recorded below; its
source manifest is historical. The original plan remains unchanged.

Current implementation checkpoint, **23 October 2026**. The plan is preserved at
SHA-256 `b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`.
The dated entries below retain earlier evidence and incomplete-work statements as
history; the current source inventory is [rollout and admission](strava-for-beer-rollout.md).
[Operations and retention](social-operations.md) defines the actual recovery,
retention, monitoring and incident procedures. No push, remote deployment, public
pilot contact or production release has occurred.

Implementation review is complete for the current source scope. The original
16 findings and nine follow-up categories, I5–I13, have clean independent
follow-ups; round 9 found no new verified actionable defect. Its **53/53 focused
tests** and **55/55 independent probes** cover current-format restoration,
interrupted completion/restart and both explicit sync-conflict choices. These
are independent agent code reviews with stated test boundaries.

At the user's request, old profile-archive inference/upgrade support was removed.
Unsupported archives are rejected unchanged. Current-format owner settings,
merge/restart safety and explicit conflict resolution remain implemented. The
current candidate passed **958/958** full tests, lint, formatting, typecheck,
unused checks and a fresh Node/web build. Its 608-file source comparison was
unchanged. Final isolated application/compiled integration passed with exit 0
(24-client p95 **1420 ms**, elapsed **1450 ms**); earlier higher samples and
failed verification remain recorded. See
[findings and follow-up review](strava-for-beer-review.md).
Code-review closure does not establish installed-device, provider, operational,
public-pilot or production acceptance. The gates below remain open.

Implemented this continuation: durable identity merge/local-journal reconciliation
and private sync; text recaps/approval/reactions and authorized report evidence;
all-time consented community computation/rendering; person notification preferences,
quiet hours/device authorization/inbox; historical friend places; deliberate
original-member existing-group event invitations; targeted meetup entry points;
private offline favourites with sync/profile/export/deletion/merge support; explicit
reviewed venue-ID corrections; retention workers; complete encrypted administrative
checkpoints and fail-closed restore admission; bounded operator health metrics.
Photos/media and manual guest backup/import remain excluded. Apple Calendar stays
hard disabled.

Current verification logs: `output/strava-reviewed-r9-*`. Independent final
review/probes: `output/strava-independent-r9-*`. The current code-review scope is
closed; the remaining work is acceptance against the external gates below.

Evidence and historical verification checkpoints:

- The immutable-recovery/cross-tab candidate passed **926/926** tests, lint,
  `format:check`, typecheck, unused checks and the fresh Node/web build. Its
  605-file source hash comparison was unchanged during verification. The final combined calendar/network/application/compiled-hosting proof
  passed on that fresh build, with unchanged deadlines (24-client p95 **1445 ms**,
  elapsed **1956 ms**). Prior 914/912/895-test checkpoints remain historical.
- Calendar follow-up independently closed C1–C3 (55 repository tests and four
  additional probes); social follow-up closed S1–S9 and the grouped chronological
  feed gap (73 tests and additional authorization/replay probes). Identity round
  5 closed I1–I5 but verified recovery-finalization, cross-tab edit-loss and
  private-plan export defects despite 107 passing focused tests. I8 now has a
  clean independent follow-up (7 tests, including an in-memory reversion).
  Identity round 6 independently closed I6/I7, including fresh realms and native
  browser locks. Separate review closed I9 saved-version IDs; round 7 closed
  original I10/I11 settings restoration but found I12. Details and exact evidence are in
  [the review record](strava-for-beer-review.md).
- Actual application API regressions passed identity ownership/merge/private
  sync, recaps, group privacy, events, calendar consent and tracked deletion.
  The renewed compiled 24-client integration passed with p95 **2666 ms**,
  elapsed **2773 ms**. Other current local runs measured **3377**, **3645** and
  **5364 ms** p95; those exceed the unchanged proposed 3-second pilot alert.
  These are regression samples, not sustained production performance acceptance.
- The calendar/network proof passed stale writes, uncertain commits, retries,
  revocation/rotation, worker termination and backend restart without a browser.
  Its first combined run failed the unchanged 10-second tracked-deletion
  deadline at `calendar-records`; the repeat passed that same deadline and all
  application/compiled hosting checks. The earlier failure remains in the record.
- Durable auth throttling passed: twenty anonymous creations per minute allowed,
  the next rejected, and public signing-key reads remained available. The current
  real old-backup rehearsal passed: official old import stayed fenced,
  incomplete admission failed, and complete encrypted current application/auth
  state restored exact merged private history, revoked source sessions and
  deletion while preserving an unrelated guest. This is local rehearsal,
  not installed off-host recovery coverage.
- Earlier **live Google consumer callback/backend-worker proof passed**:
  exact app-created-calendar consent, actual callback/state, dedicated destination,
  offline refresh, stable-ID updates and cancellation after closing the browser.
  Only the temporary calendar was removed and the grant was revoked. Evidence:
  `output/strava-google-consumer-proof.json`. No provider account was accessed
  during this review continuation. That proof does not establish native return,
  production HTTPS/proxy/cookies, identity recovery or long-duration renewal.
- Fresh mobile-web fallback checks passed the Friends activity empty state,
  acknowledged visit time correction with private/ended sharing, and the real
  recap visit checkbox's unchecked/checked accessibility state. T3 inspection
  twice timed out before the permitted standalone-browser fallback. Evidence:
  `output/strava-reviewed-browser-proof.json`. Positive multi-person consent/feed
  behavior also has independent API/model probes.
- Earlier native proofs cover transfer/restart, private history/offline
  restrictions, group privacy, favourites, recap publication/withdrawal,
  notifications, export and deletion; they remain dated historical evidence.
  The fresh review Android attempt is **not accepted**: reverse forwarding
  returned no response, helper snapshots were slow/insufficient, and an
  unresponsive-app system overlay appeared after retrying through the host alias.
  Only the newly created review emulator was shut down. Physical-device and
  screen-reader/battery/performance acceptance remain open.

Release gates are retained, not waived: actual supported older client/platform
matrix, native/provider return and live recovery configuration, physical-device
accessibility/battery/network/performance, named support/monitoring/privacy/store
admission, acknowledged off-host restore coverage, real-participation community
privacy/abuse assessment and explicitly authorized pilot/deployment/release.
Apple approval receipt `8T6A6G7R4T` remains pending; no physical iPhone is available,
and this Linux device host reports “iOS Simulators need macOS with Xcode.”

## Historical implementation checkpoints

Updated: 22 October 2026. Worktree: `plan-strava-for-beer`, branch `plan/strava-for-beer`.

The [plan](strava-for-beer-plan.md) reflects the user’s clarification: data export UI, account merging, full multi-device synchronization, text-based recaps/reactions and community heatmaps remain required parts of the complete phased plan. Only manual guest backup files and file-based import/restore are removed from that feature set; photos/user media remain excluded as previously requested. Authenticated data requests, deletion, stable guest sessions and browser-to-app transfer remain required. Its current SHA-256 is `b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`. Earlier unchanged-plan/hash statements below record checks before these scope revisions. Local implementation/testing does not authorize a push, remote deployment, pilot admission or production release.

Phase 0 is **in progress**, with local backend proofs passing. Phase 1 has not been admitted to internal social testing. Phase 2's event-complete public pilot is **not ready**. The remaining in-scope requirements below are not waived. Provider recovery, merging, full multi-device sync, text recaps/reactions and community publication remain required work in their delivery phases. The initial pilot and completion of the complete feature set are different milestones. Photo/media and manual guest backup/import remain excluded.

The user subsequently authorized continuing development of the complete feature set while **Apple Calendar stays disabled until access is approved**. This permits independent foundation, social and event implementation to proceed despite that provider blocker. It does not establish Apple support, waive the other privacy/session/pilot checks, or authorize a push, deployment or production release. This Apple sequencing decision is recorded here; the subsequent user-requested removal of photo/media requirements is reflected directly in the plan.

## Application implementation (local, not released)

The production application source is being extended in this worktree. Disposable services are **test infrastructure only**: the harness loads the actual `convex/` functions and runs the actual Expo application against synthetic records. The feature is not implemented as a separate backend that must later be rewritten. Configuration is default-off and no remote deployment has occurred. See [the application setup and rollout checklist](strava-for-beer-rollout.md).

- Stable people/auth bindings, live-session ownership checks and the Better Auth component are installed in the real application. Native clients use the supported Expo integration with verified SecureStore writes; browser clients use supported HttpOnly cookies and serialize guest creation across tabs. The app creates an anonymous session lazily and restores the same owner on reload. A missing/expired/changed identity never silently overwrites its predecessor. Recovery and transfer screens remain unfinished.
- Real authenticated friend invitations, one-use explicit acceptance, removal, mute and bidirectional blocks are implemented. Check-ins default to private, keep occurrence time and historical venue names, and establish fresh presence only for recent deliberate sharing. Server publication revisions prevent re-added friends from reading older sharing. Personal history is paginated and deletion leaves a retry tombstone.
- Real Ghost policies use frozen IANA nights and durable hidden intervals. A separate durable local restriction queue blocks disclosures until acknowledged, survives restart, retains the original night across 06:00, and fails closed on storage errors. A returning guest can queue a restriction even when session reconnection is offline. Restrictions are idempotent; relaxation requires the current server revision. The offline visit journal and linked group migration described below now extend this queue; their checks do not waive native or pilot admission gates.
- `GAUTE_SHARING_ENABLED` is a separate default-off disclosure switch. It suppresses social activity/event reads and new disclosures while authentication, private visit logging/history and privacy restrictions remain usable. It does not substitute for the separate calendar publishing gate or for fixing older group APIs.
- Private events, scoped external claims, explicit audience consent, RSVP/reconfirmation, organizer edits/cancellation, member removal, persistent inbox and current-revision reminders are implemented in the real backend. Date-only plans retain their date; timed forms reject nonexistent local times and preserve the selected DST occurrence when edited. Reminder preferences are private. Actual Tonight, venue, friends, inbox, history and event screens use these APIs.
- Google Calendar has a real authenticated consumer authorization action, PKCE/state callback, dedicated destination provisioning, protected grant installation, verified connection status and connection UI. Eligible event mutations update the shared durable worker. Disconnect explicitly keeps entries, fences writes and durably revokes permission. Failed setup cleanup is fenced and tracked; pending/blocked cleanup prevents a newer grant from being revoked by old work. Lost provider exchange/secondary-calendar creation responses remain genuine recovery limits, described in the rollout checklist. The complete consumer flow has not yet had live Google or native authorization verification.
- Apple Calendar is unavailable in both server registration and the consumer status/UI. No EventKit fallback, app-specific password or manual subscription workaround was substituted. Approval request `8T6A6G7R4T` is pending.
- `scripts/validate-social-auth.mjs` starts and removes the pinned local backend, ignores inherited deployment selection and accepts no remote target. `--regression` loads the real application and runs its API/compiled hosting checks. `--application` additionally holds a same-origin actual-app preview for 30 minutes; `npm run preview:social` exports/serves that app locally. The older minimal auth fixture is retained only for lifecycle/fault/transfer checks and reuses the application's person ownership implementation.
- `scripts/validate-google-calendar.mjs` previously passed the separate live Google adapter proof, including offline refresh, CRUD, deletion of only its temporary calendar and grant revocation. Its success is not claimed as proof of the complete consumer connection flow.

Availability, destinations, explicit “I’m coming” intention and bounded personal/friends maps are also implemented. Intent never creates a visit or physical attendance; ETA expiry never assumes arrival. A scoped Ghost exception reveals only the selected status. The offline journal and linked group privacy are implemented and locally proven below. Targeted meetup refinements, native social push/quiet preferences, retention/restore policy, moderation operations and operational rehearsals remain current-release work. Authenticated export/support/deletion passed the actual API, browser and Android paths recorded below. Account merging, full multi-device sync, recovery, text recaps/reactions and community publication remain unfinished requirements of the complete phased plan. This work is not rollout-ready merely because the implemented paths pass tests.

### Friends navigation and safety

The user chose a dedicated **Friends** tab immediately after Tonight. It owns
friend-shared check-ins, availability/destinations and entry points to the friends
map, activity inbox and `/manage-friends`. Tonight retains invitations, upcoming
private events, calendar connection and existing evening/group planning. Both
reuse the same Ghost controls/queue; tab navigation cannot enable sharing. Active
Ghost expiry/timezone remains visible, and extended privacy details can expand.
The social feature flag controls tab exposure. The hosted app shell/offline route
matcher includes the social screens and private event paths without serving API
paths as app pages. Private visits/history and privacy controls do not require a
public display name; a deliberate friend publication still does.

Person reports, owner-only receipts and paginated block management now exist in
the real backend/UI. Reports are idempotent, bounded, retain only authorized
context and scrub reusable links/credential-like evidence. Event reporting cannot
enumerate hidden membership or capture newly edited event text after removal.
Review/suspension/resume APIs are internal only. Suspension withdraws live sharing
while private history/privacy controls remain usable; resuming does not backfill
old publication. Blocking retains the original chosen label rather than fetching
a blocked person's later name; unblocking never restores friendship. Resolved
report evidence expires after 90 days. A named moderation owner, triage procedure
and operational rehearsal remain release requirements.

## Dependency and routing findings

The application declares Expo `~58.0.16`, React Native `0.88.0`, React `19.3.0`, and Convex `^1.47.0`. SDK 58 reference, SecureStore, Calendar, background-task docs and the Expo documentation index were consulted before this work.

Runtime pins are `@convex-dev/better-auth@0.12.5`, `better-auth@1.6.33` and `@better-auth/expo@1.6.33`. The Convex component declares Better Auth `>=1.6.11 <1.7.0`. The supported Expo client and SDK-compatible `expo-web-browser@~58.0.6` are now application dependencies; the latter is registered through app configuration and requires a development/native build. The Google Node adapter uses `google-auth-library@11.3.1`. Installation used Expo's package command; no generated native directories were edited. Native session/authorization verification is still a release gate.

The initially documented Better Auth 1.6.15 patch was not retained: audit identified [GHSA-qq9h-g4jm-xgf3](https://github.com/advisories/GHSA-qq9h-g4jm-xgf3), patched from 1.6.22. Neither affected passwordless plugin is enabled in the fixture, but the candidate was moved to 1.6.33 and revalidated. Npm initially tried to resolve an incompatible optional Vitest 5 peer. A scoped `better-auth.vitest=4.1.9` override selects a version inside Better Auth's supported peer range. No `--force` or `--legacy-peer-deps` was used. Existing application dependency audit findings remain; no broad unrelated upgrade was made.

The production Caddy configuration strips `/convex-http` before sending HTTP actions to port 3211. Better Auth matches its public base URL path. The fixture restores the prefix in the HTTP-action adapter, and the local harness exercises this with a real stripping proxy and backend. The generated JWT issuer/JWKS route works through this arrangement, including after a backend restart. Production TLS/cookie attributes, Caddy itself, cross-origin/native callbacks and provider redirect configuration are not established by this HTTP proof.

## Auth evidence and remaining risks

`npm run test:social-auth -- --regression` passed these checks against the pinned self-hosted backend:

- Guest creation, repeat-create rejection, stable ownership on repeated initialization, client recreation and backend restart.
- A different guest, a public person ID, a missing cookie jar and a call to an internal linking function do not grant ownership. Cookie-authenticated writes from an untrusted origin are rejected.
- A still-valid aged session renews without changing its user or domain identity. The fixture proposes a 30-day sliding session with a one-day renewal threshold; this is not a decided public guest-longevity policy.
- Expired sessions and signed-out sessions cannot read private records, even with an earlier still-valid JWT. Expiry is not treated as a supported credential-recovery mechanism.
- The real anonymous plugin changes the auth user during linking while the domain person ID and private record remain stable. Replaying the mapping callback is idempotent.
- A conflicting existing destination identity is rejected without overwriting either person's private record. This safely rejects the conflicting identity; it does not implement the required deliberate merge/switch flow. That flow must preserve both owners’ data and privacy choices.
- The real Better Auth one-time-token primitive requires an authenticated source and rejects a repeated claim. Testing also establishes that it copies the **same source session**, so source revocation revokes the destination too. It is not sufficient on its own for the plan's transfer-and-acknowledgement protocol. This was tested in the fixture rather than assumed from the plugin's name.
- `validation/social-auth/convex/transfer.ts` separately prototypes a three-minute, single-claim guest transfer between independent Better Auth sessions. The authenticated source issues a hashed capability outside ordinary invitations; the fresh authenticated destination confirms it, then acknowledges after credential persistence. Ownership and source-session revocation commit together. Real backend tests cover retries/lost responses, rejected existing destination data, failures after component revocation rolling back both databases, expiry, cancellation and competing claims. This proves server behaviour, not secure app-link delivery, genuine native vault writes or the consumer confirmation UI. The fixture-only acknowledgement fault flag must not become a production API.
- Discarding the destination cookies after a successful link leaves the authenticated source usable. Better Auth's default anonymous-user deletion was disabled for this candidate, and the source mapping is retained. Source sign-out is separately tested to revoke its access. This avoids stranding the source on a lost response; it does not prove the eventual multi-device session-management/deletion policy or web-to-app transfer protocol.
- The existing compiled application hosting/Convex integration suite passes, including 24 live clients. This is regression evidence, not proof that legacy group projections enforce future Ghost/block policies.

Collaborative Chromium checks independently established an actual HttpOnly browser cookie, a guest session and the same domain owner after page reload. Signing out retains the saved person and does not silently create a replacement. Android 16 Chrome on a fresh isolated emulator also created a guest, read its private record, then retained that same authenticated owner after the browser process was force-stopped and reopened. These proofs used local HTTP origins and synthetic data. Supported production browser restrictions, actual native vault persistence, denied/failed vault writes, native renewal, reinstall/storage loss and real provider redirects remain pending. Mobile browser evidence is not counted as native SecureStore evidence.

Both pre-existing emulator serials had older agent-device locks, so their sessions were left intact and their originally powered-off state restored. A separate `Gaute_Strava_Phase0_QA` AVD was created on serial `emulator-5560` for the browser proof. Its initial System UI ANR and Chrome first-run screens were cleared before testing. This temporary AVD is removed after verification. The application itself was not opened against the production backend.

The linking callback uses a **test-only email/password account** to exercise Better Auth's supported plugin transition. No signup screen is introduced in Gaute. This is not evidence of Apple/Google authorization, provider restoration or a safe interrupted merge across real social records. The internal fault-injection functions must never be copied into the application backend.

## Calendar validation path

Google and Apple are to share one backend sync workflow, as requested in the follow-up discussion: common event rules, durable jobs, status, retries, reconciliation and withdrawal, with separate provider authorization/API adapters. The independent Google OAuth script remains validation tooling. Apple's approved API and access must be proven before implementing its adapter. EventKit is not being introduced as a second automatic writer for the same commitments.

Google's documented [app-created calendar scope](https://developers.google.com/workspace/calendar/api/auth) supports a dedicated calendar and event management without requesting general calendar access. [Calendar insertion](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert) and [deletion](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/delete) list that scope. The live proof below now establishes a real grant, offline refresh and those dedicated-calendar operations; it does not complete the consumer connector.

The local test setup is:

1. Use a test-only Google OAuth **web client**, in testing mode, with Calendar API enabled and the account added as a test user. Register `http://localhost:4792/oauth/callback` as a redirect URI. Download its client JSON into an ignored private directory. Client configuration is developer test setup, not a proposed consumer workflow.
2. Run `npm run test:google-calendar -- /absolute/path/to/test-client.json` and open `http://localhost:4792`.
3. Choose **Connect calendar**, then complete Google's required authorization. The proof requests no Gaute recovery connection and no email/profile scopes.
4. After the clean authorized page appears, close the proof tab. Thirty seconds later the local server refreshes its credentials and runs the calendar operations independently of the page. It checks a stable provider event ID, duplicate insertion rejection, a date-only exclusive end date, a schedule update and cancellation. Keep the server running until cleanup and revocation finish.
5. Review `output/google-calendar-proof.json`. It contains redacted check results. Credentials stay in process memory. If cleanup fails, private recovery metadata identifies only the calendar created by that run. Success does not establish durable production jobs, full disconnection/conflict policies, mobile OAuth redirects, provider verification, or the event/RSVP/Ghost authorization layer.

The user offered Google/Apple account authorization and confirmed no physical iPhone is available. On 2026-10-22 the shared browser's existing Google login became available. Initially, a separate **Gaute Calendar Test** project (`gaute-calendar-test`) was created; the existing Citet project was not changed. Calendar API is enabled, the OAuth audience remains **External / Testing**, and the signed-in developer account was added as a test user. The web client **Gaute Local Calendar Proof** has only `http://localhost:4792/oauth/callback` registered, no JavaScript origins, and no AI-agent designation. Its configured data access is only `calendar.app.created`.

The initial client configuration was stored privately at ignored `output/private/google-calendar-test-client.json` and has since been removed following deletion of that test project. The current client is **Gaute Local Development**, in the new general-purpose **Gaute** project `gaute-apps`, with private configuration at `output/private/gaute-apps/google-calendar-client.json` (directory mode 0700, file mode 0600). It retains only the localhost redirect and the exact calendar scope. The OAuth audience remains External / Testing while consumer authorization and verification are incomplete; that status belongs to the development authorization setup, not a restriction on the project’s future Google services. Preview downloads did not deliver a file, so the visible client configuration was transferred directly from the owned Google Cloud tab to a bounded loopback receiver that checked the console origin and exact project/redirect before writing it. No provider refresh grant or app deployment is configured in the application backend.

The first real browser attempt caught a harness issue: `Referrer-Policy: no-referrer` causes a basic form POST to send a null origin, and the existing origin check rejected it. The landing page now uses `same-origin`; other responses retain `no-referrer`, and strict origin, state, PKCE and cookie checks remain. This behaviour is documented in [MDN's referrer-policy reference](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy). The restarted proof reached Google's account chooser successfully.

After that harness fix, lint, formatting, typecheck and all **694 unit tests** pass again. Direct HTTP checks still reject both an unrelated origin and `Origin: null` with 403; the actual browser form reaches Google successfully. The script's syntax check and `git diff --check` pass, and the original plan's SHA-256 remains unchanged. No build, push, remote app deployment or release was triggered during this Cloud setup step.

At the user's direction, the requested signed-in account was selected and Google's consent completed for the initial **Gaute Calendar Test** proof. After moving the setup to **Gaute** (`gaute-apps`), `npm run test:google-calendar -- output/private/gaute-apps/google-calendar-client.json` passed the same live proof again, with a fresh grant and its own cleanup/revocation. Redacted local evidence is `output/google-calendar-proof.json`, with `complete`, `cleanup` and `revoked` all true and these eight checks:

- Google's returned token scopes were exactly `calendar.app.created`, with an offline refresh credential.
- The authorization tab was closed before the delayed server job; offline credential refresh succeeded without that browser session.
- A new secondary calendar was created with that scope, separate from the primary calendar.
- The application Google adapter created a date-only entry with the correct exclusive end date, rejected duplicate insertion and reconciled the same revision without changing its ETag.
- A conditional update changed the entry to an explicit timed schedule while preserving its provider ID and applying the new revision.
- Cancellation removed the managed entry without reopening the authorization tab.
- Only the secondary calendar created by this proof was deleted.
- Google accepted revocation of the test authorization. Access and refresh tokens stayed in process memory and were not installed in Convex or saved to disk.

The user subsequently requested a new general-purpose project named Gaute with ID `gaute-apps`, replacing the Google functions of the pre-existing `gaute-beer` project. Both accidental projects, `gaute-calendar-test` and `gaute-beer-app`, are verified `DELETE_REQUESTED`. The replacement Firebase/FCM/Play setup and the remaining installed-Android cutover requirement are recorded in [Google Play setup](google-play-release.md#google-project-migration). Citet was not changed.

This is a real Google browser-consent/server-API proof using the application's adapter and reconciliation routine. It is not an end-to-end mobile connection or an actual Convex-to-Google production run. It proves one immediate offline refresh, not long-duration credential validity, observed refresh-token rotation, revoked-grant detection/reconnection in the application, or provider delivery to a physical iPhone. The separate disposable Convex fault suite covers worker scheduling/restart/race behavior with its controlled provider. The authenticated consumer callback, dedicated-calendar provisioning service, event/RSVP/privacy wiring, full credential lifecycle and Apple integration remain required.

[Expo SDK 58 Calendar](https://docs.expo.dev/versions/v58.0.0/sdk/calendar/) supports native calendar/event management and requires a development build. Full and write-only permissions differ; write-only access does not establish calendar enumeration/creation or later reconciliation. Actual OS permission scope and managed-event updates/deletion must be tested on the selected iOS versions.

[Expo background-task documentation](https://docs.expo.dev/versions/v58.0.0/sdk/background-task/) states that tasks stop after a user kill, and iOS background tasks require a physical device. Therefore an EventKit writer plus a background task is not evidence of reliable force-quit updates. This limitation does not apply to an authorized backend calendar writer. The deeper [Apple backend investigation](./apple-calendar-integration.md) found Apple's official iCloud OAuth pilot interest form, inspected it in the shared browser, and confirmed Calendar can be requested separately. On 2026-10-22, at the user's explicit request, the form was submitted for **Gaute**, its verified existing App Store listing, and **Calendar only**. Apple confirmed receipt as `8T6A6G7R4T` and said it would review and contact the developer. Pilot admission, actual Calendar write access and credential/device lifecycle tests remain unproven; submission is not approval. Sign in with Apple is not calendar authorization. App-specific passwords, copied subscription links, manual exports and private iCloud web APIs remain excluded.

Cloud-device alternatives were checked rather than assuming an iPhone must be owned locally:

- [BrowserStack's native Calendar support](https://www.browserstack.com/docs/app-live/app-management/native-apps) requires Team Pro/Enterprise Pro and beta access, and explicitly excludes iCloud accounts. It can be useful for some native calendar tests but does not satisfy the iCloud acceptance proof.
- [Sauce Labs' device restrictions](https://docs.saucelabs.com/mobile-apps/real-device-cleaning/) allow Apple ID sign-in only on private devices. This is a possible physical-cloud route with the necessary account/device access and a separate test IPA. No such access or build has been provisioned, and no purchase, cloud build or release has been triggered.

## Shared calendar worker proof

`npm run test:calendar-sync -- --regression` passed on the pinned disposable self-hosted backend. The local HTTP provider uses a fresh in-memory store and synthetic credentials, performs real network requests from scheduled Convex Node actions, and implements conditional writes with ETags. It is not an imitation Apple authorization endpoint, an iCloud service or a working Google adapter. The fixture's internal input mutations are inaccessible to ordinary clients; they do not provide the future consumer event API.

The shared worker proof covers:

- Creating, updating and cancelling one stable managed entry, and reconciling an already-applied revision without another write.
- A provider committing a write and dropping its response: retry reads the existing entry rather than creating a duplicate.
- Transient service failures, bounded retries and an explicit blocked state after exhaustion.
- A newer event revision arriving during a remote read: authorization/revision is checked again before writing the stale payload.
- Visibility withdrawal while an HTTP write is already in flight: its completion cannot acknowledge the newer revision; subsequent work removes the managed entry.
- Disconnect before queued work, explicit reconnect, provider revocation and a late authorization failure from an older connection generation.
- Conditional-write conflicts and an unrelated provider entry at the expected address: the latter remains untouched and synchronization is blocked.
- Worker failure after the provider commits but before acknowledgement: the durable intent is recovered and reconciled without another write.
- Scheduled work across an actual backend restart, with no browser/native session or manual recovery call. An initial run exposed a failed scheduled action before its claim mutation ran. Adding a periodic internal recovery mutation resolved the gap; relying only on the original action would lose that work. This matches [Convex's action retry limitations](https://docs.convex.dev/scheduling/scheduled-functions#error-handling).

The initial prototype has been replaced with the application implementation. Production records support multiple events per connection, canonical date-only/timed projections, monotonic source revisions, desired/applied revisions, leases, periodic reconciliation and encrypted grant storage. The local fixture accelerates recovery to two seconds and explicitly advances stored retry/lease deadlines for failure tests; application code uses a one-minute recovery cron, two-minute leases and up to eight backoff attempts. Unit tests cover multiple events, rejected revision reuse, credential binding/key rotation, default-off/Apple gates, redacted status, all-day exclusive ends and exact timed instants. A test visibility input is still not enforcement of the plan's real Ghost/block/audience rules.

External HTTP side effects cannot commit atomically with a Convex mutation. The updated network proof also holds an accepted provider write, terminates the worker by restarting the backend, acknowledges a withdrawal while the provider still has no entry, then lets the old request commit. Periodic reconciliation of the retained withdrawal removes that late write. This proves that specific race with the application algorithm; it does not promise instant recall or prove Apple's API semantics. Reconciliation currently runs every fifteen minutes, with a proposed seven-day cleanup horizon; those timings and the complete retention/deletion policy require pilot review. Metadata is not automatically deleted when a row stops reconciling. Provider outages, permanent conflicts, credential loss and writes beyond the retained horizon remain explicit limits.

The expanded calendar/auth/transfer proof and compiled application integration pass, including 24 live clients. Its local log is `output/strava-calendar-sync.log`; the harness removes its provider, container, volumes and temporary credentials. The root application schema, indexes, cron and Node modules were compiled/loaded only into that disposable backend; generated API types were refreshed there. The live Google adapter proof is recorded above; live consumer OAuth/provisioning and Apple pilot access remain separate gates. No remote app deployment or native calendar module change occurred.

## Application calendar backend contract

Public consumer actions derive ownership from the live authenticated session; no public person/owner ID grants authorization. Internal credential installation remains inaccessible to ordinary callers. `calendarAuth.begin` issues the exact Calendar scope and an encrypted PKCE verifier bound to one expiring state. The callback checks the initiating session/person, consumes the state once, retains an encrypted returned grant before provisioning and reports connected only after the verified destination and credential install commit. Browser/native returns contain neither OAuth codes nor invite capabilities.

`EventModel` computes the allowed title/date/place/ordinary authorized URL projection in the event transaction. Confirmed upcoming owned or accepted events synchronize; removal, withdrawal and cancellation remove eligibility. Moving date/time labels an older positive response as needing reconfirmation. No RSVP creates attendance, presence or a heatmap contribution. Notes, recipient lists, private responses and current Ghost state never enter the provider projection.

`CalendarSync` retains stable provider mappings, monotonic revisions, conditional writes, leases, retries and withdrawal reconciliation. The consumer status returns safe states, never credentials/account identifiers. Disconnect supports the explicitly labelled **keep existing entries** policy. Removing provider entries during identity deletion, an optional remove-on-disconnect policy, authenticated data-request/deletion integration and lifecycle/operator UI are not complete. In-app data download/export UI is required and remains unfinished.

Failed-consent cleanup retains protected credentials until acknowledged, deletes only a known calendar created by that uninstalled setup, and never deletes a destination being reconnected. Failed reauthorization fences the old connection before revocation; another authorization is blocked until cleanup completes. An uncertain code exchange without a returned credential is blocked, not assumed grant-free. This requires an operator recovery path before rollout; see the checklist. Live consumer flow/reconnect/long-duration token evidence remains pending.

The worker always uses the common reconciliation routine in `server/calendar/model.ts`. The Google adapter refreshes server credentials with Google's client library, uses fixed non-secret event IDs, verifies managed-entry markers, uses [ETags for conditional updates/deletions](https://developers.google.com/workspace/calendar/api/guides/version-resources), handles insertion conflicts by reconciliation, emits correct date-only exclusive ends, and sends no attendees/invitations. Token-event handling is attached before refresh, including the pinned library's restoration of the original refresh token in its returned credentials; a changed credential is persisted before calendar work. Credential updates compare both connection generation and previous ciphertext, so a stale refresh cannot overwrite a newer grant. These paths have deterministic tests; the live proof additionally establishes an immediate offline refresh and accepted test-grant revocation. Long-duration renewal, observed refresh-token rotation and application reconnect handling still need live proof. An externally removed provider entry stays suppressed for its current Gaute source revision, including across retries/reconnection. A later material change to the eligible Gaute calendar projection creates a new provider ID and retains cleanup for the old one; retrying the unchanged revision never repeatedly recreates a removed entry. Republishing a withdrawn commitment also creates a new ID. Google errors distinguish retryable throttling/service failures, required reconnection and permanent conflicts. The real-authorization harness calls this same adapter and reconciliation routine and has now passed against Google, with the authorization tab closed before server operations.

The production adapter registry currently supports Google only. Apple registration fails as unavailable even with the gate enabled, pending request `8T6A6G7R4T`, approved scopes/protocol and actual backend access. No EventKit fallback or app-specific-password connector was introduced. Apple will implement the same adapter contract if its approved capabilities permit it.

Configure server values privately on the **Convex backend**, not as public Expo variables: `GAUTE_SOCIAL_ENABLED`, `GAUTE_SHARING_ENABLED`, `GAUTE_SOCIAL_WEB_ORIGIN`, `BETTER_AUTH_SECRET`, `GAUTE_GOOGLE_CALENDAR_REDIRECT_URI`, `GAUTE_CALENDAR_SYNC_ENABLED`, `GAUTE_GOOGLE_CALENDAR_CLIENT_ID`, `GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET`, and `GAUTE_CALENDAR_TOKEN_KEYS`. The keyring shape is `{"active":"<key-id>","keys":{"<key-id>":"<base64-encoded-32-byte-key>"}}`. Ciphertexts use random AES-256-GCM nonces and authenticated owner/provider/destination binding. Retain earlier keys until every credential encrypted under them has been rewrapped; automatic key retirement/bulk rotation is not implemented. The default-off gate permits explicit withdrawal work but rejects new publication/grants. Keep it off until the person, consent, provider and pilot checks pass. `.env.example` contains empty configuration names only; no real credentials were configured or requested in chat.

## Phase gates and next implementation work

Phase 0 cannot yet be marked complete. Remaining current-release proofs are native guest storage/lifecycle, secure app-link delivery and native persistence for guest transfer, a production-equivalent auth origin and provider configuration, authenticated consumer Google calendar consent/provisioning and full lifecycle handling beyond the passing provider proof, with Apple remaining disabled pending approved access and provider validation. Optional provider recovery, account merging and full multi-device sync remain required phased implementation work, including their own interruption and privacy checks. Losing a credential must keep local plans/history available for an explicit transition. The server transfer proof cannot substitute for the actual app/browser handoff or for preserving pre-existing local-only destination history. Transfer rate limits, cleanup/retention and integration with group capabilities also remain required before production.

Before phase 1 social exposure, finish possession-proven membership links and server-owned privacy/block projections in `convex/model.ts` group snapshots, private ratings, actor-bearing bookkeeping, notifications and push delivery. Stable-person/auth mappings and new social clients now exist, but legacy group capabilities must not be treated as person credentials or inferred from matching names. Do not republish old group history.

Phase 1 must additionally complete and prove audience-before-sharing, private visits/history, the frozen night expiry, friends map/list, Ghost activation/revision/history withdrawal/no-backfill, offline privacy ordering, safe legacy projections, inbox, mute/block/report, authenticated guest data export/requests/deletion, jobs, restored backend backups and the server-controlled emergency sharing switch. A UI-only Ghost toggle is not an acceptable internal slice.

Phase 2 must finish and prove the implemented private events and browser joining, RSVP ownership and reconfirmation after rescheduling, future plans surviving 06:00, reminders racing updates/withdrawal, independent calendar consent and automatic reconciliation, activity/map bounds, and idempotent evening conversion. A provider CRUD proof does not itself supply these event semantics.

Public pilot admission also needs explicit support/moderation ownership, written retention/deletion rules, performance/operational limits, rollback/restore and kill-switch rehearsals, current privacy/store disclosures, and consent-compatible pilot success criteria agreed before invitations. These are incomplete work, not technical-platform impossibilities. Do not admit groups merely because unit tests or the auth fixture pass.

## Verification record

Completed locally before the live-provider test work:

- `npm run lint`
- `npm run format:check`
- `npm run typecheck`
- `npm run check:unused`
- `npm test` — 678 passed, none failed/skipped.
- `npm run build` — compiled Node server and Expo web export; no publication.
- `npm run test:social-auth -- --regression` — real isolated auth proof and existing compiled hosting integration passed; disposable backend removed.

The earlier local check pass, before the shared calendar backend and live Google proof, included the added Google harness, transfer fixture, browser proof and documentation: lint, formatting, types, unused checks and all 678 unit tests pass. The expanded auth/transfer proof and compiled hosting integration also pass; `npm ci` succeeds with the candidate lockfile. At that point the Google harness had a syntax check but no live provider pass. The later passing Google evidence is recorded above; Apple remains unproven. Local logs and build products are under ignored `output/` and `artifacts/`. No production data is used by the auth/regression fixture. No push, remote deployment, OTA or production native release has occurred.

After the shared calendar worker addition, lint, formatting, types, unused checks and all 678 unit tests were rerun. The combined `test:calendar-sync -- --regression` command passes the new live local-provider fault cases, existing auth/transfer checks and compiled hosting regression. This is additional phase 0 evidence, not completion of the real provider or public-pilot gates.

After implementing the application backend, all **694 unit tests** pass, along with lint, formatting, types, unused checks, the Node/web build, the updated local-provider fault suite and compiled hosting integration (24 clients). The updated dependency lockfile also passes `npm ci`. Those backend checks cover the real shared worker and deterministic Google adapter requests; the subsequent live Google proof is recorded above. Authenticated consumer connection/provisioning, full event/privacy wiring, long-duration credential/reconnect handling and the Apple approval/device proof remain pending. The original plan's hash is unchanged, and no push, remote deployment or release has occurred.

## Primary references

- [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) and [documentation index/corrections](https://docs.expo.dev/llms.txt).
- [SDK 58 SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/).
- [Convex Better Auth Expo integration](https://labs.convex.dev/better-auth/framework-guides/expo), [supported plugins](https://labs.convex.dev/better-auth/supported-plugins) and [transaction boundaries for triggers](https://labs.convex.dev/better-auth/features/triggers).
- [Better Auth anonymous linking](https://better-auth.com/docs/plugins/anonymous) and [session management](https://better-auth.com/docs/concepts/session-management). Actual tested behaviour is tied to the pins above rather than inferred from newer documentation.
- [Better Auth one-time tokens](https://better-auth.com/docs/plugins/one-time-token), tested as a primitive and not accepted as a complete app handoff.
- [Google server-side OAuth and offline access](https://developers.google.com/identity/protocols/oauth2/web-server) and [supported Node auth library](https://docs.cloud.google.com/nodejs/docs/reference/google-auth-library/latest).

## Actual app evidence, 22 October 2026

The real application API proof passed anonymous ownership, one-use friends, Ghost withdrawal/no-backfill, private history, event access/RSVP/reconfirmation, explicit external event claims, member removal/inbox withdrawal and consumer Calendar state/PKCE/revoked-session rejection. Its provider configuration is synthetic: it makes no Google token exchange request.

An actual mobile-width Expo web build passed guest creation, stable ownership after browser reload, private date-only event creation and confirmation. Browser evidence is in ignored `output/strava-browser-proof.json`, with screenshots in the same directory. The first T3 Preview inspection timed out twice; the fallback browser found a test locator matching two route elements, which was corrected. No JavaScript page errors were recorded on the passing run. That initial run precedes the subsequent offline queue/calendar cleanup changes; those require rerun before claiming complete UI verification.

Android is available locally through T3's emulator, but the isolated Expo Go native-storage probe stalled at splash and did not prove credential persistence. The Expo Go attempt was cleaned up. A subsequent **actual application development build** succeeded with SDK 58 through Expo's generated native project, without handwritten native edits. The Android 16 emulator then passed guest creation, verified SecureStore writes, automatic same-owner restoration after a full app stop/restart, restoration of acknowledged indefinite Ghost mode, a private visit during Ghost mode and the personal visited map. An offline Ghost request also survived app restart as explicitly pending. The local backend's automatic timer expired before the native reconnection acknowledgement step, so that step is not claimed as passed; the equivalent browser path passed. Native testing found and fixed a duplicated sibling React key on the venue screen. Only the newly installed development app and our port forwards were removed afterwards; pre-existing released apps were retained. Evidence is `output/strava-native-proof.json` and its listed screenshots. iOS simulation is unavailable on this Linux host and no physical iPhone is available. Native expiry/revocation, provider linking/handoff and iPhone runtime/permission behaviour remain QA gates.

The first real social/event implementation passed 734 unit tests, required lint/format/type checks and unused checks. Further offline privacy, separate sharing-gate, calendar consent cleanup and reminder/DST tests were then added. Their final verification result must be recorded after the current checks finish; this entry does not claim that an earlier pass covers later changes.

The subsequent full check pass includes **753 unit tests**, lint, formatting, types and unused checks, a local Node/web build, and `test:social-auth -- --calendar --regression`. The combined integration covers actual scheduled calendar failures/restart/withdrawal, auth/transfer primitives, root application APIs and compiled hosting (24 clients; this is not a realistic social-graph/map performance test). `npm ci` succeeded; its existing audit findings were not represented as fixed. Additional cache validation changes require their final checks before completion. No push, remote deployment, OTA or production release has occurred.

The Friends-tab and person-safety pass includes **763 passing unit tests** (none
failed/skipped), lint, format:check, typecheck, unused checks, the local Node/web
build and `test:social-auth -- --calendar --regression`. The isolated integration
checks actual report privacy/idempotency, rejects public moderation calls,
retains the original block label after a profile edit and keeps friendship
removed after unblock; compiled hosting passes with 24 clients. Browser checks
verify four usable tabs at 320px, direct Friends/manage/safety reloads, separation
of friend activity from event planning, shared Ghost state between tabs, offline
pending/restart/acknowledgement and private event creation/confirmation. A
separate two-person browser flow verifies explicit friend acceptance, destination
audience preview, reactive destination list/map access and Ghost withdrawal with
no backfill. These are synthetic local users, not public pilot participants.
The new navigation has not had a fresh installed-native run; the earlier Android
session/map evidence remains scoped to its tested build. Apple stays disabled.
The original plan hash remains unchanged. No push, remote deployment or release
has occurred.

## Offline journal, group privacy and data access implementation

The owner/origin-scoped visit journal now durably stores original operations,
private history and restrictive delete/withdraw fences. It verifies writes by
reading them back, serializes cross-tab/native writers, flushes restrictions
before disclosures and retains unresolved operations instead of silently
changing their audience. Shared visits older than five minutes need review;
finished nights never become fresh arrivals. Saving an unresolved visit privately
first fences the original operation on the server. History revisions and
owner-only reconciliation prevent another device's deletion from being revived
by an older cache. The cache explicitly covers the latest 500 visits, with at
most 100 pending creations and 200 total operations; the online history remains
paginated beyond that cache.

The actual offline browser proof passed saving without a public name, fully
offline history, deletion surviving restart, pending private visits on the
personal map and same-owner/original-time replay after reconnection. Evidence:
`output/strava-offline-browser-proof.json`. Preview testing can opt into the real
production offline worker with `GAUTE_PREVIEW_OFFLINE=1 npm run preview:social`.
The default preview worker is inert; its earlier failed route navigation is not
accepted as an offline product proof. The actual Android development app additionally passed a disconnected private save,
full process restart, same-owner/original-time reconnection and verified native
export saving. Evidence: `output/strava-data-native-proof.json`.

Group membership adoption proves actual member-secret possession and refuses
conflicting stable identities. Names and organizer/admin roles do not grant
person ownership. The app binds all remembered memberships before acknowledging
a queued Ghost restriction. The legacy server projections also enforce current
blocks, Ghost intervals, permanent unblock/moderation cutoffs and original night
expiry. Counter contribution runs prevent a fresh increment from republishing
withdrawn/private old counts. Ratings, routes, authored notes, actor-bearing
round bookkeeping and queued push are checked at read/delivery time. Push text
is generic. A bare invite, including one opened by an unrelated authenticated
person, grants no linked member attendance. A scheduled expiry and indexed cron
recovery invalidate live subscriptions at the night boundary.

The actual root API proof passed membership ownership, legacy Ghost rejection,
exact-audience action approval and block/unblock no-backfill. The actual browser
flow passed group creation/adoption, acknowledged Ghost after adoption and an
explicit review of a queued selected stop while Ghost stays on. Evidence:
`output/strava-group-browser-proof.json`,
`output/strava-group-backend.log`. The initial browser run caught a lazy guest
connection race and a blank nested safe-area modal; both were corrected using
lazy authenticated group access and the repository's shared modal wrapper.

An authenticated guest data export now pages explicit owner-only allowlists for
profile/privacy, visits/places, relationships, event responses and authored group
content, reports and safe calendar connection summaries. It excludes reusable
credentials, invitation hashes/provider identifiers and other members' private
scores. It includes local private plans and pending visits without supplying an
identity backup/import format. The native implementation writes and verifies a
JSON file in a user-selected directory through SDK 58 FileSystem; web uses a
local download. Android saving passed the actual system folder picker and JSON
readback; iOS remains unverified because no physical iPhone or macOS simulator
is available. The device collector
fails explicitly above 50 MiB or on a repeated cursor rather than saving a
partial export. An authenticated guest can submit an owner-only access/correction
request and read its operator response; operator handling and the larger-export
procedure remain operational gates.

Tracked identity deletion passed the actual root API and mobile browser flow,
including live-session revocation, other-person preservation and reload without
a replacement guest. Evidence: `output/strava-data-api-proof.json` and
`output/strava-data-browser-proof.json`. The actual Android development app also
completed server cleanup, verified local clearing and retained the receipt after
a full process restart (`output/strava-data-native-proof.json`). The first native
run outlasted the isolated backend timer before acceptance; its durable request
stayed fail-closed. The successful rerun used a fresh guest on a longer-lived
local backend. No real calendar grant was involved in native deletion. It tombstones ownership before bounded cleanup, cancels and
redacts owned plans, erases group access, revokes auth sessions/accounts and
removes personal records. A separate minimal receipt tracks cleanup after
session revocation; it cannot restore identity or access records. Calendar
entries drain before grant revocation, retaining the existing seven-day
late-write cleanup horizon. Lost provider permission or uncertain grants block
completion explicitly. Domain tests cover bounded progress, other-person
preservation, credential retention until cleanup and failure when remote erasure
cannot be proved. Open safety evidence, cancelled third-party planning records,
backup ageing and restore-ledger handling still need the complete retention
implementation and operational proof. These must not be represented as complete
by a passing deletion unit test.

The current broad unit pass contains 801 tests, including the additional
invite-viewer, event-link, durable-departure, status cancellation and bounded
revision-probe cases. Lint, typecheck, formatting, unused-code checks and a fresh
Node/web release build passed. The combined calendar worker crash/restart proof
and actual root API/24-client compiled integration passed. The follow-up root
regression also passed the new operation-scoped status cancellation assertions.
An earlier direct hosted integration command used the default absent local port
3210 and failed to connect; the correctly configured isolated backend rerun
passed. No external backend was substituted. The plan hash remains
`b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`.
No push, remote deployment, pilot invitation or production release was made.

### Confirmed plans and durable departure

A confirmed upcoming event can now link to an evening through the organizer's
proven member credential and an exact audience review. The server records one
association atomically; retries retain it and a competing different group is
rejected. Event access grants no group capability. The event read exposes the
non-secret group key only to a currently proven, non-suspended group member.
Linking copies no event note, response or credentials, produces no attendance,
and changes no calendar schedule or revision. The organizer can create/open an
evening from Tonight, return to the event, review its current members and link
it. Other invited people join through an ordinary separately shared group invite.
The actual API proof and 19 event domain tests passed:
`output/strava-evening-departure-api-proof.json`, `output/strava-evening-tests.log`.
The mobile browser UI passed audience review, link and reopening the same
evening; screenshots were visually reviewed. Evidence:
`output/strava-evening-departure-browser-proof.json`,
`output/strava-event-evening-mobile.png`. Native event-link UI remains unverified.

Leaving a person-level visit now queues an owner-scoped departure in the verified
visit journal, ahead of further disclosure. It survives process/storage reloads
and targets the original operation ID. The server ends that visit only; a newer
check-in on another device is retained. An unknown/in-flight arrival is fenced
before any later creation, which can retain ended private history but cannot
restore presence or clear a newer availability. This differs from withdrawing
history: an already published visit keeps its original history audience when
leaving. Pending departure is labelled as waiting for connection, never as a
completed remote withdrawal. Unit race/storage tests and the actual root API
proof passed. Android also passed disconnect, full process restart, same-owner persistence
and reconnection into the original ended shared visit. Evidence:
`output/strava-departure-native-proof.json`. Group-audience integration is separately implemented and checked below.

For longer native QA, `GAUTE_PROOF_HOLD_MINUTES=90 npm run test:social-auth --
--application` keeps the isolated local root backend available for 90 minutes.
The override accepts integer values from 1 to 120 and still auto-cleans. The
private runtime descriptor includes its expiry; none of these commands load a
remote backend. No production release is authorized by a successful local test.

Status cancellation now also uses the verified owner-scoped privacy queue. It
stores the original availability/destination operation ID, survives restart and
runs before further disclosures. Server tombstones prevent unknown/in-flight
status creation; a delayed cancellation cannot erase a newer device's status.
A last-status display hint permits an offline stop from a venue screen and is
never used as authorization. Pending stop does not turn Ghost mode on. The hint
is removed during deletion. Domain and actual API checks passed; the actual mobile browser also passed offline stop, reload and reconnection
(`output/strava-status-browser-proof.json`). Native status-cancellation UI
verification remains pending.

The visit journal now probes the monotonic owner revision before re-reading
cached records. Unchanged history uses one small query each retry tick instead
of rereading up to 500 visits. Revision changes trigger batches of at most 100;
a revision changing during those pages forces another consistent pass. The
focused 201-record regression proves the unchanged and remote-deletion paths.

### Group-only visits and one live status

The venue visit control now offers the current evening's group separately from
friends. It displays the actual group members before saving and persists the
explicit preference in the owner-scoped verified journal. A group operation
stores an opaque proven membership ID and reviewed member IDs, never member
secrets. The server checks stable-person ownership, live membership, the current
audience and privacy revision. The resulting visit belongs to personal history;
it never grants friends access or contributes to community popularity.

A monotonic live-status revision now joins person-level and legacy group
projections. A newer private/friends/group visit or deliberate group presence
replaces older live venue disclosures. Leaving or withdrawing the current group
visit hides the linked legacy presence and pending arrival notification. An old
membership's negative update cannot clear a newer status elsewhere. Future
heading status also supersedes old group presence. Reusing an operation does not
create another visit, and old group replay requires review/private saving.
Domain tests cover membership forgery, changed audiences, personal-history
retention, replacement, departure, withdrawal and legacy/friends interaction.
The actual root API/compiled 24-client regression passed the group-only visit
path (`output/strava-group-checkin-root-regression.log`). The mobile browser
passed audience display, check-in, persisted explicit preference, departure and
labelled personal history (`output/strava-group-checkin-browser-proof.json`);
its screenshot was visually reviewed. Android also passed creation with notifications declined, explicit group
audience display, one confirmed group-only visit, verified persisted preference
and departure retaining the ended group visit (`output/strava-group-checkin-native-proof.json`).
The isolated emulator had disconnected and restarted with a System UI ANR; the
system dialog was recovered before this successful run. No physical iPhone or
iOS Simulator proof is claimed.

### Contextual Tonight stops and multi-user dev fixtures (2026-10-26)

An empty personal Tonight now shows its planning destinations without a Stops
heading or Add a bar action. Adding the first bar through Explore reveals the
personal itinerary; removing its last bar hides it again. An active shared group
keeps stop planning available even before its first bar. Existing closed,
left-evening and unavailable-group recovery states remain in place.
The six component regressions, all 1,041 repository tests, lint, typecheck and
format checks passed. Android verified the empty personal view, adding SIP Oslo
through the map and the populated shared view; screenshots are recorded under
`output/tonight-no-empty-stops-android.png`,
`output/tonight-first-stop-from-map-android.png` and
`output/test-crew-group-android.png`.

The bounded isolated phone backend also has a synthetic Maja/Jonas/Linnea test
crew, real member/friend/plan invitations and a separate test-only control page.
The page can add those synthetic members to a user-created dev group without
changing its admin. Its explicit activity action uses the current owner-scoped
group privacy API to publish peer counters, presence and rating votes, and to
refresh the synthetic plan replies and suggestion. No production groups or
users are modified. Public API checks verified joins, admin retention, votes,
reveal, end-evening, and rejection of production/view/incorrect invite origins;
see `output/test-crew-live-proof.json`. Fixture credentials and invitation
capabilities remain only in ignored private output. The page and database expire
with the current test session; they are not a permanent test environment.

### Quieter shared Tonight hierarchy (2026-10-26)

Tonight's header now keeps Ghost and Account; invitations and group activity
remain available in Group. The group name doubles as the itinerary heading,
with icon actions for adding a stop and opening its map. Peer beer totals remain
in Group rather than repeating below each stop. Later/visited group stops use
simple rows, keep venue access and management, and expose their ratings while
managing the row. The immediate destination keeps its card with a smaller travel
action. Plans retains New plan while moving Inbox and Calendar into its options.
All 1,043 tests, lint, typecheck and format checks passed. The test-crew utility
also retains and refreshes only its synthetic sessions instead of relying on a
short-lived JWT; owner identity is verified on refresh.

The populated Android pass verified the reduced header, combined group/itinerary
heading, compact later stop and working Plans options before the test backend
expired. That pass exposed an expanded ratings panel inside the stop. Ratings
now opens explicitly in the existing options panel, and per-stop peer counts
remain available while managing a stop. The added component regression verifies
that ratings is absent while closed and that opening/closing the panel works.
The final ratings adjustment did not receive another populated native pass:
the bounded backend expired at 11:55 Stockholm time, and the local offline reload
remained in initialization. Screenshots preceding that final adjustment must not
be presented as final-candidate images. Logs are under `output/tonight-quiet-*`.
