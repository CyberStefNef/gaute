# Gaute

A beer map and evening planner for Android and the web at [gaute.beer](https://gaute.beer). Explore researched venues, compare beer prices, plan a walk, and share a group evening with private ratings and offline beer counters. The interface supports English and Norwegian Bokmål; venue currencies remain NOK, SEK, or DKK.

## Development

Use Node 24 (see `.node-version`) and npm:

```bash
npm ci
npm run web
```

`npx convex dev` starts a local shared backend after selecting local development. `npm run preview` serves the web preview and local catalogue API at `http://localhost:4791`, with shared plans using Convex at `http://127.0.0.1:3210`. Preview web/catalogue files live under ignored `output/preview/`; Convex manages its own local database and files. No production deployment or signing credentials are required.

```bash
npm run lint
npm run format:check
npm run typecheck
npm run check:unused
npm test
npm run build
npm run test:integration
```

`npm run format` applies Oxfmt; `npm run lint:fix` applies Oxlint fixes. Oxlint retains the Expo environment-variable rules through the upstream Expo plugin. That plugin currently pulls ESLint in transitively; ESLint is not the lint runner. TypeScript validates imports through React Native's conditional package exports; Oxlint's namespace check is disabled only for the RN Primitives wrappers where it reports false positives.

Android and browser maps use MapLibre. Styling uses Tailwind 4 with Uniwind; native press feedback uses component state. Expo 58 supplies React 19.3 and React Native 0.88. Native modules require a development client rather than Expo Go. `npm start` starts the development client server; `npm run dev:build` builds a development client with EAS. Generated `android/` and `ios/` folders are not maintained by hand.

## Layout

- `src/app/`: Expo Router screens shared between Android and web.
- `src/components/`, `src/lib/`: UI, offline storage, localization, maps, and shared domain logic.
- `server/hosted/`: Hono on Node for the catalogue, website, Play release metadata, and signed Expo updates.
- `convex/`: shared groups, transactional mutations, live subscriptions, private ratings, routes, payments, push deliveries, and Valibot domain validation.
- `src/lib/group-client.ts`: the Convex client; `shared-queue.ts` persists optimistic offline edits and device credentials.
- `src/data/`: beer taxonomy, venue ID redirects and exchange rates; no venue/price catalogue.
- `public/`: web shell and install metadata; the hosted server renders venue pages from live data.
- `tests/`: unit tests and integration tests against the compiled server and an isolated Convex deployment.

## Deployment

Pushes to `main` validate and deploy the website/API and signed OTA updates. Google Play testing is the Android release authority. Native AAB builds require an explicit manual request and changed native inputs; unchanged or already-uploaded runtimes are not rebuilt. Standalone release APKs are neither published nor served. See [deployment setup and rollback](docs/deployment.md).

The workflow uses GitHub's setup/artifact actions, Gradle's setup action, `ilharp/sign-android-release`, Appleboy's SCP/SSH actions, and `r0adkll/upload-google-play`. Action versions are pinned by commit and updated through Dependabot. The existing server uses Node 24, systemd, Caddy, and a version-pinned self-hosted Convex container.

Local `npm run build` creates a credential-free web/server release in `artifacts/gaute-release/`. CI includes signed update assets; reviewed native changes use a separately requested Play AAB release. Convex deploys through its official CLI before application activation. Deployment preserves group data, server secrets, the separately curated production catalogue, and the current supported OTA runtime.

## Catalogue maintenance

Published prices retain their source, serving size, observation date, and qualifications. A discovered venue does not imply a verified price. See [data sources](DATA_SOURCES.md) for provenance rules and catalogue maintenance.

```bash
npm run data:assemble
npm run preview
```

Real venue/price data lives on the server. Repository writers use their existing GitHub login and the [contributor workflow](docs/venue-contributions.md) to publish validated changes without SSH or maintainer approval. `npm run data:assemble` generates only fabricated local data under ignored `output/synthetic-catalogue.json`; it is never included in production builds.

`GAUTE_CATALOGUE_FILE=/absolute/path/catalogue.json npm run server` starts the Node API with an explicitly supplied persistent catalogue. Catalogue publication is separate from application deployment: the production catalogue remains selected by `GAUTE_CATALOGUE_FILE` and is preserved by application deployments.

Cloud PostHog analytics and on-device statistics have separate opt-ins. Cloud analytics defaults off; see [analytics](docs/analytics.md). Release credentials and private keys stay outside the repository and in GitHub Actions secrets.
