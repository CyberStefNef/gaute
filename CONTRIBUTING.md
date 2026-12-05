# Contributing

Use the Node version in `.node-version`, run `npm ci --prefer-offline --no-audit --no-fund`, then `npm run preview` for an isolated local app. See [local development](docs/development.md) for isolated backend setup, [README](README.md) for the architecture and [AGENTS.md](AGENTS.md) for Expo API and native-generation requirements.

Before changing application code, read the [implementation conventions](docs/implementation-conventions.md).
If your coding agent does not load `AGENTS.md` automatically, give it that file;
it holds the dependency and stack-change approval rules.

Before opening a pull request:

```bash
npm run check
npm run test:integration
```

Push application changes to a feature branch and open a pull request into `main`.
The protected branch requires approval from `@CyberStefNef`, passing GitHub Actions
checks, an up-to-date branch and resolved review conversations. New commits dismiss
previous approvals. Direct pushes, force pushes and deleting `main` are blocked
for collaborators. The repository owner retains administrator access.
This code review requirement is separate from automatic venue-data publication.

Keep non-route code outside `src/app/`. Preserve platform-specific `.web.tsx` implementations, source provenance, and applied SQL migrations. Do not include local databases, generated native projects, credentials, private keys, or build outputs.

Pull requests run validation and a credential-free web/server build. Merging to `main` deploys web/API and a signed OTA update only. Expo fingerprint changes are reported for review. Publishing a Google Play AAB testing release requires an explicit manual workflow request with `build_native=true` and a changed native runtime; the option defaults off and cannot force an unchanged-runtime binary. Review the differences for actual Android native changes before requesting a release. The current Play tester programme is the Android release authority; do not distribute standalone release APKs or restore legacy compatibility routes. Keep the fingerprint runtime policy in `app.config.ts`. Google Play production releases remain an explicit maintainer task.

`check:unused` uses Knip with Expo Router and both platform implementations. Keep its runtime entry points accurate; remove unused code instead of adding broad ignores.

The hosted Hono service serves the catalogue and releases. Shared group functions live in `convex/`, with Valibot domain validation and Convex argument envelopes. Keep membership, private rating projections, operation deduplication and round-payment versions enforced on the server. Convex owns transactions and subscriptions; device storage owns durable offline operations.

Follow [local development](docs/development.md) for social/backend previews.
The browsing/UI preview works without a backend account. Unit tests use
`convex-test`; `npm run test:integration` builds and provisions its own disposable
Docker backend. CI can supply its already-provisioned loopback backend. Never
point integration tests at production.

## Venue and price contributions

Real catalogue data is maintained on the server, not in Git. Use the authenticated
[contributor workflow](docs/venue-contributions.md) and
[agent skill](skills/gaute-venues/SKILL.md). Current repository writers use their existing GitHub CLI login; valid submissions
publish automatically without maintainer approval or SSH credentials.
Local previews and integration tests use fabricated records. Production builds
contain no catalogue seed; set `GAUTE_CATALOGUE_FILE` to persistent server data.
