# Avatar workers and native rendering on iOS and Android

Research date: 22 October 2026. Application baseline: Expo 58.0.16, React Native 0.88.0, React 19.3, Reanimated 4.7.1, Worklets 0.13.0, and MapLibre React Native 11.5.0, including the local performance fixes.

The avatar's continuous behavior, physics, terrain classification, and sprite selection can move to a dedicated worker on both platforms. Drawing can also move to a native graphics thread. Native view ownership, layout, input dispatch, accessibility, and some map integration still require the main thread. A useful target is **zero per-frame React work, one authoritative simulation, and bounded delivery of the newest pose**. Merely replacing TypeScript with Swift or Kotlin does not establish those properties.

My recommendation is to move the complete engine into the existing Worklets worker infrastructure first, with a small presentation adapter. Evaluate a native atlas renderer against that baseline before adopting a larger graphics dependency. If the requirement includes drawing independently of a busy main thread, the target is a local Expo module with Metal on iOS and a dedicated rendering surface on Android. Skia 3 is a credible alternative for off-thread drawing, but has specific presentation and device-coverage constraints described below.

## Current thread ownership

| Work                                     | Current owner                               | Consequence                                                                                    |
| ---------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Geographic map actor                     | RN JavaScript, nominal 50 ms interval       | Movement and sprite changes can produce React state updates; JS stalls delay the actor.        |
| Map dragging                             | Gesture callback on UI, then `scheduleOnRN` | Continuous movement crosses back to JS before `MapCompanion` processes it.                     |
| Page physics, throws and scroll recovery | Reanimated UI worklets                      | Independent of RN JS during an accepted movement, but consumes the main/UI thread.             |
| Page sprite clock                        | Child React component, 110 ms JS interval   | Parent rerenders are avoided, but sprite playback still depends on JS.                         |
| Planning and behavior                    | JS planner and XState actor                 | A leg can continue during a JS stall while choosing subsequent autonomous actions still waits. |
| Terrain and map projection               | JS adapters and asynchronous native calls   | Moving only the integrator leaves dependencies on the RN runtime.                              |

These are source findings, not measured frame rates. The relevant implementation is in [the map adapter](../src/components/gaute-map-companion.tsx), [map actor](../src/lib/map-companion.ts), [sprite clock](../src/components/gaute-animated-sprite.tsx), [motion hook](../packages/companion-engine/src/react-native.tsx), and [terrain adapter](../src/lib/gaute-terrain.ts). The [earlier native motion investigation](companion-native-motion.md) correctly identifies UI execution; it does not describe a dedicated worker.

React Native distinguishes host-view mutation on UI from React work on JS. A worklet running on UI is therefore a separate execution environment without being a third rendering thread. [RN threading model](https://reactnative.dev/architecture/threading-model), [Worklets runtime kinds](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds/).

## Capabilities already installed

Worklets 0.13 supports `createWorkletRuntime` and asynchronous `scheduleOnRuntime`. Its default native `AsyncQueueImpl` creates a named `std::thread`, separately from the UI scheduler. This can host the avatar without adding a worker library. Create one runtime for the engine's lifetime, rather than one per component render or route. [Runtime creation](https://docs.swmansion.com/react-native-worklets/docs/threading/createWorkletRuntime/), [runtime scheduling](https://docs.swmansion.com/react-native-worklets/docs/threading/scheduleOnRuntime/).

The worker event loop supports timers and animation callbacks, but its `requestAnimationFrame` polls at a configurable interval, defaulting to 16 ms. Installed `src/runLoop/workletRuntime/requestAnimationFramePolyfill.ts` implements it with `setTimeout`; it is not a native display-vsync clock. Use a native frame signal or bounded sampling for presentation, account for 60/90/120 Hz, and avoid a producer sending an unlimited sequence of frame jobs.

`createSynchronizable` provides cross-runtime memory. Dynamic values incur serialization; fixed numeric/boolean values avoid that conversion. Blocking access can wait for another runtime; nonblocking reads permit stale observations. Use an explicit snapshot protocol rather than reading unrelated x/y/owner fields and assuming they belong to one instant. [Shared-memory semantics](https://docs.swmansion.com/react-native-worklets/docs/memory/synchronizable/), [fixed values](https://docs.swmansion.com/react-native-worklets/docs/memory/createSynchronizable/).

Moving the current actor is not a one-line scheduling change. In the current default Eval Mode, arbitrary class instances, XState imports, React callbacks, map refs, and Expo filesystem functions do not automatically become worker APIs. Bundle Mode expands module access, but it does not move React Native view APIs into the worker. Networking on a worker is available in 0.13's Bundle Mode; offline archive access still needs an adapter. Bundle Mode needs explicit Babel/Metro configuration, which this project currently does not supply. Its inclusion should be evaluated separately from the first pure worker core. [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/), [setup](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup/).

## Native iOS options

UIKit hierarchy changes belong on the main thread. Core Animation has a separate system compositor, but that does not allow arbitrary UIKit calls from a worker. [Apple responsiveness model](https://developer.apple.com/documentation/xcode/understanding-user-interface-responsiveness/).

**A native layer presenter** can hold the atlas once and apply crop, transform, and opacity without React reconciliation. Committed Core Animation animations can handle authored segments; reactive motion still needs new state applied to the layer. This removes RN frame traffic but is not complete main-thread independence. [Core Animation](https://developer.apple.com/documentation/quartzcore).

**SpriteKit is not a shortcut to an independent thread.** Apple documents scene updates and object mutation through its scene callbacks, warning against changes from background queues. It supplies useful sprite and physics abstractions but would require behavioral adaptation while retaining main-thread responsibilities. [SpriteKit threading](https://developer.apple.com/documentation/spritekit/use-spritekit-objects-within-scene-delegate-callbacks).

**A custom Metal presenter** can keep a stable `CAMetalLayer` host and perform texture sampling and command encoding on a dedicated rendering executor. `CAMetalDisplayLink`, available from iOS 17, can drive rendering on an associated run loop. Earlier supported iOS versions need a `CADisplayLink` path. UIKit layout and layer-size changes must remain coordinated on main; the render executor consumes snapshots instead of accessing UIKit state. Drawables must be released promptly because acquiring one can wait when the pool is exhausted. [Metal layer](https://developer.apple.com/documentation/quartzcore/cametallayer), [Metal display link](https://developer.apple.com/documentation/quartzcore/cametaldisplaylink), [display-link run loops](<https://developer.apple.com/documentation/quartzcore/cadisplaylink/add(to:formode:)>).

The latter is the native iOS route for independently producing new avatar pixels, rather than just calculating motion elsewhere. It does not make the surrounding app's input or navigation responsive while main is blocked.

## Native Android options

Ordinary Android `View` mutation and drawing participate in the UI toolkit's main-thread lifecycle. A coroutine or executor changes where calculations run, not those rules. [Android threading](https://developer.android.com/guide/components/processes-and-threads#Threads).

**SurfaceView** provides an independently produced buffer stream that the system compositor combines with the app. Rendering belongs on another thread; surface creation/destruction and lifecycle changes need explicit synchronization. GLES or a surface Canvas can supply the pixels. `GLSurfaceView` already supplies a GL rendering thread. A render-thread `Choreographer` provides display timing on its own Looper; the NDK equivalent is `AChoreographer`. [AOSP surface architecture](https://source.android.com/docs/core/graphics/arch-sv-glsv), [Choreographer](https://developer.android.com/reference/android/view/Choreographer.html), [NDK timing](https://developer.android.com/ndk/reference/group/choreographer).

**TextureView** supports normal view transforms, clipping, and alpha and can receive a worker-produced graphics stream. It remains composed through the normal view hierarchy and has an additional composition/copy cost. SurfaceView ordering and transparency require particular care over MapLibre and sheets; arbitrary view alpha has platform-version differences. A small moving surface would still need UI layout/transform updates. A stable overlay surface can instead draw the avatar at different positions inside its bounds. [TextureView](https://developer.android.com/reference/android/view/TextureView), [SurfaceView](https://developer.android.com/reference/android/view/SurfaceView?authuser=5).

For existing Android coverage, a custom GLES presenter avoids adding a Vulkan-only dependency. Backend selection must follow actual GPU capabilities, rather than raising the supported-device floor as an incidental performance fix.

## Skia options and their actual thread boundaries

Expo 58 recommends **`@shopify/react-native-skia` 2.14.0**. It is not currently installed. That v2 renderer uses UI-thread drawing; replacing the sprite with v2 Canvas would not by itself meet the dedicated-render-thread objective. [Expo 58 Skia](https://docs.expo.dev/versions/v58.0.0/sdk/skia/), [v2 animation integration](https://wcandillon.github.io/react-native-skia/v2/docs/animations/animations/).

The current unscoped **`react-native-skia` 3.7.3** was published on 22 October 2026. Version and peer requirements were checked against the [published metadata](https://registry.npmjs.org/react-native-skia/3.7.3); selected C++/platform sources were inspected from that release's tarball without installing it. V3 uses Graphite with Metal on Apple platforms and Vulkan on Android. It is a different native dependency from Expo's v2 recommendation. [Migration](https://wcandillon.github.io/react-native-skia/docs/getting-started/migration/).

The two v3 rendering modes have materially different queue behavior:

- **Retained Canvas:** JS records a display list at React commits, UI updates animated values, and a native thread pool produces drawings with at most one frame queued ahead. This removes UI drawing work but retains UI animation/presentation involvement. [Canvas production](https://wcandillon.github.io/react-native-skia/docs/canvas/overview/).
- **SkiaGraphiteView:** a worker can record and submit frames directly. Presentation still occurs on main. Submitted recordings are replayed in order and never dropped; a free-running producer must have backpressure. Keeping only the newest pose before recording is safe; arbitrarily discarding submitted recordings may break texture-upload dependencies. The published `JsiSkGraphiteContext.h` and `RNSkGraphiteTarget.h` corroborate those boundaries. [Graphite View](https://wcandillon.github.io/react-native-skia/docs/canvas/graphite/).

V3 requires Android API 26 and Vulkan 1.1; its manifest filters Play devices without that capability. Unsupported GPU canvases can be blank. This project's RN Android minimum is currently 24 with no app override, so v3 would change device coverage. React/RN/Reanimated/Worklets version floors are otherwise satisfied on paper, not established by a Gaute native build. Both Skia package names must not be installed side by side. [Requirements and Vulkan behavior](https://wcandillon.github.io/react-native-skia/docs/getting-started/installation/).

Skia 3 deserves a measured prototype if reducing native drawing cost is valuable. It is not proof of fully independent presentation, and adopting it must not silently remove currently supported devices.

## Proposed engine and presentation contract

Keep one simulation owner for map and page behavior. It owns autonomous decisions, movement, throws, scroll recovery, terrain decisions, sprite frame selection, and pause/resume state. RN sends semantic commands such as entering a screen, inspecting a venue, or choosing a destination. It receives action/interaction results at boundaries. The worker must choose subsequent legs itself; playing one preplanned leg during a JS stall is insufficient.

The additional runtime has its own heap. Send bounded nearby candidate IDs/positions and terrain data instead of cloning the full all-city catalogue into it. Repeated navigation must reuse the runtime and release obsolete host/geometry references.

Native/UI adapters supply coalesced input: gesture position and velocity, camera and viewport revision, mounted surface geometry, scroll offset/baseline, safe area, keyboard, lifecycle, and accessibility preferences. Map gestures must stop routing every update through `scheduleOnRN`. The worker consumes numeric snapshots without React refs or action closures. Venue actions resolve from IDs on RN only when the user invokes them.

Pose publication contains a generation, owner/host, sequence, monotonic time, position, geographic anchor where applicable, mode/frame, facing, scale/lift/rotation, and opacity. Publish one coherent immutable pose or use a versioned buffer with a bounded retry and last-good fallback. Never hold a UI-visible lock during planning, terrain decoding, I/O, or rendering. Independent scalar atomics alone do not provide a coherent multi-field pose.

Use a latest-pose slot and bounded in-flight presentation. The display consumes the newest usable state and can interpolate within a known trajectory. Preserve ordered semantic events separately; obsolete visual poses can be superseded without losing a drag release or navigation handoff. This prevents load from turning into growing input latency.

## Map integration and visual fidelity

Live map objects remain with their native owner. Camera/project/unproject snapshots must reach the worker without a per-frame RN promise. A native MapLibre adapter can expose camera changes, while projection math can run from a matching camera snapshot where its assumptions are valid. Current north-up, flat map settings simplify that math; padding, insets, map origin, pixel density, zoom and world wrapping still matter. Replacing an existing map delegate or querying live map objects from an arbitrary worker is not the design.

Preserve the existing host handoff between map, app overlay and sheets, including first layout, successful atlas load, final displayed pose, stale-generation rejection and cancellation. Keep localized captions, press/drag/long-press behavior, 44-point targets, VoiceOver/TalkBack actions, and Reduce Motion. A canvas or surface needs an accessibility/touch adapter; drawing the avatar alone does not preserve those features.

Reuse every frame of the existing artwork. The PNG header gives dimensions of 1,088 × 4,000; decoded RGBA represents about 17.4 MB before extra copies. Query the backend's texture limits and repack or page the same pixels if required, without downsampling. A full-screen surface also has a real memory/composition cost: three 1,080 × 2,400 RGBA buffers alone are about 31.1 MB. These are size calculations, not measured allocations. A custom renderer must earn its extra surface cost against the much smaller existing sprite view.

## Implementation order and acceptance

1. **Define the worker core.** Reuse worklet-safe motion, geometry, physics and terrain routines. Move autonomous policy and planning into the worker, preserving existing behavior tests. Keep web behind its existing adapter because native Worker Runtime APIs are unavailable there.
2. **Remove every continuous RN dependency.** Replace map React-frame emission and the JS sprite timer, feed native gestures/camera/scroll directly, and transport terrain bytes through a bounded adapter. Retain application callbacks only for semantic events.
3. **Compare presentation backends with the same core.** First use a minimal existing-view presenter; compare a local native atlas presenter if traces justify drawing isolation. A strict render-thread version uses stable Metal and Android surface hosts. Skia 3 is a separate candidate subject to coverage and queue constraints.
4. **Run release device acceptance.** Test on physical iPhone and Android devices, including high-refresh displays and the oldest retained OS/GPU class. Compare identical deterministic journeys before/after, then run 20–30 minutes of pans, city switches, sheets, details, drag/throw and idle operation.

Acceptance should establish zero steady-state avatar React commits and RN frame messages, continued sprite playback and autonomous next actions during a deliberate 1.5-second RN JS stall, bounded pending work, and stable memory after repeated route changes. Record simulation time, pose age at presentation, UI work, dropped frames, CPU/GPU load, power and thermal behavior. For the strict surface backend, separately test drawing during a controlled main-thread stall; input dispatch will still wait for main. Verify background/display-off stops the loop and resumes without a huge elapsed-time physics jump.

Native inputs require new iOS and Android binaries and a new fingerprint. A local Expo module fits CNG; keep its Swift/Kotlin/C++ under a module directory, configure through plugins, and leave generated root native projects alone. The existing manual Play AAB release rules still apply. [Local modules](https://docs.expo.dev/modules/get-started/), [native views](https://docs.expo.dev/modules/native-view-tutorial/), [module queue defaults](https://docs.expo.dev/modules/module-api/).

This research adds no application dependency or runtime implementation. The proposed performance gains remain to be measured on the affected iPhone. Moving the avatar cannot by itself fix unrelated catalogue, map-GPU or whole-app main-thread work.
