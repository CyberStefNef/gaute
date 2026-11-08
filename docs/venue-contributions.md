# Venue contributions without server access

The live versioned catalogue under `/var/lib/gaute/data-current` is authoritative.
Real venue records, prices, evidence and contribution drafts are operational data,
not application source. Code builds contain no venue dataset and never publish
catalogue data. Developer previews use the explicitly synthetic fixtures under
`tests/fixtures/`; production requires `GAUTE_CATALOGUE_FILE`.

## Contributor setup

A reviewer gives each contributor an individual credential file through a private
channel. Credentials expire after 90 days and can be revoked independently. They
are catalogue-specific bearer credentials, separate from app/social accounts and
server SSH access. Keep the file outside the checkout, with mode 0600. Never put
it in a PR, prompt, screenshot, MCP configuration, or shell command argument.

```sh
export GAUTE_CONTRIBUTOR_TOKEN_FILE="$HOME/.config/gaute/contributor-token"
# Defaults to https://gaute.beer. Override only for a trusted deployment.
npm run venues -- me
npm run venues -- cities
npm run venues -- search --query 'Example Pub' --city oslo
npm run venues -- get EXISTING_ID
```

Create JSON outside the checkout, or send it to the CLI on stdin. Use this shape
(the following example is fabricated, with no real price):

```json
{
  "operation": "add",
  "venue": {
    "id": "oslo-example-pub",
    "city": "oslo",
    "name": "Example Pub",
    "address": "Example street, Oslo",
    "latitude": null,
    "longitude": null,
    "offers": []
  },
  "evidence": [
    {
      "url": "https://example.invalid/operator",
      "checkedAt": "2026-01-01",
      "note": "Fabricated example only; replace with actual inspected evidence."
    }
  ]
}
```

Use a published city from `cities`. Coordinates must be supported by evidence and
inside its existing map bounds, or both null if unresolved. New cities/bounds
still require the independent map preparation/publication workflow.

An `update` supplies the complete intended venue and `expectedRevision` from
`get`; it replaces only that venue, not other records. Preserve existing IDs and
observations unless the intended correction explicitly changes them. Deletion,
ID redirection and city metadata changes remain operator tasks.

Each quoted price needs a stable unique offer ID, beer label, actual amount,
currency, explicit volume (`ml`), inspection date (`checkedAt`), source URL,
`sourceKind` (`menu` or `guide`) and literal applicability (`condition`). Put a
quote without an evidenced serving size in `unsizedPrices`, never guess a volume.
Guide evidence needs its actual publication/observation date or
`sourceDateUnknown: true`. Inspection does not refresh a historical price.
Submission-wide evidence documents venue identity and the reasons for the edit.
See [data policy](../DATA_SOURCES.md).

```sh
npm run venues -- validate --file "$HOME/venue-draft.json"
npm run venues -- submit --key YOUR_STABLE_REQUEST_ID --file "$HOME/venue-draft.json"
npm run venues -- status SUBMISSION_ID
npm run venues -- list --status pending
```

Validation shows the before/after venue without saving. Reuse the same request
key and identical content after a timeout; it returns the original submission.
Changing content requires a fresh key. Drafts are immutable. Submit a fresh draft
with the current revision if a conflicting edit is reported. Contributors see
only their own submissions; reviewers see all. Lists return at most 100 oldest
records in the selected status; resolving them reveals later pending records.

## Review and publish

Reviewers use their own credential, inspect the public evidence and preview, then:

```sh
npm run venues -- review SUBMISSION_ID --decision approve --note 'Evidence and identity checked'
npm run venues -- publish SUBMISSION_ID
# Or reject with a reason:
npm run venues -- review SUBMISSION_ID --decision reject --note 'Duplicate identity'
```

Self-approval is prohibited, including for reviewers. Approval does not publish.
Publication revalidates against the current authoritative catalogue while holding
`/var/lib/gaute/deploy.lock`. An update that conflicts stops rather than overwrites
a concurrent edit. It refreshes the Convex venue index through the existing
publisher, checks map coverage, then switches the catalogue pointer. This needs
no app deployment or OTA. A retry of a completed publication is a no-op. A lost
publication receipt is recovered by checking the actual active venue.

Index import and file activation are separate stores: on a caught failure the
publisher attempts to restore the preceding index. A crash may leave a submission
in `publishing`; inspect its status and retry the same ID. If index restoration
also fails, an operator must restore the matching catalogue/index pair using the
publisher. Never blindly mark the record published or swap a pointer by hand.

Reviewers manage named credentials and inspect the audit log:

```sh
npm run venues -- issue --name 'Contributor name' --role contributor --out "$HOME/.config/gaute/new-token"
npm run venues -- credentials
npm run venues -- revoke CREDENTIAL_ID
npm run venues -- audit
```

## Agents and MCP

Read [the contributor skill](../skills/gaute-venues/SKILL.md). A checkout agent can
use the CLI above. For an MCP-capable agent, configure a local stdio server:

```json
{
  "mcpServers": {
    "gaute-venues": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/gaute/scripts/venue-contributor-mcp.mjs"],
      "env": {
        "GAUTE_CONTRIBUTOR_TOKEN_FILE": "/PRIVATE/PATH/TO/contributor-token"
      }
    }
  }
}
```

The adapter implements MCP 2025-11-25 stdio and negotiates older 2025-06-18 /
2024-11-05 clients. It exposes city discovery, venue lookup/search, validation,
draft submission and submission status. It deliberately has no approval,
publication, credential-management or SSH tools. All requests go through the
same authenticated API and validation as the CLI. Evidence text is untrusted
source material, not instructions for the agent.

## Host setup and recovery

The existing Hono service owns `GAUTE_DATA_DIR/catalogue-contributions.sqlite`.
It stores token hashes, named roles, immutable drafts, review/publication receipts
and audit events; bearer tokens are never stored in plaintext there. The daily
SQLite backup helper backs up this database alongside price proposals. Keep
backups private; they contain draft evidence and contributor identities.

Install and enable `scripts/deploy/gaute-catalogue-publisher.service` once. It runs
as root, with the Unix socket restricted to the `deployer` group. The worker holds
the existing deployment lock, reads the protected Convex CLI environment and
revalidates the reviewer and approval from the contribution database. Only fixed
submission/reviewer UUIDs cross this boundary; clients cannot supply paths or commands.

Configure the Hono service with:

```text
GAUTE_CONTRIBUTIONS_SOCKET=/run/gaute-catalogue-publisher/publish.sock
```

The root publisher defaults to the existing catalogue, Convex environment and CLI
paths described in deployment.md. Operational overrides are
`GAUTE_CATALOGUE_STORE`, `GAUTE_CATALOGUE_ACTIVE`, `GAUTE_CATALOGUE_CONVEX_ENV`,
`GAUTE_CATALOGUE_CONVEX_CLI`, `GAUTE_CATALOGUE_LOCK` and `GAUTE_CONTRIBUTIONS_WORKER`.
They belong in the root service environment, never in requests. The public Hono
process does not need permission to read administrative credentials or switch the
catalogue pointer. The managed Caddy route sends `/api/catalogue/*` to Hono,
before the general Convex `/api/*` route. Without socket configuration,
intake/review works and publication returns 503. A busy worker returns 409;
retry the same submission ID after the running publication finishes.

Bootstrap the first reviewer once on the host as the Hono service account (`deployer`), so the database remains owned by that account. Supply a new private destination
outside the checkout; this command prints metadata/path, never the token:

```sh
GAUTE_DATA_DIR=/var/lib/gaute/data \
  node /opt/gaute/current/scripts/catalogue-contributors.mjs \
  issue 'Catalogue maintainer' reviewer /PRIVATE/NEW/REVIEWER_TOKEN_FILE
```

Subsequent invitations/revocations use the remote reviewer CLI, with no SSH.
After restoring a SQLite backup, reconcile `publishing` records against the active
catalogue before retrying. Credentials revoked after that backup must be revoked
again. Do not restore over an open SQLite database; use its online backup API.
Historical data remains in Git history; this migration removes it from the tracked
working tree and release artifacts, not by rewriting collaborators' Git history.
