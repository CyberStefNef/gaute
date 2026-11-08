This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npm run lint                # Oxlint (includes Expo rules)
npm run typecheck           # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint, format:check, typecheck, and tests before declaring code changes done.

`npm run build` produces the Node/web release. `npm run test:integration` tests the compiled server with an isolated database. Main pushes deploy through `.github/workflows/ci.yml`; see `docs/deployment.md`.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Main pushes deploy web/API and OTA only. Production Android releases build only AABs for the current Play tester programme, the release authority. They require an explicit manual workflow request and changed native inputs; inspect the fingerprint differences for actual Android native changes first. Do not publish standalone release APKs or restore legacy APK routes/runtime fallbacks. Never force a same-runtime release. Approved native releases build and sign on GitHub Actions using standard setup, Gradle, and signing actions. Use EAS for manual development/Play builds and submissions in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Visual review deliveries

For visual review, use the screenshot gallery described in `docs/visual-review.md`.
Keep screen/state IDs in `validation/visual-review/scenarios.json` stable. Capture
actual synthetic app states with `npm run review:capture`, then regenerate with
`npm run review:gallery`. Prefer the hosted review page so comments save directly. Read submitted feedback
with `npm run review:gallery -- feedback`; do not ask the user to copy it from
the page. Keep the portable gallery as an offline fallback. Refresh affected
states after UI changes; label missing, historical and stale evidence honestly.
Do not include working invitation/transfer codes or private account artifacts.

## Venue data contributions

For adding/researching venues or correcting prices, read
[skills/gaute-venues/SKILL.md](skills/gaute-venues/SKILL.md). Real catalogue data and
drafts belong in the server contribution workflow, never in tracked JSON or PRs.
Application tests use synthetic fixtures only.
