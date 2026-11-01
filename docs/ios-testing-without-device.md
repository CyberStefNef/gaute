# Local iOS testing for Gaute on Linux

The requirement is to execute the app on this Linux machine, without an owned iPhone or a cloud execution service. Research and host checks were performed on 23 October 2026. The earlier hosted-service recommendation did not satisfy this constraint.

The strongest local candidate is a macOS Tahoe VM under QEMU/KVM, using reims-vgpu for accelerated graphics, with Xcode 26.x and Apple's iOS Simulator inside the guest. Basic hardware checks passed on this machine. The complete simulator/Gaute stack has not been booted or validated, so this remains an experimental setup to prove rather than a working test environment.

## A local macOS VM with graphics acceleration

[reims-vgpu](https://github.com/steelbrain/reims-vgpu) provides a virtual graphics device for macOS guests. Its Linux path runs an x86-64 macOS VM under KVM and translates graphics through Vulkan. It includes QEMU integration and `reims-ctl` for VM management, with installers downloaded from Apple. Unlike a plain framebuffer VM, this addresses the graphics layer needed to investigate an animated native map application. [Project documentation](https://github.com/steelbrain/reims-vgpu/blob/master/README.md).

The proposed execution chain is:

```text
This Linux machine
  → QEMU/KVM with reims-vgpu and host Vulkan
    → macOS Tahoe 26 guest
      → Xcode 26.4 or later within the 26.x series
        → supported iOS Simulator runtime
          → Gaute native app with MapLibre and its animated avatar
```

The project's measured notes describe a macOS 26 guest reaching the desktop and using Safari on a Radeon 780M through RADV. They also explain the AMD guest-memory import path using `/dev/udmabuf`. That is evidence for the approach, not a compatibility result for this machine's older Radeon GPU or for iOS Simulator. [AMD measurements and implementation](https://github.com/steelbrain/reims-vgpu/blob/master/docs/qemu.md).

An Xcode crash report on an AMD Linux host initially looked relevant. Reading the whole thread changes its interpretation: the reporter confirmed on 22 October that switching the guest from macOS 15 to Tahoe fixed the crash. It should not be cited as proof that Xcode is universally broken in this VM. [Xcode report and follow-up](https://github.com/steelbrain/reims-vgpu/issues/128).

## Checks on this machine

Read-only checks established:

- Host: x86-64, AMD Ryzen 7 5700U, approximately 38 GiB RAM.
- KVM: opening `/dev/kvm` and querying its API succeeds, returning version 12.
- GPU: Vulkan instance creation succeeds and reports `AMD Radeon Graphics (RADV RENOIR)`, Vulkan `1.4.354`.
- AMD memory import prerequisite: `/dev/udmabuf` opens for reading and writing.
- GPU render node: `/dev/dri/renderD128` is accessible.
- Current mapping limit: `vm.max_map_count = 1048576`.
- Available filesystem storage: approximately 33 GiB, shown as 34 G by `df -h`.
- Rust: installed compiler 1.95.0; current reims-ctl source requires 1.98.1.

These probes establish access to the underlying devices and a usable Vulkan driver. They do not test reims-vgpu's translated shaders, a macOS boot, CoreSimulator, or Gaute. The current Rust requirement is explicit in [the CLI manifest](https://github.com/steelbrain/reims-vgpu/blob/master/crates/reims-ctl/Cargo.toml).

The upstream Linux VM example creates a 128 G virtual disk. A sparse virtual disk does not immediately consume that much real storage, but macOS, Xcode, runtime downloads, native dependencies and build output all grow it. With only approximately 33 GiB free on the shared workspace filesystem, storage must be planned before a full installation. Reserving roughly 100–150 GB of real working space is an engineering budget for this experiment, not an upstream minimum. No existing files were deleted. [VM creation defaults](https://github.com/steelbrain/reims-vgpu/blob/master/crates/reims-ctl/src/cli.rs).

Research files and host probe output are under `/tmp/gaute-local-ios-research`. No VM, emulator package, system setting or Rust toolchain was installed or changed.

## Compatibility with Gaute

`package.json` contains Expo `~58.0.16` and React Native `0.88.0`. Expo's versioned compatibility table requires **iOS 16.4 or later and Xcode 26.4 or later**. React Native's lower helper minimum alone is not the application's complete requirement. [Expo SDK 58 requirements](https://docs.expo.dev/versions/v58.0.0/).

An x86-64 guest should use a compatible Xcode 26.x release. Xcode 27 runs only on Apple Silicon; installing that version in an x86-64 guest would not solve the problem. The specific simulator runtime and Gaute's simulator architecture must be checked before building. An ARM-only simulator archive cannot simply be installed in an x86-64 simulator. Testing the user's exact newest iOS release is a separate compatibility requirement; this proposal does not establish it. [Apple Xcode support](https://developer.apple.com/xcode/system-requirements/), [Xcode 27 Intel deprecation](https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes).

For a local build, copy the current source into an isolated guest checkout, excluding existing generated `ios/` and `android/` projects. Let Expo generate its native project there. After installing dependencies and a compatible simulator, the release-build command is:

```sh
APP_VARIANT=production EXPO_PUBLIC_POSTHOG_ENABLED=false \
  npx expo run:ios --configuration Release
```

This command runs inside the macOS guest and uses local Xcode; it does not request an EAS build. Its flags were checked against the installed CLI help. Gaute needs its own native app because of MapLibre and custom native modules. [Expo native compilation](https://docs.expo.dev/more/expo-cli/).

## Direct iPhone emulation with Inferno

[ChefKiss Inferno](https://github.com/ChefKissInc/Inferno) is an actual QEMU-based Apple ARM device emulator. The [iPhone-VM frontend](https://github.com/UltraFEmotes/iPhone-VM) provides a Linux CLI and browser UI, automating firmware restoration and app installation. This is a relevant local alternative omitted from the initial research.

Its documented tested configuration is an iPhone 11 with iOS 14.0 beta 5, below Gaute's iOS 16.4 minimum. Later versions including iOS 17 and 18.5 are listed as experimental. The iPhone CPU is emulated in software, and the frontend's current release notes say guest Metal/AGX acceleration is unavailable. That makes this a weaker candidate for the full map/avatar workload, despite being useful for iOS emulation research. Booting an old SpringBoard would not demonstrate that Gaute runs. [Supported versions and execution model](https://github.com/UltraFEmotes/iPhone-VM/blob/main/README.md), [graphics limitations](https://github.com/UltraFEmotes/iPhone-VM/releases).

## Other local tools

xtool builds, signs and installs SwiftPM-based iOS applications on Linux. It does not supply an iOS execution runtime. Expo/React Native build support remains an open feature request. It could complement a suitable runtime in the future, but cannot replace one. [xtool](https://github.com/xtool-org/xtool), [Expo request](https://github.com/xtool-org/xtool/issues/364).

Darling currently describes basic experimental macOS GUI support and future iOS support requiring its own UIKit implementation. This does not provide the modern iOS UIKit/CoreSimulator environment Gaute needs. [Darling status](https://www.darlinghq.org/).

touchHLE targets early 32-bit iOS applications and explicitly excludes 64-bit iOS. Gaute cannot run there. [touchHLE scope](https://github.com/touchHLE/touchHLE).

The darwin-vm project advertises newer emulated iPhone models, but explicitly excludes graphics, GUI apps and full SpringBoard. A current Darwin shell does not execute Gaute's interface. [darwin-vm scope](https://github.com/Passw/jprx-darwin-vm).

## The experiment to prove the local setup

First establish sufficient storage and install a pinned reims-vgpu build outside the application repository. Use the project's own host checks and AMD configuration, then prove each layer independently:

1. Boot macOS Tahoe with accelerated graphics and verify that repeated graphics workloads remain stable.
2. Start a compatible Xcode 26.x release and boot its supported iOS Simulator. Confirm the runtime and CPU architecture.
3. Build and launch the complete Gaute app, with MapLibre, bubble rendering and the avatar enabled. A desktop boot alone is insufficient.
4. Keep one app process running for at least 30 minutes. Exercise map pan/zoom, bubbles, list scrolling, tabs, account and transparent sheets. Include a separate stationary run.
5. Capture process memory, allocation and JS/CPU evidence, outstanding measurements, callback counts and navigation delays. Record app/OTA identity so updates do not silently change a run.

Use development builds to attribute repeated work and a release build for before/after behavior. The translated GPU and VM scheduling can introduce their own stalls, so compare Gaute workloads under the same environment and check whether the guest itself is degrading. This can expose accumulation in application code without claiming that local VM frame rates equal iPhone 14 frame rates. [Apple simulator graphics behavior](https://developer.apple.com/documentation/metal/developing-metal-apps-that-run-in-simulator).
