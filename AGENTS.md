Gaute is an Expo/React Native app for Android, iOS and web. The Hono server lives in `server/hosted/`, its Cloudflare Worker in `server/cloudflare/` and the Convex backend in `convex/`. Every client change must work on all three platforms; platform-specific code goes in `.web.*` or `.native.*` files.

## Use the existing stack

Before changing application code, read [implementation conventions](docs/implementation-conventions.md).
For UI or navigation changes, also read [navigation](docs/navigation.md).

Reuse the components and state owners listed there, and compose new feature
components from the existing controls. Add a dependency, change the package
manager or build/test tooling, introduce a framework, or add a parallel UI
component system only when the user explicitly requests or approves that change.
A feature request alone is not approval. If approval is missing, explain the unmet
requirement and the proposed change, then wait.

## Expo APIs change every SDK release

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For Expo or EAS topics outside the versioned SDK reference, fetch https://docs.expo.dev/llms.txt and follow its links to the relevant page.

## Commands

Use npm and the committed `package-lock.json`. Read `package.json` for scripts and
the npm version; use the Node version in `.node-version`. Follow
[local development](docs/development.md) for setup and isolated previews.

```bash
npx expo install <package>  # use instead of npm install <package>; resolves SDK-compatible versions
npm start                   # development-client server (APP_VARIANT=development)
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run `npm run check` before declaring code changes done.

`npm run build` produces the Node/web release. `npm run test:integration` tests the compiled server with an isolated database.

### Iterate cheaply

- Iterate with single test files: `node --import tsx --test tests/<name>.test.ts`.
- Run `test:integration` only when `server/hosted/`, `convex/` or deploy scripts changed. Repeat it with `-- --keep-backend` and finish with `-- --stop-backend`.
- Capture screenshots and galleries only when the user asks for a visual review.
- Build the emulator dev client with `npm run android:emulator` (x86_64 only).
- Run anything longer than a minute in the background and wait for its completion notification rather than sleeping or polling.
- Before ending a session, release what you started: close devices with T3 `device_close` (shutdown), stop recordings, and stop review servers, Metro and backends by PID.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/`. Every file there is a screen, and `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Navigate with `open()` and `back()` from `useAppNavigation()` in `src/lib/use-app-navigation.ts`. They start companion effects without awaiting them and supply cold-entry Back fallbacks. Use `router.setParams` from `expo-router` for parameters within the current destination.
- Docs: https://docs.expo.dev/router/introduction.md

## Releases

Main pushes run `.github/workflows/ci.yml`, which deploys the web/API and signed OTA updates to Cloudflare for the address in `app.config.ts`. OTA updates ship by merging to `main`; this project does not use EAS Update. See `docs/deployment.md`.

Production Android releases are Google Play AABs for the current tester programme, the release authority. Build one only on an explicit manual workflow request (`build_native=true`) with changed native inputs; inspect the fingerprint differences for actual Android native changes first. GitHub Actions builds and signs approved AABs with standard setup, Gradle and signing actions. Never force a same-runtime release. Do not publish standalone release APKs or restore legacy APK routes or runtime fallbacks.

EAS runs cloud builds: `npm run dev:build` for an Android development client, and the iOS flow in `docs/app-store-release.md`. Run EAS CLI as `npx eas-cli@latest <command>`; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand. Configure native behavior in `app.config.ts` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npm run android` or `npm run ios` locally, or `npm run dev:build` on EAS.
- For approved dependency additions, prefer the SDK's recommended Expo module when one meets the requirement. Use the matching versioned SDK docs above.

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

## Outbound communication

Venue research uses public sources. Prepare any outreach requests as local drafts;
do not send email, forward mail, submit contact forms, or message venues on the
user's behalf. Requests to fix venues or complete prices do not authorize contact,
even when they follow a question about sending. Report evidence gaps explicitly.
An explicit user request to change this no-send rule is required before outreach.
Do not bypass the rule through another tool, browser, shell, account, or agent.
