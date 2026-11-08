# Catalogue evidence policy

Real venue and price records live in the versioned server catalogue. Drafts,
review evidence and contributor identities live in the protected contribution
store. No real catalogue, price snapshot or submission belongs in this repository.
The repository contains code, schemas, beer taxonomy and fabricated test data.
Historical catalogue files remain in Git history; do not rewrite shared history
as part of routine data maintenance.

## Discovery and venue identity

Operator sites, public licensing inventories, tourism directories and
OpenStreetMap can support discovery. A licence or directory entry does not prove
current public access, operation, beer availability or a price. Reconcile address,
branch, aliases and source-supported coordinates. Do not pin unresolved venues at
a city centre. Preserve distinct operators and premises; old prices do not transfer
to a successor business. Private contacts and permit-holder billing details must
not become catalogue fields. Preserve OpenStreetMap/other source attribution.

## Price evidence

Keep the actual amount, currency, explicit serving quantity, original beer label,
conditions, public source URL and inspection date. Operator menus, ordering pages,
PDFs and menu photographs can establish prices when venue identity and serving
are clear. Inspect images/scans visually; extracted text can mix table columns.

Guides remain guides. Preserve actual publication/observation dates. An inspection
date does not verify a historical price today. Use `sourceDateUnknown` for undated
observations and retain their qualifications. Do not invent effective dates,
serving volumes, estimated prices or sources. A venue without a known price is
valid; quotes without an evidenced quantity belong in `unsizedPrices`.

Preserve weekday/time windows, student/membership restrictions, admission, meal
bundles, takeaway, seasonal and event limitations. Unresolved applicability must
remain explicit and excluded from ordinary comparisons. Separate distinct offers
with stable IDs. Canonical beer identity does not establish price evidence.

## Publication

Use the [contributor API, CLI or MCP workflow](docs/venue-contributions.md).
GitHub repository writers publish validated changes directly, without a maintainer
approval step. Contributors must inspect the evidence before submitting.
Publication merges with the latest live catalogue,
checks revision conflicts, and retains immutable versions for recovery. New cities
or expanded bounds require downloadable map coverage before activation. Preserve
supported currencies and the complete current city registry.
