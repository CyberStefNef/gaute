# Shared queues hosting

Public site: https://gautesbeercorner.stef-mue02.chatgpt.site

This folder contains the Vinext/Cloudflare Worker browser page and REST API. Durable queues, group memberships, private rating rounds and saved routes use the Sites-provided D1 binding `DB`. Sharing works while the owner's laptop is offline. The Android app remains in the repository root.

The canonical site identity is root `.openai/hosting.json`; preserve project `appgprj_6ad25a6af28c8191965c21a865ce3fd2`. Canonical migrations live in root `drizzle/`, generated from `hosting/db/schema.ts`. Never rewrite applied migrations. No credentials belong in source.

From the repository root:

```bash
npm ci
npm --prefix hosting ci
npm --prefix hosting run typecheck
npm --prefix hosting test
npm run build
```

`npm run build` builds this folder then stages its complete deployment into root `dist/`, including `.openai/hosting.json` and `.openai/drizzle/`. Publish from the root through Sites; a native APK build uses `npm run build:apk` separately. Root TypeScript, ESLint and Metro exclude this folder.

For local development use `npm --prefix hosting run dev -- --port 5274`. On a fresh checkout, apply root migrations to the local `DB` binding using Wrangler before exercising the API. The local `.wrangler/` database is disposable and separate from hosted D1. Runtime state, dependencies and test credentials are ignored.

With an initialized local server, run `npm run hosting:test:integration`. To test deployment:

```bash
QUEUE_TEST_BASE=https://gautesbeercorner.stef-mue02.chatgpt.site npm run hosting:test:integration
```

This creates an isolated test group and verifies ten API scenarios, including an exact SHA-256 match of the complete public catalogue to the source seed, plus score privacy, authorization, concurrent edits and routes. It writes credentials only to ignored `hosting/work/test-group.json`; do not publish or share that file. The test group remains in D1 for manual QA.

See [sharing details](../docs/sharing.md) for security and client behavior.
