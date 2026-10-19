# Contributing

Use the Node version in `.node-version`, run `npm ci`, then `npm run preview` for an isolated local app. See [README](README.md) for the architecture and [AGENTS.md](AGENTS.md) for Expo API and native-generation requirements.

Before opening a pull request:

```bash
npm run format
npm run lint
npm run typecheck
npm run check:unused
npm test
npm run build
npm run test:integration
```

Keep non-route code outside `src/app/`. Preserve platform-specific `.web.tsx` implementations, source provenance, and applied SQL migrations. Do not include local databases, generated native projects, credentials, private keys, or build outputs.

Pull requests run validation and a credential-free web/server build. Merging to `main` deploys web/API and a signed OTA update. Expo fingerprints detect native compatibility changes and trigger a signed APK plus Google Play internal/Alpha testing release; manual workflow releases can also force a binary. Keep the fingerprint runtime policy in `app.config.ts`. Google Play production releases remain an explicit maintainer task.

`check:unused` uses Knip with Expo Router and both platform implementations. Keep its runtime entry points accurate; remove unused code instead of adding broad ignores. Catalogue requests use TanStack Query, browser catalogue storage uses `idb-keyval`, and the server uses Expo’s SDK for push tickets and receipts. Group edits still use the durable outbox.

The hosted API uses Hono and its Node adapter for routing, CORS, upload limits, and streaming. Define request schemas in `server/queue/schemas.ts`; validate at queue-service boundaries so direct calls receive the same checks. Membership, permission, idempotency, and transaction rules stay in the domain service.
