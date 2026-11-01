# Strava for beer: independent implementation review

Current scope update, **23 October 2026**: Memories and recaps were removed at the
user's request. The [scope changes](strava-for-beer-scope.md) supersede historical
recap implementation, review and acceptance statements below. The original plan
is preserved. The current navigation uses Activity and Places under Friends.

Review started 23 October 2026 in the existing `plan-strava-for-beer` worktree.
Three independent agent tasks inspected the actual tracked and untracked source,
the preserved plan and its validation record. They used synthetic local probes;
they did not access live provider accounts, credentials or production data.
These are independent agent code reviews, not an external human security audit.

The first review found **16 implementation defects**. Follow-ups added nine
finding categories (I5–I13) and exposed further failure windows within I6.
**All 25 finding categories now have clean independent follow-ups within the
reviewed, current scope.** Calendar, social, export, recovery/cross-tab,
saved-version identity and profile-settings/merge reviews are complete. Round 9
closed I13 and retained I12 closure, with **53/53 focused tests** and **55/55
independent probes**. It found no new verified actionable defect.

The user explicitly removed old profile archives and their upgrade path. Current
saved profiles require owner-specific settings; unsupported archives are rejected
before writes and remain untouched. Cloud checkpoint replacement preserves any
existing conflict until explicit resolution. The candidate passed **958/958**
full-suite tests, lint, formatting, typecheck, unused checks and a fresh Node/web
build. Final isolated application/compiled integration also passed. Independent reviews
used the actual source with stated synthetic/platform boundaries; they do not
establish installed-device, provider or operational acceptance.

The dated checkpoints below preserve earlier incomplete-work statements and
failed verification as history. They do not supersede this current status.

| ID  | Severity | Finding                                                                                             | Required regression                                                                                         |
| --- | -------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| I1  | P1       | A delayed owner mutation can target a newly selected profile.                                       | Switch the live session after ownership preflight; reject the old request without changing the new profile. |
| I2  | P1       | Retired private sync can apply a delayed cloud response to another local profile.                   | Retire during a suspended read, activate an identical empty profile, and verify no stale local writes.      |
| I3  | P2       | A definitive concurrent revision rejection leaves private sync permanently pending.                 | Race uploads, restart the loser, preserve its snapshot and resolve either version.                          |
| I4  | P2       | Local deletion retains the private plan saved before joining a group.                               | Clear and verify both plan keys, restart, and reject failed cleanup.                                        |
| C1  | P1       | Calendar reconnect repeats an unchanged revision with a time-driven withdrawal and stalls backfill. | Reconnect after an existing event expires; complete initialization and synchronize later events.            |
| C2  | P2       | Cancelling during calendar creation discards a late successful destination ID.                      | Hold creation, cancel, return the ID, then delete that tracked destination before revocation.               |
| C3  | P2       | An old push-token rejection disables a replacement registration.                                    | Rotate a token between submission and completion; preserve the replacement.                                 |
| S1  | P1       | A stale RSVP accepts unseen schedule or audience changes.                                           | Bind the response to both reviewed revisions and reject either race.                                        |
| S2  | P1       | Recap republication exposes previously approved attendance to new friends.                          | Withdraw, add a friend and republish; require renewed participant approval.                                 |
| S3  | P2       | Sequential existing-group claims expand access to earlier responses without consent.                | Claim an original invitation after a response; require renewed audience consent.                            |
| S4  | P2       | Delayed check-ins can inherit a later overlapping night in another timezone.                        | Replay across the original 06:00 boundary after another session changes timezone.                           |
| S5  | P2       | Public aggregate reads ignore the durable database restore fence.                                   | Set only the database fence; withhold published output.                                                     |
| S6  | P2       | Concurrent browser tabs overwrite private favourites.                                               | Lock and reread interleaved writes; refresh stale tabs.                                                     |
| S7  | P2       | Upcoming event times use device time while displaying the event timezone.                           | Render differing device/event timezones accurately.                                                         |
| S8  | P2       | Recorded visit venue/time corrections are missing.                                                  | Owner-only, retry-safe correction with hidden-period, recap, aggregate and place-count checks.              |
| S9  | P2       | Recap visit/participant selectors lack accessible checked state.                                    | Verify checkbox role and selected/unselected state.                                                         |

The two follow-up findings were **I5 (P1)**: cleanup discarded the promise needed
to drain an old profile's local write before destination restoration, and
**I6 (P2)**: an edit made while cloud application awaited storage could be lost.
Their regressions suspend writes across cleanup and edit appearance during
version preservation, respectively. Identity round 3 exposed FIFO drain ordering
and replay against a removed plan item. Round 4 confirmed those success paths
but reproduced edit loss when rollback itself failed before restoring the item.
That storage-failure recovery remains open until its implementation and a fresh
independent review pass; 78 passing focused tests did not close it.

The parent also identified a coverage gap in the chronological, grouped friends
feed. Separate status, inbox and recap screens do not by themselves establish
that planned experience. The implementation must combine only authorized
projections, collapse related updates and preserve withdrawal and empty states.

## Historical identity implementation checkpoints

Private sync writes now require the expected profile inside the mutation. Current
ordinary owner mutations carry an additional transactional owner envelope; it is
not an authorization credential. The optional envelope preserves older request
shapes, while current clients capture and attach the originating owner before
asynchronous preflight work. Profile transitions and deletion retire and drain
private sync; the bridge guards its current scope around local effects.

Confirmed revision conflicts are distinct from uncertain network outcomes. A
rejected snapshot is preserved before removing its pending operation, and the
conflict is durable and explicitly resolvable after restart. Unknown delivery
still retries the exact operation. Restoring a saved local version also retains
a durable conflict until a replacement is chosen. Local deletion clears and
verifies both `plan` and `personalPlan`.

The targeted regressions exercise actual public handlers, the actual sync bridge
and store provider, and the sync coordinator. Final full-suite and independent
follow-up results will be recorded after the remaining fixes.

Follow-up fixes retain drain promises independently of component lifetime and
serialize sync, restoration and local deletion using a shared origin-level lock.
User plan/settings/favourite/default-audience edits made during cloud application
execute afterwards, including when an interrupted application fails. The actual
bridge regressions now use the coordinator's canonical baseline field order and
exercise delayed reads, in-progress writes and concurrent settings edits.

Calendar follow-up review independently closed C1–C3 with 55 repository tests
and four additional probes, including legacy rows, monotonic delivery revisions,
late creation results and replacement push registrations. It found no further
actionable calendar or delivery defect in that scope. Social follow-up closed
S1–S9 and the grouped chronological feed gap with 73 targeted tests and additional
authorization, grouping, withdrawal, correction/deletion/merge replay probes.
It found no further actionable defect in that scope. Final identity follow-up
is pending.

## Verification and remaining acceptance

Before these fixes, a fresh run passed 857 tests, lint, formatting, typecheck,
unused checks, the full Node/web build and isolated calendar/network/application
integration. That integration had 24 clients, p95 3092 ms and elapsed 3656 ms,
including an OCC reconnect. It is local regression evidence; p95 exceeded the
proposed 3-second pilot alert threshold. It does not establish sustained
production performance or physical-device battery/network acceptance.

Apple Calendar remains hard disabled. Installed native provider return/recovery,
physical iPhone/accessibility/battery checks, supported-client acceptance,
off-host recovery coverage, named support/monitoring and public privacy/store
admission remain genuine external gates. Community publication and push remain
gated pending their stated proofs. The public pilot and a production release
have not been admitted. No push, remote deployment or release is authorized by
this review.

The plan remains preserved at SHA-256
`b1b712e2c0b272592cc1a8c0dd7584fe6df08876e9206434d60dfa3bfa989eb0`.

## Review verification checkpoint — 23 October 2026

Before the round-4 rollback-recovery fix, the complete suite passed **895/895**
(`output/strava-reviewed-final-tests.log`). Lint, formatting, typecheck, unused
checks and the fresh Node/web build passed. These results predate the remaining
fix and must be refreshed before final closure.

The current encrypted restore rehearsal passed with official old-snapshot
import rejection, full current-state recovery, compiled hosting integration and
persistent auth throttling (`output/strava-reviewed-restore.log`). Its 24-client
p95 was **3377 ms**, above the unchanged proposed 3-second pilot alert. The
application proof also passed all API/lifecycle checks, with p95 **5364 ms** under
concurrent local work (`output/strava-reviewed-application.log`). Neither is
production performance acceptance.

The first calendar/network plus application rerun passed the network fault cases
but failed the unchanged 10-second tracked-deletion deadline, at phase
`calendar-records` (`output/strava-reviewed-calendar-network.log`). That failure
is retained. The repeat passed the same assertions and unchanged deadline,
including application integration and persistent throttling
(`output/strava-reviewed-calendar-network-repeat.log`). Its 24-client p95 was
**3645 ms**, elapsed **3744 ms**, with recovered OCC reconnects. This exceeds the
unchanged proposed 3-second pilot alert; no performance gate is waived.

Browser inspection in T3 twice returned “Preview automation snapshot timed out
after 15000ms.” The permitted standalone browser fallback loaded the real
mobile-width Friends screen and verified its honest empty activity state. A
fresh isolated Android emulator is used for additional UI checks; this Linux
host cannot run iOS Simulators. These checks do not establish physical-device
or screen-reader acceptance.

Fresh fallback mobile-web checks also completed an acknowledged visit time
correction and confirmed the corrected private history and ended sharing. The
actual recap editor exposed its visit selector as a checkbox, with
`aria-checked=false` before selection and `true` afterwards. Participant selector
semantics additionally have rendered repository tests; this single-guest UI run
does not substitute for multi-person consent probes.

The renewed isolated application run also passed every API/deletion/compiled
hosting check, measuring 24-client p95 **2666 ms**, elapsed **2773 ms**
(`output/strava-reviewed-application-repeat.log`). Previous higher samples remain
part of the evidence; this does not admit sustained performance.

The fresh Android attempt has not passed: emulator localhost reverse ports
returned no response while `10.0.2.2` reached Metro, and the device helper reported
slow snapshots (p95 **35452 ms**) and insufficient foreground content. After
retrying through the host alias, an unresponsive-app system overlay appeared.
These infrastructure/runtime symptoms are recorded, not silently accepted as
new native UI coverage. The earlier dated native proofs remain historical.

A broader recovery candidate passed **912/912** full-suite tests
(`output/strava-reviewed-r5-tests.log`) and lint/typecheck/unused checks. Formatting
reported newly changed files and must be corrected and checked again. A fresh
independent identity round 5 is reviewing the write-ahead recovery, original
reducers, restart fences and owner/group/export/deletion boundaries. This is a
verification checkpoint, not closure before that review returns.

## Identity round 5: closure withheld

Round 5 reread the concurrent startup-barrier changes and verified the stable
candidate. It closed I1–I5 and confirmed the original round-4 rollback failure
and both explicit recovery choices were fixed. Its 107 passing focused tests
did not close three additional verified P2 cases:

- **I6 finalization:** clearing a recovery record can remove the restart
  checkpoint before a newly queued edit is saved. Deletion followed by write
  failure leaves the original target unavailable after process restart. The
  durable conflict remains, so this is distinct from false acknowledgement.
- **I7 cross-tab edits:** a second realm's successfully persisted plan toggle can
  bypass another realm's in-memory recovery state and be overwritten by cloud
  application. Ordinary edits need origin/owner coordination, tested with two
  independent module realms sharing storage.
- **I8 export:** an unsynced guest viewing a group exports no private plan. The
  screen must await `store.privatePlan()`, rather than substitute an empty array.

The final pre-round-5-fix candidate passed **914/914** full-suite tests and lint,
formatting, typecheck and unused checks. Its source hashes were unchanged through
that check. These passing checks do not waive the newly reproduced cases. A
build was interrupted after new source changes made its candidate outdated; it
is not recorded as passed.

I8 now has the awaited private-plan read and actual-handler/StoreProvider/collector
regressions for an unsynced guest in a group and a failing read (4 focused tests
passed with the export collector suite). A separate independent export review closed I8 with 7/7 focused tests,
including an in-memory reversion proving both new handler regressions fail
against the original expression. No actionable export finding remained. I6/I7 implementation and their next independent follow-up remain
required before claiming code-review closure.

The renewed application harness completed the API and compiled integration
checks, then its long-lived preview command received SIGTERM (overall exit
**143**) before the configured hold expired. The passing test lines remain valid
checks, but the overall preview command is not recorded as exit 0 and that
preview must not be assumed live. The sync-fix child task remained active.

At approximately 11:59 UTC, the same-origin preview still returned HTTP 200 and
its exact isolated container remained running after the wrapper exit. No claim
is made that the termination stopped every child process. Its original timed
cleanup remains separate from the completed test assertions.

## Immutable recovery and cross-tab candidate — 12:25:05 UTC

The I6/I7 implementation now keeps verified immutable recovery versions;
completion names one exact version rather than deleting snapshots. Ordinary
private edits acquire the origin lock, validate the selected owner, verify
storage and preserve stale branches for explicit conflict review. This includes
plan, favourites, appearance, language, venue visibility and default audience.
Group transitions and restart avoid stale render writes. Recovery history is
covered by authenticated export and verified owner deletion.

Focused checks passed **76/76** tests plus lint, formatting and typecheck. A real
Chromium harness used independent same-origin iframe realms, actual providers
and storage helpers, and native `navigator.locks`; it verified plan/settings
preservation, restart and stale-profile rejection. Evidence:
`output/strava-private-r6-focused.log` and
`output/strava-private-r6-browser.json`. This harness is not a full product E2E
or native-device pass. Recovery history uses additional local storage;
unwritable storage remains a reported failure.

Fresh independent identity round 6 and full suite/static/build checks are
running against this stable source. I6/I7 are not declared closed before their
independent follow-up returns.

The stable immutable-recovery candidate passed **926/926** full-suite tests and
lint, formatting, typecheck and unused checks. A 605-file source hash comparison
showed no changes during verification. The Node/web build and independent
identity round 6 remain pending; final compiled integration must use that fresh
build. Logs are `output/strava-reviewed-r6-*`.

The fresh Node/web build completed successfully (exit 0) on the stable
926-test candidate, producing `artifacts/gaute-release` locally. A final combined
calendar/network/application regression now targets that compiled output; it
uses the unchanged deadlines. The former preview container was absent after its
original timed cleanup. No remote deployment or release occurred.

The final combined proof completed with exit **0**
(`output/strava-reviewed-r6-integration.log`): calendar network faults/restart,
actual application APIs/identity/group/event/privacy/export/deletion, fresh
compiled hosting, and durable auth throttling all passed with unchanged
deadlines. The 24-client sample measured p95 **1445 ms**, elapsed **1956 ms**.
Earlier higher samples and the failed first deletion deadline remain retained;
this is local regression evidence, not sustained production admission. The
negative probe for the upstream one-time token still demonstrates why Gaute
uses its separate confirmed transfer protocol; that actual protocol passes.
Only independent identity round 6 closure and final documentation remain.

## Identity round 6: original recovery races closed; three new P2 cases

Round 6 independently reproduced closure of the original I6 finalization and
checkpoint-failure sequence through a fresh realm and either explicit conflict
choice. Original I7 plan/settings races passed independent Chromium realms with
native browser locks; stale-owner requests left the destination unchanged. No
regression was found in I1–I5. Its 89 focused tests and independent probes found:

- **I9:** deleting by `savedAt` removes both branches when timestamps collide.
- **I10:** archives omit settings, so switching to an archived profile retains
  the outgoing owner's preferences and can upload them without conflict.
- **I11:** fresh-profile restoration queues ordinary setters under its held
  origin lock, then acknowledges the transition before those writes finish.

The I9 correction centralizes stable unique IDs and verified legacy migration
for saved versions. Both writers, list rendering and actual removal use IDs.
Three actual-hook regressions passed for same-millisecond branches/restart,
legacy collisions, failed migration and failed deletion. Targeted lint and
typecheck passed; independent saved-version follow-up is pending. An
intermediate broader test run encountered the settings agent's new StoreProvider
imports before its fixture was adapted; that run is not claimed as passing.
I10/I11 implementation is ongoing, followed by another independent review. The
926-test/full-build/integration checkpoint predates these newly found defects.

## Profile-settings candidate — stable 12:51:47 UTC

I10/I11 now preserve owner-scoped settings in archives, including queued
unsynced preferences. Restoration uses synchronized setters under the held
origin lock, verifies installed settings, and waits for every write to settle
even after an error. The transition fence remains until completion. Legacy
archives use destination cloud preferences or fresh defaults and require
durable conflict review; preferences never archived cannot be reconstructed.
A shared canonical encoder prevents property-order baseline mismatches, and
archived settings are included in export.

Focused tests passed **104/104**, with lint, formatting and typecheck. The saved
version ID review and new independent identity round 7 are pending. Full
required checks and a fresh Node/web build are running on the combined stable
candidate; no review closure is claimed before independent results.

The independent saved-version review closed **I9** with no further findings:
3 repository regressions, 14 independent Chromium probes and two actual
JSX/button checks passed, including forced clock/random collisions, concurrent
documents with native locks, both deletion choices, migration, failed writes,
restart, cap and deduplication. In-memory timestamp-removal reversion reproduced
the original two-branch loss. Full typecheck also passed. I10/I11 remain under
independent identity round 7.

The combined settings/stable-ID candidate passed **950/950** full-suite tests,
lint, formatting, typecheck and unused checks. Its source hash comparison
remained unchanged. The fresh build and independent I10/I11 review are pending.
The prior interrupted fixture run was superseded by this complete passing run.

The combined 950-test candidate's fresh Node/web build also passed (exit 0).
Final calendar/network/application/compiled integration is running against that
output with the original deadlines. Only the I10/I11 review remains pending
among the independent code-review scopes. No external acceptance gate is waived.

## Identity round 7: original settings defects closed; merge preference loss

The independent review closed original I10 for switch/pair/provider restoration
and I11 for delayed, throwing and silently failed writes, canonical baselines,
restart and draining all writes before releasing the lock. It passed 106
focused tests and 16 additional probes without I1–I8 regression. It found one
new P2 case, **I12**: merge restoration installs the merged cloud plan but also
replaces the target's dirty archived preferences with older cloud preferences,
then later archives away the unsynced choices.

The correction separates merged-plan installation from target preferences,
retains archived appearance/language/city, combines restricted-venue visibility
conservatively and resets the default disclosure audience to private. It keeps
the actual cloud baseline so local choices are not falsely acknowledged. Legacy
merge archives without preferences also retain explicit conflict review. New
actual-hook/provider/client regressions cover merge, module restart, upload,
repeat sync and subsequent archival for both directions of visibility reduction.
The focused restoration/client run passed **38/38** tests; independent follow-up
and refreshed broad checks remain required.

The pre-I12 950-test candidate also passed combined calendar/network/application
and compiled integration with exit 0, including auth throttling. Its 24-client
p95 was **3097 ms**, elapsed **3808 ms**, with recovered OCC reconnects; this
exceeds the unchanged proposed 3-second pilot alert and is retained as such.

## Identity round 8 and requested removal of old profile-archive support

Round 8 closed I12, independently reproducing preference loss with an in-memory
reversion and passing modern merge/switch/pair/provider, absent-cloud handling,
privacy reduction, interrupted writes, restart, synchronization and archival.
Its 81 focused tests and independent probes found **I13 (P2)**: after upgrading
an archive without settings, failure during profile/owner/transition completion
leaves a retry that drops `conflict: true` while installing the cloud checkpoint.
The upgraded archive bypasses the original mandatory-review branch, allowing an
automatic upload. No blanket completion sign-off was given.

The user instructed: “i dont need legacy stuff. remove that”. The old profile
archive inference/upgrade path and its migration tests were removed. Present
archives must carry the current owner's validated settings; unsupported formats
fail without changing stored data. Fresh profiles remain supported. Separately,
cloud checkpoint refresh retains any existing durable conflict, so a current
profile's review cannot be cleared by an interrupted merge retry.

Five current-format regressions cover profile-write failure, throwing/silent
owner checkpoint failure and throwing/silent transition-marker removal. They
restart, retry, retain review through ordinary sync and a new local edit, then
resolve explicitly and upload once. Two switch/merge cases verify unsupported
archives are untouched. The focused restoration/client/recovery run passed
**44/44**. Independent round 9 reviews the changed scope and current safety.

The preceding I12 candidate passed **955/955** full tests, all static checks and
a fresh Node/web build. Its isolated application/compiled regression also passed
with 24-client p95 **2354 ms**, elapsed **2951 ms**, including a recovered OCC
reconnect (`output/strava-reviewed-r8-integration.log`). These results predate the
archive-support removal and conflict-preservation change; refreshed broad checks
and build are required. Earlier higher performance samples remain in the record.

The current-format-only candidate passed **958/958** full-suite tests, lint,
formatting, typecheck, unused checks and a fresh Node/web build. Its 608-file
source comparison remained unchanged and the plan SHA matches. Fresh isolated
application/compiled integration is running against that build; independent
round 9 remains pending. These checks do not waive a review or acceptance gate.

## Independent round 9: all current review findings closed

The independent current-format follow-up closed I13 under the explicitly revised
scope and retained I12 closure. It passed **53/53 focused tests** and **55/55
additional probes**. Actual restoration, profile/settings providers, StoreProvider,
reconciliation, transition completion, runtime, sync bridge/client and recovery
code ran through unsupported-format rejection, interrupted settings/checkpoint/
completion, restart and both explicit conflict-resolution choices. Ordinary sync
remained blocked until review, replaced versions remained preserved, and an
in-memory reversion reproduced the lost-review automatic upload.

The probe boundaries remain explicit: lightweight hook runner, in-memory durable
storage shared across VM realms, simulated serializing LockManager; platform
effects, shared queue, transport/server replies and visit audience access were
stubbed. Real reconciliation retained a source archive/favourite but did not
exercise source journal operations or source group sessions. The earlier
independent cross-tab/browser checks remain separate evidence. This round did
not repeat all I1–I11 proofs or establish live-provider/native/operational gates.

All three candidate file hashes and additional exercised dependency hashes stayed
stable. The plan SHA matches. The read-only reviewer made no source edits or
external/provider/device calls. Its complete report, probe harness/log and hashes
are retained in `output/strava-independent-r9-*`. The full 958-test/static/build
checks belong to the parent; final isolated compiled integration remains pending.

## Final implementation verification — 23 October 2026

All 25 reported finding categories have clean independent follow-ups under the
current scope, including the explicitly requested removal of old profile-archive
upgrade support. The stable candidate passed **958/958** full-suite tests, lint,
`format:check`, typecheck, unused checks and the fresh Node/web build. Final
isolated application/compiled integration exited **0**
(`output/strava-reviewed-r9-integration.log`), including actual application API,
ownership/merge/private-sync, consent/privacy, export/deletion, compiled hosting
and persistent auth throttling. The 24-client sample measured p95 **1420 ms**,
elapsed **1450 ms**. Unchanged prior calendar/network/restore proofs remain
separate evidence. Earlier higher p95 samples and the first failed deletion
deadline are retained; no performance threshold or required check was relaxed.

The 608-file candidate manifest is `output/strava-reviewed-r9-source.json`;
source remained unchanged through tests/build/integration and independent review.
The plan remains exactly preserved at the SHA above. Implementation and code
review are complete for the current source scope; physical-device/provider,
public-pilot, operational and production admission gates above remain open.
Apple Calendar remains hard disabled. No commit, push, remote deployment,
pilot contact or production release occurred.
