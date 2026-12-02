# @gaute/companion-engine

A local, reusable TypeScript package for a small companion that treats interface
components as a 2D world. Used by Gaute on Prices, Tonight, and shared app screens.
It is not published to npm.

The package uses **XState 5** for behavior orchestration. Its geometry and physics
modules have no React or DOM imports. Movement is planned at decision boundaries;
the native UI runtime samples each leg and its scroll anchors together. Behavior transitions occur on the JS runtime, independently of UI animation frames.
Native position, platform attachment, support-loss recovery, and flight landing use Reanimated on the UI thread. Web uses the same planner and native
bindings through React Native Web, with an optional DOM geometry adapter.

## Shared behavior controller

Create **one `CompanionBehavior` per character**, shared across map and page adapters.
It owns idle/inspection/reaction/navigation delays, current behavior, renderer ownership,
interruption priorities, and completion tokens. Gaute owns it in `GautePresence`.
The geographic map adapter and page adapter supply coordinates, not separate routines.

```ts
import { CompanionBehavior } from '@gaute/companion-engine';

const behavior = new CompanionBehavior({
  owner: 'prices',
  policy: { idleMs: 4200, exploreEvery: 3, strollDistance: 65 },
});
const unsubscribe = behavior.subscribe(() => {
  const state = behavior.getSnapshot();
  // A ready command asks the active renderer to plan one movement.
  if (state.phase === 'ready' && state.owner === 'prices') {
    const token = behavior.beginMotion('prices', 'walk', 'price-pill');
    // Complete this exact token when the renderer finishes, never once per frame.
    // behavior.complete('prices', token!, 'price-pill');
  }
});
// User actions interrupt idle immediately; hidden renderers cannot take ownership.
behavior.focus('prices', 'selected-bar');
behavior.navigate('map', 1);
// behavior.finishNavigation(1); // optional: the navigation deadline also completes it
unsubscribe();
behavior.dispose();
```

The default routine rests for 4.2 seconds, takes a short stroll, rests again, then
requests exploration after two completed strolls. Layout cancellation retries the
same command without advancing the routine. Dragging interrupts movement/reactions;
release enters throwing, landing enters a recovery pause. Scroll recovery interrupts
roaming; reversing scroll changes the recovery pose without restarting the operation.
Navigation invalidates the old renderer's token immediately. Explicit bar selections
queued during a tab transition run at arrival, before lower-priority feedback.
Only the latest navigation feedback is queued; navigation never waits on the actor.

The `livelyBehavior` preset reduces idle to 1.4 seconds, inspection to 900 ms and
recovery to 550 ms, exploring after one stroll. Gaute uses this preset across map
and page adapters; `calmBehavior` remains the package default. Passing `null` as
`navigate`'s third argument retains navigation ownership until `finishNavigation(id)`.
Use this for destinations that need asynchronous layout or projection; a fixed
navigation deadline cannot guarantee that a native destination is ready.

`configure({ active, paused, reduced })` applies independent lifecycle gates. Resuming
one flag cannot bypass another active gate. Timers leave with their XState state;
old callbacks cannot revive canceled operations. `getTrace()` returns the last 64
behavior transitions for debugging. Snapshots notify only at behavior/leg boundaries.
`retain()` supports React effect lifetimes, including Strict Mode remounts.

`SimulatedClock` can be injected for deterministic tests. Standalone map adapters
use a manually advanced clock; the shared app controller uses ordinary delayed
events and does not run an animation loop. `dispose()` cancels all scheduled work.

## Core

```ts
import { CompanionEngine, sampleLeg } from '@gaute/companion-engine';

const engine = new CompanionEngine();
const plan = engine.plan({ x: 100, y: 740 }, { left: 28, top: 120, right: 362, bottom: 740 }, [
  { id: 'price-card', rect: { left: 20, top: 460, right: 370, bottom: 700 } },
]);
// Animate progress from 0 to 1; sampleLeg is a Reanimated worklet as well.
if (plan) {
  const pose = sampleLeg(plan.leg, 0.5);
  const next = engine.advance(plan.token);
}
engine.cancel(); // late completions with old tokens are ignored
engine.dispose();
```

Coordinates are viewport pixels; the actor's position is its **feet**. Card tops
are floors; card edges are climbable walls. Short rises use jumps. Taller cards
are approached at their bottom edge, climbed, then walked along. An unsupported
actor falls onto the nearest top below it or the safe viewport floor. A high,
isolated card is unreachable until there is a nearby ledge. The host supplies
visible surfaces and safe bounds, accounting for keyboard, navigation, and insets.

## React Native and Expo

`@gaute/companion-engine/react-native` exports:

- `CompanionWorldProvider`: owns a `SurfaceRegistry` supplied by the host.
- `CompanionSurfaceScope`: keeps mounted background routes out of the active world.
- `useCompanionSurface({ label?, action?, scope?, forwardedRef? })`: a View ref
  callback. Add it once to a shared Card component. Native UI-thread measurement
  pairs geometry with its scroll offset atomically; web reads DOM geometry
  synchronously and skips clipped tops. Views must be measurable (`collapsable={false}`).
- `useCompanionWorldInvalidation()`: call on layout changes to cancel old journeys.
- `useCompanionScroll(owner, animatedRef)` and `CompanionScrollProvider`: pass the
  animated ref and returned `onScroll` to an Animated ScrollView/FlatList, then
  pass `offset`, `activity`, and `readOffset` to the provider around its content.
  Pass the active registry scroll source to `useCompanionMotion`.
  Standing, walking, and climbing actors remain attached while scrolling.
  Pass `{ inset }` (the empty space reserved after the content, such as bottom
  padding), `onContentSizeChange` to the scroll view and `extent` to the provider
  to register a `ScrollExtent`. Its UI-runtime `offset`, `height`, `inset` and
  window `viewport()` tell a host where the content ends, so it can keep its
  actor off content.
- `useCompanionMotion`: accepts host-owned x/y shared values, bounds, surface
  reader, revision, and active/interactive flags. Returns a pan gesture, motion
  state and compatibility `lift`/`scrollShift` shared values (both zero). Pass the
  shared `behavior` and current `owner`. Native `x`/`y` are always the visible feet;
  the runtime resolves jumps and scroll attachment before writing them. The old
  `y + lift - scrollShift` transform remains compatible. Bounds describe the
  available content plane, excluding headers, keyboard and navigation.

Dragging tracks release velocity. Throws run `stepThrow` on the UI thread with
gravity, damped wall/ceiling bounces, one-way landings on component tops, and floor
friction. Fast movement uses bounded substeps. A second grab interrupts the throw;
settling returns to autonomous exploration. `launchThrow` / `stepThrow` are also
exported from the core for map or custom renderers. The web adapter uses pointer
capture, recent pointer samples, and click suppression through `attachPointerDrag`.
Lost capture and pointer cancellation drop from the last actual position.

The geographic map uses `stepGlide` for top-down throws: exponential drag and
damped bounces at the actual canvas edges, with no gravity or floor attraction.
Dragging, stationary drops, and map taps use the entire canvas. Autonomous target
preferences do not restrict placement or trigger recovery while Gaute is still
visible. A manual move cancels an older destination; a new bar selected during
the drag/throw is still queued. Page platform physics continues to use `stepThrow`.

Fast downward page scrolling deploys `parachute`; upward scrolling fires `rocket`.
The actor detaches before leaving the viewport and flies with velocity, gravity or
rocket thrust, air drag, and coherent wind gusts. Soft boundary forces turn it back
within a middle-screen flight corridor; there is no fixed hover destination. Flight stays
away from navigation and wide page margins. Direction reversals
change equipment without resetting position or velocity. After scrolling settles,
it measures a nearby visible ledge and uses a critically damped spring to brake
onto it before resuming exploration. Both integrators use bounded substeps on the UI
thread; slight sprite banking follows lateral velocity without React frame updates.
Landing can adjust sideways by at most 24 pixels; distant pills are ignored. Ordinary
scrolling stays attached. Dragging, pauses,
navigation, reduced motion, and backgrounding interrupt rescue through the same
active flags. The host supplies the two additional sprite modes via `rescue`.

Scroll recovery requires actual input from the active owner. Native drag/momentum
callbacks arm the scroll stream; web uses passive wheel/touch/keyboard observers
inside `[data-companion-scope="owner"]`. Restored offsets and layout changes still
update geometry but do not trigger equipment animations. Momentum extends the
input window until scrolling settles. Scene/container changes prime their offset
before computing velocity, so different containers cannot create false scrolls.

Surfaces can carry labels/actions for price pills and controls as well as cards.
The controller requests rest, stroll, recovery, focus or exploration. The geometry
planner only constructs the requested path, remembering recently explored targets
without owning routine timing or choosing when exploration should start. Scroll recovery ends with a quiet pause; small direction corrections
do not alternate the rocket and parachute poses. Walking legs stay horizontal; height changes
use jumping, falling, or climbing. Actions still require an explicit user tap.

The host owns sprite art, speech, accessibility, reduced motion, backgrounding,
and product reactions. Set `enabled=false` during those interruptions; cleanup
preserves the current visual position and cancels pending measurements/timers.
Use `interactive=false` during navigation transitions. Only the actor's small
touch target should intercept gestures. Actions are metadata and **never run
autonomously**. Navigation must commit immediately, outside the engine.

The core can run on any JavaScript host. This app validates the native adapter
against Expo 58 / React Native 0.88 / Reanimated 4.7; broader version compatibility
and physical-device performance need separate validation.

## Geographic terrain

`TerrainContact` adds spatial and temporal shoreline hysteresis independently of
behavior timing. `VectorTerrainProvider` from `@gaute/companion-engine/terrain`
uses the host-provided Protomaps v4 archive reader and decodes only water polygons and bridge
transportation geometry. It shares in-flight requests, keeps a 24-tile LRU cache,
limits tile requests to two at once, times out after eight seconds, and backs off
failed requests for 30 seconds. TileJSON refreshes hourly; cache keys include the
dataset URL so late responses cannot overwrite a newer snapshot. No second map
renderer is needed.

Samples return `land`, `water`, `bridge`, or `unknown`, with shoreline clearance
in metres. Polygon holes preserve islands; bridges take priority over water.
Pools and intermittent water are excluded. Sampling starts at city zoom (10),
with source detail capped at zoom 14. Keep the existing transport while data is
unknown. The host owns attribution to OpenStreetMap and Protomaps.

Gaute's geographic adapter samples at most once per 120 ms, rejects responses for
positions he has left, and applies transport as a visual layer over the shared
routine. Boarding/disembarking never delay movement, selection, or navigation.
Drag/throw/jump poses take priority; inspections and glass tricks have boat poses.
Reduced motion and pause show a static boat on water. Boat hull paths come from
the app logo; all poses preserve the character's body scale and foot anchor.

## Web geometry

`readDOMSurfaces(root, selector?)` from `@gaute/companion-engine/web` reads
`[data-companion-platform]` elements by default, skipping invisible/clipped tops
and `[data-companion-ignore]` subtrees. Call it when planning or layout changes,
not once per frame. Merge native registrations first to retain semantic actions
and scroll bindings. No browser globals are read at import time (SSR-safe).

## Verification and provenance

Run `node --import tsx --test tests/companion-engine.test.ts` from the repository
root, along with `tests/companion-behavior.test.ts` and the repository lint, format,
typecheck, and test scripts. The package is
consumed as an npm workspace; it has no imports into the Gaute app.
See THIRD_PARTY_NOTICES.md for the pinned MIT Shimeji boundary-helper extraction.
Behavior planning and adapters are original; Shimeji XML packs are not supported.

## Native motion ownership

`motion-runtime.ts` contains worklet-safe motion state and sampling, without React
or app imports. `installMotion`, `stepMotion`, and `cancelMotion` are also exported
for other native renderers. An endpoint explicitly belongs to viewport or content
coordinates. A floor-to-card jump keeps its floor origin stationary while the
card endpoint follows its own measured baseline. Each native frame resolves these
anchors once; rendering does not subtract another offset.

Movement commands carry a native generation captured with the actor position.
Canceling, grabbing, or entering flight invalidates queued plans. Native completion
retains the destination support before notifying JS, so delayed behavior/inspection
updates cannot reattach a stale React baseline. A support leaving the content plane
recovers with native gravity against cached platform geometry even when JS is busy.
Fixed controls and scrolling cards carry separate coordinate metadata.

The adapter reads pose and offset in one UI snapshot before planning, installs a
whole leg in one UI command, and validates flight landing measurements against the
current scroll epoch on UI. Navigation, pause, backgrounding, and reduced-motion
gates stop the same runtime. JS retains behavior policy, semantic actions, and
planning; it does not drive the physical position frame by frame.

See [the native motion investigation](../../docs/companion-native-motion.md) for
the source research, tradeoffs, verification and remaining device limitations.
