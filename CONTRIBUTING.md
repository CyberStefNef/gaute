# Contributing

Use the Node version in `.node-version`, run `npm ci`, then `npm run preview` for an isolated local app. See [README](README.md) for the architecture and [AGENTS.md](AGENTS.md) for Expo API and native-generation requirements.

Before opening a pull request:

```bash
npm run format
npm run lint
npm run typecheck
npm test
npm run build
npm run test:integration
```

Keep non-route code outside `src/app/`. Preserve platform-specific `.web.tsx` implementations, source provenance, and applied SQL migrations. Do not include local databases, generated native projects, credentials, private keys, or build outputs.

Pull requests run validation and a credential-free web/server build. Merging to `main` deploys production, including a signed APK and an update for the current native runtime. Change `runtimeVersion` in `app.config.ts` whenever native compatibility changes. Google Play releases remain an explicit maintainer task.
