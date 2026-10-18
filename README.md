# Gaute

A beer map and evening planner for Android and the web at [gaute.beer](https://gaute.beer). Explore researched venues, compare beer prices, plan a walk, and share a group evening with private ratings and offline beer counters. The interface supports English and Norwegian Bokmål; venue currencies remain NOK, SEK, or DKK.

## Development

Use Node 24 (see `.node-version`) and npm:

```bash
npm ci
npm run web
```

`npm run preview` builds the app with a local API and isolated plans at `http://localhost:4791`. Its database and files live under ignored `output/preview/`. No deployment or signing credentials are required.

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run test:integration
```

`npm run format` applies Oxfmt; `npm run lint:fix` applies Oxlint fixes. Oxlint retains the Expo environment-variable rules through the upstream Expo plugin. That plugin currently pulls ESLint in transitively; ESLint is not the lint runner. TypeScript validates imports through React Native's conditional package exports; Oxlint's namespace check is disabled only for the RN Primitives wrappers where it reports false positives.

Android uses MapLibre, and browser maps use Leaflet. Native modules require a development client rather than Expo Go. `npm start` starts the development client server; `npm run dev:build` builds a development client with EAS. Generated `android/` and `ios/` folders are not maintained by hand.

## Layout

- `src/app/`: Expo Router screens shared between Android and web.
- `src/components/`, `src/lib/`: UI, offline storage, localization, maps, and shared domain logic.
- `server/hosted/`: production Node HTTP service, SQLite implementation, APK downloads, and signed Expo updates.
- `server/queue/`: group queues, ratings, notifications, live events, and payments.
- `server/db/schema.ts`, `drizzle/`: canonical queue schema and immutable migrations. Generate new migrations with `npm run db:generate`.
- `server/index.ts`: separate research service for data imports and evidence.
- `public/`: web shell and install metadata; `scripts/prepare-web.ts` produces public venue pages.
- `tests/`: unit tests and an integration test against the compiled server using an isolated temporary database.

## Deployment

Pushes to `main` validate the project, build and sign an arm64 Android APK and a Play bundle for all four existing architectures, prepare a signed update for the current native runtime, and deploy the website/API and APK to the existing server. After server deployment succeeds, the same release is submitted to Google Play's existing internal and closed Alpha testing tracks. Google Play production releases remain manual. See [deployment setup and rollback](docs/deployment.md).

The workflow uses GitHub's setup/artifact actions, Gradle's setup action, `ilharp/sign-android-release`, Appleboy's SCP/SSH actions, `r0adkll/upload-google-play`, and `softprops/action-gh-release`. Action versions are pinned by commit and updated through Dependabot. The existing server uses Node 24, SQLite WAL, systemd, and Caddy. No Cloudflare, Sites, Next.js, or Vite deployment is required.

Local `npm run build` creates a credential-free web/server release in `artifacts/gaute-release/`. CI adds the signed APK and update assets. Deployment preserves live groups, server secrets, the separately curated production catalogue, and older runtime manifests.

## Research and provenance

Published prices retain their source, serving size, observation date, and qualifications. A discovered venue does not imply a verified price. See [data sources](DATA_SOURCES.md) and the city research documents in `docs/`.

```bash
npm run data:sync
npm run data:snapshot
npm run data:assemble
npm run preview
```

Research imports are separate from deploying application code. The production catalogue remains selected by `GAUTE_CATALOGUE_FILE`; application deployments do not replace it. Optional OSM research scripts require Python with `osmium` and `shapely`.

Evidence and release ledgers are retained for provenance. Identical screenshot copies use relative symlinks to a single file; enable symlink support when checking out the research archive on Windows. Historical documentation describes past releases and is not the current deployment procedure.

Cloud PostHog analytics and on-device statistics have separate opt-ins. Cloud analytics defaults off; see [analytics](docs/analytics.md). Release credentials and private keys stay outside the repository and in GitHub Actions secrets.
