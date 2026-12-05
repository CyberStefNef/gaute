# Local development

Use the exact Node version in `.node-version` (Node 24) and the npm version in
`package.json`. Docker is needed for full backend integration and social previews.
No server SSH key, production environment file or signing key is needed.

```sh
npm ci --prefer-offline --no-audit --no-fund
npm run preview
```

Open `http://localhost:4791`. This builds and serves the actual web app with
fabricated venue/price data. Maps may fetch their public map resources. The
preview has no upload, publication, OTA or production database step. It works for
browsing/UI development without a backend account; social features need the local
backend below. Stop it with Ctrl-C. `npm run web` remains the Expo Metro web server
for live development; its default catalogue is the public production API, so use
the isolated preview when working with synthetic catalogue states.

## Validation

```sh
npm run check
npm run test:integration
```

`check` runs formatting, lint, TypeScript, unused-code checks and unit
tests. Integration builds a release, starts the pinned Convex image on
random loopback ports, creates disposable authentication keys, deploys the actual
functions and tests the compiled HTTP server, contribution publisher and database
backup/restore. It then
removes only the container it created. It does not connect to another developer's
backend on port 3210. Private diagnostic logs stay under ignored `output/`.

The web export is reused while `web-build/` is newer than every web input and came
from a previous integration run; pass `--rebuild` to force one. To iterate, keep
the backend between runs:

```sh
npm run test:integration -- --keep-backend    # repeat; reuses the backend
npm run test:integration -- --stop-backend    # remove it when finished
```

A kept backend is recorded in `output/integration-backend.json` and redeployed
only when `convex/`, `src/`, `server/` or the lockfile changed. It removes itself
60 minutes after the last run ends (`--keep-minutes <n>`, at most 480); a run
without `--keep-backend` removes it at the end. A failed run keeps it only while
it is deployed and answering. One run at a time uses it: a concurrent run in the
same worktree starts and removes its own backend. A killed run's backend removes
itself within two hours. Data persists between kept runs and the tests clean up
what would collide; if a failure looks state-related, stop the backend and rerun.

When CI explicitly provides `CONVEX_SELF_HOSTED_URL` and its local admin key,
integration uses that prebuilt isolated backend instead. Both backend and auth
site must be loopback origins. Never supply production credentials to tests.
The first Docker run downloads the pinned image and can take a few minutes.

## Social and account UI

For an actual app session with its own disposable social backend:

```sh
# Terminal 1: owns the backend and cleans it up on Ctrl-C.
npm run test:social-auth -- --application --serve

# Terminal 2: consumes the runtime descriptor written by terminal 1.
npm run preview:social
```

The backend prints its local URL and writes `output/application-preview.json`.
The app uses actual guest authentication and social functions against synthetic
local data. Sessions expire after 30 minutes by default. Set
`GAUTE_PROOF_HOLD_MINUTES=120` on the first command for a two-hour session.
Stop both commands when finished. These are isolated review sessions; do not keep
real personal data in them. For a persistent Convex development deployment, run
`npx convex dev`, choose local development and configure your app's local backend.
See [Android development/testing](android-development-testing.md) for native
preview URLs, runtime matching and installation. Native modules require a
development client, not Expo Go.

## Dependency changes

Use `npx expo install` for package changes. Expo/RN packages listed in the SDK's
`bundledNativeModules.json` must move as a compatible set. Dependabot opens
security fixes only; routine version upgrades are deliberate changes. Check `npx expo install --check` during
a planned SDK update. A newer FlashList version is not automatically an SDK-supported
version. Other library/tooling PRs still require checks and owner review.

The `glob` and `minimatch` overrides apply only to their vulnerable major-version
ranges. They fix the upstream cancellation/amplification advisories without
forcing the older ESLint minimatch API onto a new major. Keep the locked tree,
`npm audit`, Expo compatibility and both native fingerprints checked together.

Real venue research uses the [GitHub contributor workflow](venue-contributions.md).
Venue data is never part of application code PRs or builds.

Install scripts are approved only for the two locked esbuild versions in
`package.json`; review a changed install script before extending that approval.
