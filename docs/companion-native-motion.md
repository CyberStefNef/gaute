# Companion native motion investigation

Investigated on 2026-10-20 against Expo 58.0.16, React Native 0.88.0,
Reanimated 4.7.1 and Worklets 0.13.0. The report concerns page platforms,
including Prices, Tonight and shared screens; geographic map coordinates use a
separate adapter.

## Findings in our implementation

The avatar's transform and flight integrators already ran on the UI runtime.
Moving the same code into Kotlin would not by itself correct its coordinate model.
The remaining adapter crossed JS, React state and UI ownership at physical handoffs:

- A React attachment object supplied a baseline while a separate UI shared value
  supplied its identity. They could become visible at different times.
- The destination surface's scroll binding applied to an entire journey, including
  a starting point on the viewport floor. Scrolling a card could therefore move a
  floor origin. Plans also contained viewport positions captured before delivery.
- Cancellation read position, jump lift and scroll displacement separately on JS,
  then wrote a baked position and detached through separate asynchronous commands.
- Flight landing checked its scroll epoch on JS, then installed the target through
  several UI writes, leaving a gap between validation and application.
- The app's final visual clamp allowed feet at `insets.top + 48`, inside the search
  header. An invalid content coordinate could therefore look like an intentional
  standing position. A correct physical position must stay in the content plane
  supplied by `gauteRoamBounds`, rather than rely on that display clamp.

These are concrete unsafe paths in the source, not proof that every physical-device
report has one cause. Earlier passing emulator runs did not establish that the
physical APK defect was resolved.

## Research and choice

Reanimated documents that shared-value writes from JS are asynchronous, while
writes on UI are synchronous. Separate JS reads/writes are consequently unsuitable
as a physical state transaction. [Shared values](https://docs.swmansion.com/react-native-reanimated/docs/core/useSharedValue/)

Native view measurement is synchronous on UI and can return null for detached or
virtualized items. We keep measurements with their own offset baseline and discard
unavailable sources. [Measurement](https://docs.swmansion.com/react-native-reanimated/docs/advanced/measure/)

`useFrameCallback` is a supported UI-runtime worklet. This is sufficient for one
companion's frame integration without React renders or per-frame JS commands.
[Frame callbacks](https://docs.swmansion.com/react-native-reanimated/docs/advanced/useFrameCallback/)

`scheduleOnUI` schedules asynchronously. It is used to install a complete command;
acceptance and generation checks run inside that same UI callback, rather than
assuming the JS-side check is still current when UI applies it.
[Scheduling](https://docs.swmansion.com/react-native-worklets/docs/threading/scheduleOnUI/)

The recommendation is a single native UI motion runtime inside
`@gaute/companion-engine`, retaining the shared TypeScript geometry/planner and
XState behavior policy. It uses the existing native dependencies and can ship as
compatible JS/asset updates. This is native UI execution through Reanimated, not a
new Kotlin/Swift module or a separate worker thread.

A custom Expo Module remains an option if native profiling shows a specific missing
capability. Expo supports Kotlin/Swift views and modules and documents integration
into an existing library. That route adds platform implementations and a new APK;
it should solve a demonstrated native limitation rather than duplicate this
coordinate state machine. [Expo Modules](https://docs.expo.dev/modules/overview/),
[existing libraries](https://docs.expo.dev/modules/existing-library/),
[adding native code](https://docs.expo.dev/workflow/customizing/)

Skia could change drawing, but would not correct attachment ownership. Reanimated's
performance guidance recommends it for complex/many animated components; one
sprite does not justify another renderer for this defect.
[Performance](https://docs.swmansion.com/react-native-reanimated/docs/guides/performance/)

## Package integration

`src/motion-runtime.ts` is a renderer-independent, worklet-safe module. A motion
anchor explicitly belongs to viewport space or to content at a measured baseline.
The native adapter stores playback, support, recovery and generation together:

1. JS asks for an atomic native pose/offset/generation snapshot and plans a journey.
2. Each leg carries independent origin/destination anchors and that generation.
3. UI accepts the complete command only if the generation and lifecycle gates match.
4. Each frame resolves anchors, jump arc, position and completion together.
5. Completion retains support before notifying JS; no React attachment rebind occurs.
6. Support loss invalidates the old command and falls natively onto a cached ledge
   or viewport floor. The search header is outside the physical bounds.
7. Flight landing rebases candidate geometry and validates its scroll epoch on UI.
8. Mounted native platform measurements run as a batch: one UI callback, one offset
   sample per scroll source, and one JS completion. The registry still bounds reads
   and discards sources that unmounted while their batch was pending.

JS owns decisions and semantic metadata; UI owns physical frames. Native x/y always
mean visible feet. The hook keeps its old `lift` and `scrollShift` return values at
zero for renderer compatibility. Other renderers can consume the core exports.
No generated Android/iOS project files or additional dependencies are required.

## Verification

`tests/companion-motion-runtime.test.ts` covers floor-to-card scrolling, delayed
commands after cancellation, repeated cancellations, native support-loss recovery
without JS, completion-to-inspection continuity, native batching and unmounted/timed-out
batches. Existing planner, behavior,
scroll-input and geometry tests remain required.

Compiled web and Android checks are required in addition to these pure tests. One
initial compiled check exposed a worklet dependency initialization problem that
plain TypeScript tests could not detect; it was corrected before continuing.

Native device results and release status are recorded below after validation.
An instrumented Pixel 9 / Android 16 emulator build completed both flight modes.
During a deliberate 1.5-second JS stall, UI samples continued advancing the
parachute and the subsequent landing retained its native support baseline. These
checks exercised the runtime before the final batching optimization. Final build
results follow below.

A physical Android device is still required to close the user's reported APK issue;
an x86 Pixel emulator running an ARM release through translation is limited evidence.

### Final integration checks

- All 465 tests, lint, format check, typecheck and unused-code checks passed.
- The compiled browser build completed downward/upward flight, ordinary small
  scrolling and a 3,000-pixel offset change after landing. It recovered and resumed
  normal behavior without entering the header.
- The final Android test bundle included batching and the host clamp correction.
  Pixel 9 / Android 16 traces captured 777 valid native samples in the final
  window, both rocket/parachute directions, and zero feet above the content-plane
  ceiling. Landing retained support and normal walking/inspection resumed.
- The emulator-only bundle deliberately blocked JS for 1.5 seconds during its first
  flight. UI timestamps and positions continued advancing; landing completed after
  the stall. Diagnostics and the deliberate stall are absent from release source.
- The ARM64 release was re-signed/repacked for the x86 emulator's ARM translation
  and had OTA temporarily disabled to retain the instrumented JS. This is a native
  integration test, not validation of an untouched production APK on physical ARM.
  The emulator is restored to its normal OTA-enabled copy after the check.
- No dependencies or native configuration changed. A compatible signed OTA can
  deliver this implementation; a Kotlin/Swift module would require a new binary.

Physical-device confirmation remains outstanding. The user should verify the new
update on the affected APK before the reported issue is considered closed.

### Map arrival and pacing follow-up

The map adapter has a separate geographic position. Its former 800 ms navigation
deadline could expire before Android had mounted and measured the marker, revealing
a new map actor at its default position. MapLibre 11.5 also initially lays out Android
marker children in an offscreen annotation container before reparenting them. See
`MLRNMarkerView.kt` in the installed MapLibre package. Measuring the child during
this interval is not a valid screen-space landing measurement.

Map entry now retains the shared navigation lease until its animation completes.
The first leg reaches the destination tab, waits there while the map loads, then
throws toward a captured destination. Native capture projects the actor's geographic
coordinate and adds the map container's measured window origin. Empty, offscreen,
or invalid measurements are retried only during the pending arrival. The avatar is
mounted after the native map-loaded event. The final overlay pose gets a displayed
frame before the geographic marker becomes visible. A canceled flight cannot finish
a newer navigation.

Presence remembers the last geographic position without broadcasting animation
frames. A new map adapter restores it; if a different viewport places it outside
the visible map, it chooses an interior landing behind the flight. Normal reentry
and pin inspection do not compete with the navigation lease.

Gaute uses the package's lively preset: idle 1.4 seconds, inspection 900 ms, recovery
550 ms. Movement speeds and lifecycle/accessibility gates retain their semantics.
Estimated and conditional prices no longer receive numeric map bubbles. Eligible observed prices remain;
estimated-only places remain eligible for existing name-only discovery at close zoom.

Follow-up verification: all 472 tests and lint, format, type and unused-code checks
passed. The compiled browser map showed no approximate or starred price bubbles.
Frame sampling confirmed the final overlay feet and first visible marker at the
same point, including a slow initial mount and rapid tab changes.

On the Pixel 9 / Android 16 emulator, an instrumented native bundle completed two
Prices-to-Explore returns. Native trace progress waited at 0.5 for the map, then
advanced through the outward throw to 1 at the captured destination. A screen
recording confirmed the final overlay feet and marker stayed at that landing,
then resumed normal movement. The geographic projection/container-origin capture
was included. The final changes to hide starred bubbles and choose an interior
landing after a city change were subsequently checked by the full suite and web
export. This remains an ARM release running through x86 translation, with temporary
logging only in the emulator copy; physical-device confirmation is outstanding.

### Sheet visibility handoff

Opening Filters, the route planner or Invite used to switch `overlay` immediately,
hiding the source before the sheet's companion mounted. Browser frame sampling
reproduced 20 frames with no visible avatar. The 1.5-second behavior timer also
started on the press, independently of actual mounting and UI animation.

Sheet hosts now prepare invisibly and take ownership only after native layout and
the sprite image's successful load. The existing map/page companion stays visible
until that handoff. Scene values initialize in a layout effect, and the sheet's UI
clock starts when its host owns rendering. Completion comes from the displayed
animation, with stale IDs rejected; mounting delay cannot consume the interaction.
Routing updates also reconcile ownership before paint on return.

The atlas uses `fadeDuration={0}` to avoid Android's default image fade when a new
renderer mounts. See the [React Native Image reference](https://reactnative.dev/docs/image#fadeduration).
No native dependencies or configuration change in this fix.

Verification: all 476 tests, lint, format, type and unused-code checks passed.
Compiled browser samples covered Filters from Prices, closing Filters, route planner
from Explore, closing the route planner and reopening Filters from Explore. Each
recorded 180 frames, with zero missing-avatar or duplicate-avatar frames. Before
this fix, the same sampling reproduced 20 missing-avatar frames on opening.

Pausing while a sheet is loading also retains the source renderer until the static
sheet destination is ready. Preparation keeps the sheet below the viewport; the
reduced/paused path cannot reveal an opaque sheet before its passenger is ready.
The Pixel emulator mounted Filters and its companion successfully, including a
reopen. Its ARM translation and recording instability prevented a reliable full
native frame-count assertion, so physical Android confirmation remains required.

The app identity was independently renamed on main to `dev.stef.gaute`, producing
runtime `0ac4c5310e30e8ff161253299ab56c63f72c8b1e`. This fix changes no native inputs,
but its signed OTA targets that renamed APK. The former package/runtime keeps its
older compatible manifest; users of that package need the renamed APK first.
