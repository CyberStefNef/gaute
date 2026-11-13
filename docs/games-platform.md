# Games platform

Status, 10 November 2026: the server runtime, three play modes, sandboxed
renderer, Games hub, official games and source-index publishing pipeline are
implemented (see [Implementation](#implementation)). The owner approved the
design and dependencies. The question pilot still needs real group playtesting.

## Product shape

Gaute groups play games during an evening plan. Anyone can create a game with
their own tools, including AI coding assistants, and publish it to Gaute.
Gaute does not include an in-app game builder. The platform supplies what
creators should not have to build: players, multiplayer state, hidden
information, turns, hosting, discovery and an audience of groups out together.

- Official games use the same SDK and contract as community games. They are the
  reference examples in the creator template.
- Every game declares the play modes it supports (see [Play modes](#play-modes)).
  Pass-the-phone and shared-phone games need no group, account or other phones.
- A game is a web bundle: pure game logic plus a rendering client.
- Games are reviewed before they go live in the app. See
  [Review and publishing](#review-and-publishing).
- Results can flow back into the evening (for example, a winner shown on the
  stop). Games never read location, accounts or private visit history.

## Game contract

Logic is separate from rendering. The shape follows Rune's `initLogic` /
`initClient` split and boardgame.io's `playerView`. Both are widely documented, so
AI assistants generate it reliably.

```ts
// logic.ts: authoritative, runs in the server sandbox
import { defineGame, endGame, invalid } from '../../sdk/logic';

defineGame({
  setup: ({ players, locale, random }) => ({/* JSON state */}),
  actions: {
    vote: (state, { playerId, payload, players, random }) => {
      if (state.phase !== 'vote') invalid('Voting is closed');
      state.votes[playerId] = payload.target; // mutate the working copy
      if (done(state)) endGame({ winners: [playerId] });
    },
  },
  view: (state, playerId) => ({/* only what this player may see */}),
  playerLeft: (state, { playerId, players }) => {
    /* optional */
  },
});
```

`manifest.json` beside the logic holds the slug, name, description, player
range (`min` 2–16) and optional translations. There is no version number: a
version is identified by the hash of its code.

```js
// client.js: runs in the sandboxed WebView or iframe
Gaute.onView(({ view, players, you }) => render(view));
Gaute.act('vote', { target });
```

Logic rules, enforced by the creator lint plugin and again at upload:

- Synchronous and deterministic. No `async`, timers, network, `Date`, or
  top-level mutable variables. `Math.random` and the `random` argument use a
  seeded generator.
- State, action payloads and views are JSON.
- `invalid(reason)` rejects an action without changing state.
- Per-player secrets live only in `state`; `view` decides what each player
  receives. The client never receives `state`.
- Default limits: logic bundle 384 KB, client 768 KB, combined code 960 KB, state 512 KB,
  payload 16 KB, view 256 KB, 10 actions per player per second.

## Play modes

Each `manifest.json` lists one or more `modes`:

| Mode     | Who needs Gaute                    | Where the rules run                 | What players see                                                       |
| -------- | ---------------------------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| `phones` | Everyone, in tonight's group       | Server sandbox (Convex)             | Each phone shows its own player's view                                 |
| `pass`   | One person; others are typed names | Hidden sandboxed page on the device | `turn(state)` picks who holds the phone; `view(state, null)` otherwise |
| `shared` | One person; others are typed names | Hidden sandboxed page on the device | `view(state, null)` for the whole group                                |

The contract adds `mode` to `setup`, `view(state, null)` for the shared screen,
`playerId: null` for shared-screen actions and, for `pass`, `turn(state)`.
Between turns the app (not the game) shows a native "Pass the phone to …"
screen; the game page is not rendered until that player confirms. On-device
rules use the same `RUNTIME_PRELUDE` as the server; a request that does not
answer within three seconds ends the game and reloads the page.

Local games keep typed names and state in memory only. Nothing is written to
storage or sent to a server, so leaving the screen keeps a game and closing the
app ends it.

## Question pilot and rematch history

The four question games opt into content-history protocol 1 through private
state `content: { protocol: 1, restored: boolean, seen: string[] }`. After setup,
the host runs the reserved `restoreContent` action with `{ seen }` and
`playerId: null`, before publishing any view. Players cannot call that action.
Games without the marker keep their existing setup behavior. The game rejects
restoration after preparation or play has started. This uses existing SDK actions
and does not require an SDK dependency update.

`seen` contains at most 512 reviewed prompt IDs in exposure order. Only prompts
actually displayed are recorded, including skipped prompts. Custom prompts,
answers and names never enter the history. Games prefer unseen prompts, then
reuse the oldest exposed prompts once the selected pack is exhausted. Legacy
IDs use fixed pack/entry positions; keep those positions stable. New pilot IDs
are explicit and survive wording edits.

Local play keeps history for at most eight games in memory across rematches and
game switches. Closing the app clears it. Group play stores those IDs on the
current game session and carries them into the next session of the same group
and evening. A new evening starts empty. Existing session deletion and retention
apply. No new account history or analytics are collected.

The pilot in `gaute-games/official/*/pilot.ts` adds 30 Would You Rather dilemmas,
30 Never Have I Ever statements, 15 truths, 15 dares and ten Bluff facts. Social
entries carry topics and stable IDs. New facts include bilingual explanations,
primary source URLs and the source-check date. Sources were checked on
10 November 2026. Human group playtesting remains necessary to assess fun.

## Runtime architecture

```
creator bundle ──review──► Gaute game catalogue (served through Convex)

phone/web client                         Convex
┌──────────────────────────┐   act()    ┌────────────────────────────────────┐
│ sandboxed WebView/iframe │──bridge──► │ games.act action → actNow mutation │
│   client.js renders view │            │   QuickJS sandbox runs logic.js    │
│                          │ ◄──query── │   writes state + one view per      │
└──────────────────────────┘            │   player (transactional)           │
                                        └────────────────────────────────────┘
```

### Server: logic in a Convex mutation

Each action is one Convex mutation. It loads the session, runs the action in a
fresh QuickJS (WebAssembly) runtime, writes the new authoritative state and
writes one `views` row per player. Clients subscribe to their own view row with
an ordinary Convex query. Concurrent actions are serialized by Convex's
optimistic concurrency, and a failed or rejected action changes nothing.

Clients do not call these mutations directly. Each operation (`open`, `join`,
`start`, `act`, `leave`, `end`) is a Convex action that runs one internal
mutation (`openNow`, …). A game that hits Convex's own time or memory limit
aborts the mutation and rolls back everything, including any record of the
attempt. The action survives that and calls `failed`, which ends tonight's game
as `failed` and records the failure for that version in `gameFailures`. Three
hard failures of one version within an hour suspend it: it leaves the catalogue
and every running session ends, until a new version is published. Write
conflicts that Convex could not resolve are not counted.

The server is authoritative by default because party games need hidden
information (roles, hands, secret words). Rune's model, which runs the same logic
on every client with rollback, cannot keep per-player secrets. Gaute games are
mostly turn-based, so they do not need client prediction. A public-state realtime
mode with client prediction can be added later without changing the contract.

### Optional 3D prototype

The SDK scene API accepts embedded GLB assets, camera state, object transforms,
clip names and picking callbacks. The native host receives bounded scene commands;
downloaded game JavaScript stays in its sandboxed WebView. Static models use GPU
instancing and animated figures have independent skeletons. The renderer and model
validation code are shared with the browser implementation.

`react-native-webgpu` 0.21.3 and Three.js 0.187.0 are pinned in the app. The Expo
plugin configures the native module. A binary without `WebGPUModule`, a missing
adapter, or native initialization failure uses the browser WebGL2 path. The native
viewport uses Android TextureView composition so it can coexist with Gaute's
navigation and clipping. Rendering currently runs on the JS thread, with GPU
submission paused while the app is backgrounded. Experimental Worklets Bundle
Mode is not enabled.

Shared renderer code is injected by the host and excluded from game code budgets;
model data remains in each game's existing budget. Asset limits, command parsing,
GPU allocation bounds and traffic gates apply before native rendering. The page's
network-disabled CSP is retained. Each game currently reserves one rectangle for
its 3D viewport and keeps HTML controls outside that rectangle.

The prototype host modules are snapshotted in `src/lib/game-3d/` because the
installed SDK remains pinned to its existing reviewed commit. Sync from the SDK
checkout with `npm run games:3d:vendor`; do not edit the snapshot independently.
The SDK's `sdk/scene3d.md` describes the API. The existing Frontier/Brewtown game
now renders its setup and gameplay board through it, including fog, ownership,
plots, couriers, routes, rivalry damage and ruins. Frontier uses a closed planetary grid with twelve pentagons and otherwise hexagonal districts. Clouds are a connected fog canopy that clears with exploration. The small workshop remains a separate developer example. Camera gestures send camera commands rather than
resending every object. In-game sheets hide the native canvas without unloading
models, so WebView controls can receive input through that rectangle.
Native execution and physical-device frame time, memory and battery performance
remain unmeasured. Android JS export is not evidence of native GPU execution.

### Client: sandboxed rendering

The app writes each game page itself (`gameDocument` from `@gaute/games-sdk/document`) from the
reviewed bundle it received from Convex, with a CSP meta tag before any game
code: no network, frames, workers, forms or external resources. Because the page
is inline and cannot reach the network, no separate games origin is needed.

- Native (`src/components/game-frame.tsx`): `react-native-webview` with inline
  HTML at `about:blank`; navigation away is blocked, and storage, cookies, file
  access, new windows and location are off. A crashed web process reloads. Do
  not use Expo DOM components for this: they are meant for the app's own trusted
  code, and the default `@expo/dom-webview` does not have full parity.
- Web (`game-frame.web.tsx`): `<iframe sandbox="allow-scripts" srcdoc>` without
  `allow-same-origin`, so the page runs in an opaque origin, as in Discord
  Activities. Only messages from that frame are accepted. A sandboxed frame may
  still navigate itself, which would carry its views and player names to any
  address, and the page's own CSP cannot stop that. The hosted server therefore
  sends `Content-Security-Policy: frame-src 'none'` with every page
  (`server/hosted/files.ts`): the `srcdoc` page still loads, and any navigation
  of the frame is blocked (verified in Chromium).
- Games feel native without a Gaute UI system: creators keep full freedom (any
  framework, canvas or WebGL), and the platform makes the page indistinguishable
  from the app around it:
  - The app's design tokens are inline CSS variables on `<html>` from the first
    paint, with shadcn/ui names (`--background`, `--card-foreground`, `--radius`,
    …) and `.dark` toggled. Inline values beat a stylesheet's `:root`, so games
    built with stock shadcn/ui or Tailwind adopt Gaute's colours, radius and
    light or dark mode with no setup. Theme changes reach a running game live.
  - React Native Web's font stack (`--font-sans`): SF on iOS, Roboto on Android,
    as in the app.
  - No border or inset; the app background behind; no bounce, overscroll, zoom,
    text inflation, tap flashes, long-press callouts, link detection or
    pull-to-refresh. The page stays hidden until its first render, so it never
    flashes white.
  - A running game owns the full screen with no app header, tabs, companion gap
    or width limit. Native safe areas still protect its controls.
  - The SDK supplies an optional `PauseMenu` (also used by the template and
    official games) and `useGameBack` for Android Back. It exposes `controls` and `host(action)` on `useGame()` (and on the
    plain client). Games render their own Back and session controls. Only the
    app-advertised `back`, `leave`, `end`, `replay` and `players` callbacks may
    run; these never enter game rules. Group End remains host-only.
  - `haptic(style)` asks the app for native haptic feedback (rate-limited).
  - The companion is hidden during play. Games may still request reactions,
    which follow the companion's normal behaviour when it is visible again.
  - Each game has a square SVG icon and short how-to-play steps, shown on its
    card and on its page (`/game?game=…`), where players choose how to play.
    `@gaute/games-sdk/icon` allows only shapes and gradients; the build and the
    importer apply it, and the app scopes each icon's ids.

### Bridge

One versioned protocol (`@gaute/games-sdk/protocol`). The game sends `ready`,
`shown` (first render done), `act`, `host-action`, `haptic` and `failed` (an uncaught error
before the first render, reported by the page itself); the app answers with
`init` (locale, theme tokens, snapshot), `update`, `theme` and `result`. The app
validates every message and treats it as untrusted, and also limits a page to ten
actions a second. Messages from a game are limited to 64 KB; messages from the
app, which carry a view of up to 256 KB plus players, theme and escaping, to 1 MB.
On phones both arrive as strings, on the web as objects; the limits are the same.
A page that reports `failed`, or has not drawn within 10 seconds, is replaced by
"This game could not start." with **Try again**. Games receive session-scoped player
handles, never profile IDs, tokens or location. The bridge exposes Gaute features
(players, turns, results) and no native device APIs
(App Store 4.7.2).

## Spike results

A throwaway Convex project, deployed to a disposable backend using the pinned
`scripts/deploy/convex.compose.yml` image, ran QuickJS (`quickjs-emscripten-core`
0.32.0, browser single-file build) inside Convex mutations. It used a hidden-role
game, a 171 KB Piccolo-style card deck and hostile bundles. All numbers are
local, client round trip.

| Check                                                         | Result                                                                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| QuickJS runs in a Convex mutation (default runtime, not Node) | Yes, after the three integration fixes below                                                                               |
| Hidden information                                            | Imposter view had no secret word; no crew view saw the imposter before reveal                                              |
| Six concurrent votes                                          | All committed, none lost, version 1 → 7, phase moved to reveal                                                             |
| Determinism                                                   | Same seed gave the same secret assignment                                                                                  |
| Invalid action / non-player                                   | Rejected without state change                                                                                              |
| Small game action                                             | p50 36 ms, p95 56 ms                                                                                                       |
| 171 KB card-deck action                                       | p50 83 ms, p95 100 ms (bundle is re-evaluated each action)                                                                 |
| First action on a fresh isolate                               | 146 ms (WebAssembly instantiation)                                                                                         |
| Infinite loop                                                 | Interrupted after 200 interrupt checks, about 60 ms                                                                        |
| Escape probes                                                 | `fetch`, `require`, `process`, `Date`, `WebAssembly`, timers, XHR all undefined; `eval`/`Function` stay inside the sandbox |
| Memory bomb                                                   | Ended by Convex's 1 s function limit, not QuickJS (see below). The next action ran normally                                |

Integration fixes required for Convex's runtime:

1. `newQuickJSWASMModuleFromVariant` and the variant package use dynamic
   `import()`, which Convex rejects. Construct `QuickJSWASMModule` with
   `QuickJSFFI` and the Emscripten module loader through static imports.
2. The Emscripten loader reads `import.meta.url`, which Convex rejects. The
   WebAssembly is embedded, so the value is unused; the build must replace it
   with a constant (a vendored file, patch or bundler define).
3. Convex module path components allow only letters, digits, underscores and
   periods.

The CPU limit must count interrupt checks, not wall time: `Date.now()` is frozen
inside a mutation, so `shouldInterruptAfterDeadline` would never fire.

Memory finding: QuickJS's memory limit works, but near the limit QuickJS runs
garbage collection on each failed allocation inside native built-ins
(`String.prototype.repeat`, `Array.prototype.fill`). The interrupt handler does
not run there. Locally these bombs took 1–26 s at 2–16 MB limits. In Convex the
1 s function limit ends them, the transaction rolls back and the backend stays
healthy. A malicious bundle could still occupy mutation slots, so review before
publication, per-session rate limits and automatic suspension of a bundle after
repeated failures are required.

Follow-ups: cache compiled bundles if QuickJS bytecode serialization is exposed,
keep large card data out of hot paths, and measure on the production deployment.

## Review and publishing

Games are published through the public repository
[CyberStefNef/gaute-games](https://github.com/CyberStefNef/gaute-games), entirely on
GitHub's free tier for public repositories (owner decision, 9 November 2026). Gaute
runs no upload service or review queue.

1. A creator uses the SDK's `gaute-game new <slug>` command to start an
   independent public GitHub repository. Its checks and simulator run locally.
   The creator commits source, lockfile and licence. Generated bundles and
   binaries are not committed or uploaded by creators.
2. The creator submits `index/<slug>.json` to the central games repository:
   `{ "repo": "https://github.com/owner/game", "commit": "<full 40-character SHA>" }`.
   An optional `path` selects a source folder instead of the repository root.
   CI fetches the bounded GitHub source archive at that commit, extracts regular
   files without symlinks or parent traversal, and builds with the installed
   Gaute SDK, React and Tailwind toolchain. It does not install dependencies or
   run contributor scripts, Vite/PostCSS configuration or Tailwind plugins.
   Source imports use plain paths without Vite queries or fragments and stay
   within the archive or the approved installed stack. Every local stylesheet is
   checked before Tailwind processes it.
   CI validates the resulting metadata, icon, content hash and sizes and uses
   the same sandbox playtest as official games. A missing or invalid source pin
   fails the build; it is not silently removed.
3. `CODEOWNERS` requires the owner's review: the human check of pinned source, CI-built game, licence, content and
   behaviour. The pull request template records the MIT licence and content rules.
4. Merging to `main` builds `catalogue.json`, signs it with an Ed25519 key held
   only in that repository's Actions secrets, and deploys it with the simulator to
   GitHub Pages.
5. `gameCatalogue.sync` (Convex Node action, every 10 minutes) fetches the
   catalogue and signature, verifies them against the public key built into Gaute,
   validates every entry again and imports changed games one at a time. Games that
   left the catalogue are removed and their sessions end as `removed`.
   `GAUTE_GAMES_BLOCKED` (comma-separated slugs) withholds games immediately in an
   emergency: blocked games are never listed, served or run, and the next sync
   imports the same catalogue again under the changed list, so blocking and
   unblocking need no new publication.

Every version is identified by its content hash and pinned by each session.
Importing a new version ends running sessions of the old one at once as
`updated`; lobbies, which have no state yet, move to the new version. Takedown removes the index entry, reverts an official game, or uses the block
list. Upstream repository changes have no effect until a new pin is reviewed. Player reports reuse the existing
moderation flow and lead to such a revert.

Review before publication is the gate for app-store compliance (Apple 4.7.1, Google
Play's untrusted-WebView-content rule) and for abuse such as the memory bomb. It is
not a temporary rollout flag.

Official source lives in `gaute-games/official/<slug>/`, with shared official
controls in `official/_kit/`. Community registration files live in `index/`.
Each official game separates its rules (`logic.ts`), renderer (`client.tsx`),
question content (`content.ts`) and interface translations (`strings.ts`). The
question pilot and its sources remain in `pilot.ts`.

## Creator tooling

All in the games repository, on [Vite+](https://viteplus.dev) (`vp`):

- `gaute-game new <slug>` creates a standalone project with the existing npm,
  Vite+, React and Tailwind stack. `gaute-game dev .` opens its simulator;
  `gaute-game check .` runs the bundle and sandbox checks; `gaute-game build .`
  writes an ignored local preview bundle. CI builds the source independently. Generated `npm run check` also checks types and style.
- `npm run new -- <slug>` remains the maintainer command for official games.
- `vp dev` opens the simulator: one phone per player side by side, the pass-the-
  phone gate, the shared screen, light/dark and language toggles and an event log.
  It runs rules and pages exactly as the app does. The same simulator is public on
  GitHub Pages.
- `vp test` and `vp check` are the checks CI runs.
- `AGENTS.md` states the contract, limits and styling rules for AI coding tools.
- Remix: start from a game's source repository. Indexed games use MIT.

An MCP server, `npm create gaute-game` and an `llms.txt` remain possible additions.

## App-store requirements

| Rule                                                             | Platform response                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Apple 4.7.1: filtering, reports, blocking; digital sales via IAP | Review before publication, existing reports and blocks; no in-game sales initially            |
| Apple 4.7.2: no native APIs without Apple's permission           | Bridge exposes only Gaute features                                                            |
| Apple 4.7.3: consent before sharing data with each game          | Join screen states what the game receives (display names)                                     |
| Apple 4.7.4: index of all games with universal links             | Public catalogue with one link per game                                                       |
| Apple 4.7.5: age restriction per game                            | Age rating at review; declared age gating                                                     |
| Apple 1.4.3: no encouraging excessive drinking                   | Content rule enforced at review                                                               |
| Google Play Device and Network Abuse                             | JavaScript in a WebView is allowed; only reviewed Gaute-hosted bundles load in the native app |

Creator revenue would later use Apple's Mini Apps Partner Program (85% on
qualifying in-app purchases, Advanced Commerce API, Declared Age Range API).

## Prior art

| Project                                                                                            | Taken                                                                               | Not taken                                                   |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [Rune](https://developers.rune.ai/docs/how-it-works/syncing-game-state) (MIT, active 2026)         | Logic/client split, determinism rules, limits, CLI, multi-player dev UI, MCP server | Client-side authoritative logic (no secrets); their hosting |
| [boardgame.io](https://boardgame.io/)                                                              | `playerView` secret views, server-authoritative moves                               | Its server and lobby                                        |
| [Figma plugins](https://madebyevan.com/figma/an-update-on-plugin-security/)                        | QuickJS/WebAssembly sandbox for untrusted logic                                     | —                                                           |
| [Discord Activities](https://docs.discord.com/developers/activities/development-guides/networking) | Sandboxed iframe on a separate origin, CSP, typed SDK bridge                        | Network proxy (games get no network)                        |
| [Reddit Devvit](https://developers.reddit.com/docs/guides/tools/playtest)                          | Upload, then private playtest before release                                        | —                                                           |
| Playroom Kit, AirConsole, Colyseus                                                                 | —                                                                                   | Hosted/closed platforms or dedicated room servers           |

## Implementation

Server runtime, as built:

- `@gaute/games-sdk` lives in the games repository and is a dependency pinned to a
  commit (`git+https://github.com/CyberStefNef/gaute-games.git#<sha>`; npm fetches
  it as a tarball, so no SSH access is needed). Exports: `logic`, `client`,
  `protocol`, `runtime` (the shared rules prelude), `document` (the CSP game
  page and hidden rules page), `react` and `tailwind.css` (for game pages only;
  React is an optional peer dependency the app never loads). Update the pin to
  adopt SDK changes.
- Games are typed end to end from one `defineGame` definition: each action's
  payload validator (a function or a Standard Schema) defines its payload, runs
  in the runtime before the action and rejects bad input; the page binds hooks
  with `gameClient<typeof game>()`, so action names, payloads, the view and
  translation keys are checked by TypeScript.
- Games, including the official Imposter and Tonight Cards, live in the games
  repository and arrive through the signed catalogue (see
  [Review and publishing](#review-and-publishing)): `convex/gameCatalogue.ts`
  (fetch and signature check), `gameCatalogueParse.ts` (validation) and
  `gameCatalogueStore.ts` (import into `gameBundles` and `gameBundleCode`).
- `scripts/vendor-quickjs.mjs` (`npm run quickjs:vendor`) writes
  `convex/vendor/quickjs_module.js`, the QuickJS loader with `import.meta.url`
  replaced. It is committed because the deploy job installs with
  `--ignore-scripts`; a unit test fails when it is stale. QuickJS packages are
  pinned exactly.
- `convex/gameSandbox.ts`: one fresh QuickJS runtime per call with the limits
  above, seeded randomness, no `Date`, and output size checks. Logic failures
  raise `GameFailure` and end the session as `failed`.
- `convex/games.ts`: `catalogue` and `bundle` (playable games from the database),
  `current`, the actions `open`, `join`, `start`, `act`, `leave`, `end` (each
  running its internal `…Now` mutation), the internal `failed` and `sweep`.
  Group sessions always run in `phones` mode.
- `convex/gameModel.ts`: `findGame` and `findGameCode` return only playable
  versions (published, not blocked, not suspended); `endGameSessions` ends or
  moves a game's sessions when its version changes or it is withdrawn.
- App: Tonight's **Play a game** opens `/games` (catalogue, group lobby and
  own-phone play). **Play on this phone** opens `/play?game=…` (names, mode,
  pass gate and local play). `GameHost` connects a frame to a snapshot;
  `GameRules` runs on-device rules in a hidden frame.

Session rules:

- A group has at most one session, for its current evening. Opening a game
  replaces finished or abandoned ones. Only members taking part tonight can
  open, join or act, through their own linked group membership.
- Opening or joining shares the member's group name with the other players. The
  sharing pause and account suspensions apply to opening, joining, starting and
  every action; leaving and ending stay available. The app sends these through
  the same privacy gate as sharing mutations. Names are hidden from a viewer who
  blocked, or was blocked by, that member, as in group snapshots.
- Logic receives handles (`p1`, `p2`), never member or account IDs. Clients get
  the roster, their own handle and only their own view row.
- Members who leave tonight or the group leave the game at the next game
  mutation; the game's `playerLeft` runs, or the game ends below its minimum.
- A new version ends running sessions as `updated` when it is imported; a
  withdrawn game ends them as `removed`; a suspended one as `failed`.
- Rate limit: 10 actions per player per second. Payloads are limited to 16 KB.
- Retention: finished sessions are deleted after an hour and any session idle for
  12 hours (15-minute cron), each found through its own index so long-running
  games never hold back expired ones. Member data deletion removes every session
  the member played in. All game tables are in the administrative restore set.
- Local play (pass and shared) runs actions one at a time on the latest state,
  and drops a reply for a game that was ended or restarted meanwhile.

## Approved dependencies

Approved by the owner on 9 November 2026, per [AGENTS.md](../AGENTS.md):

- `quickjs-emscripten-core` and `@jitl/quickjs-singlefile-browser-release-sync`
  (MIT) for the Convex sandbox, plus the build step for the `import.meta` fix.
  Installed.
- `react-native-webview` 14.0.1 through `npx expo install`. Installed; it is a
  native change, so it needs a new development and store build before OTA
  updates can use it.
- New packages owned by Gaute: game SDK, CLI, lint plugin, MCP server and
  template.

## First slice

1. Done: `gameSessions` and `gameViews` tables, sandbox module, sessions scoped
   to a Tonight group's members. Community bundles get their own table with
   upload.
2. Done: Tonight Cards (Piccolo-style) and Imposter (hidden role).
3. Done: play modes, bridge, sandboxed renderer on web and native, Games hub
   and local pass/shared play. Verified in the web app; native needs a device
   run on a new development build.
4. Upload, automated checks and operator review queue.
5. Creator template, CLI simulator and MCP server.

## Expanded default budgets

The creator SDK and host now allow 512 KB state and 256 KB per private view for
every game. Logic may use 384 KB and the client 768 KB, with a combined 960 KB
ceiling so a code row fits within the database document limit with metadata.
QuickJS receives 32 MB memory and 800 interrupt checks; its stack remains 512 KB.
Payloads stay at 16 KB, results at 4 KB and the player action rate at 10/s.
The existing 1 MB host-message budget carries an expanded view without a protocol
change. Import validation measures UTF-8 bytes, including the combined code size.
Local rules outcomes use the same state/view/result checks as server play.

`sdk/limits.mjs` in gaute-games exports `GAME_LIMITS`. `convex/gameLimits.ts`
mirrors that contract for this host, including clients using the currently
pinned SDK version. A new SDK pin is unnecessary for the unchanged wire protocol.
The server's hard execution deadline and existing version suspension still apply.
Broader budgets do not imply realtime prediction or multi-day session support.

## Renderer compatibility at publication

The catalogue importer derives `requiresScene3d` from the SDK marker in the
validated client script. Clients advertise `scene3d: true` only when their host
implements that API. Old clients omit it: they do not list 3D games, cannot fetch
their bundles, and cannot open or join their lobbies. Their existing 2D games
remain available. This allows the web host and catalogue to ship while native
store builds await publication.

## Game flow and content review, 10 November 2026

The review covers the app's catalogue, local-player setup and the 12 official
entries, including the Brewtown prototype. Source changes are in `gaute-games`;
they reach the app through the signed catalogue after publication.

| Game                 | Change or finding                                                                                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Charades             | Remove category selection. Shuffle all topics, keep actor-only words and the pass gate. Refill an exhausted deck without shortening the turn.                                                                                |
| Who Am I?            | Remove category selection and mix all topics. Keep the ready screen before the word and timer appear.                                                                                                                        |
| Would You Rather     | Default to a mixed deck. Replace the entire Silly pack and its ten pilot additions with choices involving social costs or conflicting preferences. Strengthen weak choices in the other packs. Themed packs remain optional. |
| Never Have I Ever    | Default to a mixed deck. Replace routine activities and generic reflection prompts with confessions that invite a story. Keep private answers until reveal.                                                                  |
| Truth or Dare        | Default to a mixed deck. Replace 31 dares with short challenges the group can do at the table. Remove posting, calling outsiders and phone-swapping tasks. Replace Chicken with Skip and remove the skip-based award.        |
| Tonight Cards        | Replace weak story hooks and repeated duels. Keep temporary rules and group votes.                                                                                                                                           |
| Quiz Night           | Double the full earned score, including bonuses, as the interface promises. Reset the optional double-down choice each question.                                                                                             |
| Bluff                | Clear the draft answer each round. Keep gradual reveals and hidden authors. Legacy facts still lack the pilot's source records and explanations.                                                                             |
| Imposter             | Already deals mixed topics without setup. Its category is a clue for the imposter, so keep it.                                                                                                                               |
| Two Truths and a Lie | Player-written statements are the game itself. Keep simultaneous preparation and hidden future statements.                                                                                                                   |
| Werewolves           | Roles are automatic. Keep secret night actions, discussion and voting. Elimination is part of this game's rules.                                                                                                             |
| Brewtown             | Map size changes the strategy game's length, so retain the choice. Its ongoing 3D work needs separate device and performance validation.                                                                                     |

Mixed question decks reuse the original prompt IDs so rematch history also works
when switching between themed and mixed play. Content remains bilingual. Automated
checks verify rules, secrecy and completion; they do not establish whether a group
finds a prompt funny. Group playtesting and fresh visual captures remain outstanding.

### Follow-up content review

The owner's clarification prioritises the choice of content over slang. A dilemma
needs conflicting preferences or a cost on each side. A confession should invite
a story. A dare needs a clear interaction or reveal, rather than an arbitrary
performance. Familiar words can still work in guessing games because players
must mime, describe or conceal them. Making every word unusual would undermine
those games.

| Game                 | Content decision                                                                                                                                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Would You Rather     | Replace flat preferences, repetitive boss/ex scenarios and low-cost pilot choices with decisions about friendship, money, privacy, independence and reputation. Keep some fantasy dilemmas with explicit costs.                                                               |
| Never Have I Ever    | Replace routine activities with specific admissions, including cancelled plans, unread messages, money excuses and friendship conflicts. Keep existing story-worthy confessions.                                                                                              |
| Truth or Dare        | Replace singing, poems, wedding speeches and exercise tasks with bluffs, paired scenes, disagreements and guesses about each other. Remove duplicate first-impression and apology tasks.                                                                                      |
| Tonight Cards        | Replace weak icebreakers and naming towns or pizza toppings with group predictions, believable lies and timed rounds of bad dating messages or party excuses. Temporary rules now provoke disagreement or invented statistics, with matching expiry text.                     |
| Charades             | Mix familiar actions with playable scenes such as leaving a party unnoticed, carrying too many drinks and seeing the bill after offering to pay. Preserve easy prompts and harder two-point scenes.                                                                           |
| Who Am I?            | Keep recognisable animals, jobs and fantasy identities. Add familiar objects and roles such as a ring light, power bank, streamer and food delivery rider. All topics remain mixed.                                                                                           |
| Imposter             | Keep common words that support ambiguous clues. Add one automatically dealt Online category with related terms such as mute, block, ghosting and unfollow. No category setup is added.                                                                                        |
| Quiz Night           | Replace six elementary recall questions with sourced questions whose answers offer a surprise. Retain geography, nature, history and sport.                                                                                                                                   |
| Bluff                | Retain unusual true facts, where plausible fake answers are the point. Replace the obvious definition of pålegg with Minecraft's accidental Creeper origin, including explanation, aliases and a primary source. Older unsourced facts still need a separate accuracy review. |
| Two Truths and a Lie | Players write the content. Add a short suggestion to use a close call or a story friends still mention; do not add mandatory themes.                                                                                                                                          |
| Werewolves           | Keep roles, discussion and secret choices. Refresh three incidental narration variants. The interest comes from other players' actions, not a question deck.                                                                                                                  |
| Brewtown             | Retain the strategy content. Recipes, transport, research, expansion and attacks compete for limited resources and turns. This review does not change its concurrently developed systems or art.                                                                              |

Both language versions change together. Original history IDs and pack positions
remain stable. New factual material records its primary source beside the content:
[Mojang](https://www.minecraft.net/en-us/article/meet-creeper),
[NASA](https://science.nasa.gov/venus/venus-facts/),
[EA](https://www.ea.com/games/the-sims/the-sims-4/news/reimagining-sims-sessions) and
[Nintendo](https://play.nintendo.com/news-tips/tips-tricks/animal-crossing-new-horizons-discover-tips/),
[Nintendo history](https://www.nintendo.com/en-gb/Hardware/Nintendo-History/Nintendo-History-625945.html),
[DENSO](https://www.denso.com/global/en/technology/qrcode/) and
[Bluetooth SIG](https://www.bluetooth.com/about-us/bluetooth-origin/).
Group playtesting is still needed to judge the revised content.

## Input responsiveness

Game actions reuse the social runtime's authenticated Convex WebSocket connection.
Local transition, deletion, ownership and privacy fences are checked before the
send and again before accepting its response; the server still validates the
captured profile and group membership. Token refresh belongs to the connection,
rather than each tap. Other account and recovery operations retain their existing
HTTP authorization path.

Clients pin a session's `bundleHash` in its mutation. The normal action path runs
one internal mutation; the extra pinned-session query runs only after an unexpected
hard failure. It validates the exact session and hash, including ended sessions,
so a delayed failure cannot be assigned to a replacement game. Older clients
without a hash retain the preflight path.

Successful game actions acknowledge their committed snapshot version. The SDK
handles state and acknowledgement in either order and keeps `busy` and typed
`pending` feedback until that version is present. Selections highlight locally
while points, correctness and other players' choices remain authoritative. Failed
requests clear pending feedback. The bridge bounds response waits and never
retries a game action automatically. Reloaded documents cannot receive the old
document's action results. Theme tokens are applied on initialization/theme changes,
not on every game update.

Android Back is sent to the active game's registered handler. The shared pause
menu closes if open and opens otherwise; a game without a handler requests its
advertised Back callback. Opening the menu does not pause multiplayer play.
Native safe areas remain outside the game content. Publish/import the updated
game catalogue before releasing the app shell that delegates navigation to games.
