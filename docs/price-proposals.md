# Price proposals

For reports that a bar is closed or that its prices no longer match, see [venue reports](venue-reports.md).

On a venue page, **Price is wrong?** is a compact text action inside the existing beer card. Where no price is listed, **Know the price?** appears inside the same card as the missing-price state. Tapping the action checks proximity and expands the proposal form inline. The contribution flow adds no separate card, confirmation step or Cancel button. No account or shared group is required. A new precise foreground GPS fix must place the user within 150 m, including the reported accuracy margin (at most 75 m). Fixes older than one minute and approximate fixes are rejected. The server checks against its own live catalogue coordinates.

A check-in permits one proposal for that venue for ten minutes. Only serving size in ml and price in the venue city's currency are required. Beer selection and conditions are optional. Choose beer opens the searchable canonical beer picker, with beers already listed at this venue first. Searches include aliases. Skip beer name leaves it unspecified. There is no custom beer-name entry. Known choices store the canonical beer ID and the name resolved by the server from its live catalogue. Conditions use fixed choices: Not specified, Regular price, Happy hour or Student price (stored as `''`, `regular`, `happy-hour` or `student`). The API rejects free-text beer names, unknown beer IDs and arbitrary conditions. An unspecified beer is stored as an empty name, without inferring a product from the current catalogue. Price is never prefilled from estimates. Repeating a successful submission with the same check-in returns the original receipt. Drafts remain in the open form after network errors, but are not saved across app restarts. A price check-in does not broadcast a group check-in.

The hosted service stores proposals in `GAUTE_DATA_DIR/price-proposals.sqlite`, alongside SQLite WAL files. The updated `gaute-backup.service` takes an online SQLite backup daily and retains 14 copies under `/var/lib/gaute/backups/price-proposals`; install the updated service unit with this release. Restore a snapshot only while the application service is stopped, removing stale WAL/SHM sidecars before restart. This uses Node's bundled SQLite and needs no additional service or dependency. GPS coordinates and accuracy are validated in memory and never inserted into the database. Check-in tokens expire after ten minutes. The next check-in request removes stored token hashes older than one hour. Tokens remain in client memory only. Intake is limited to 30 check-ins per venue per hour with a 4 KB request limit. GPS is client-reported and can be spoofed; proximity is a contribution gate, not proof of purchase. All proposals therefore require review.

## Review on the host

Use a checkout with dependencies installed and `GAUTE_DATA_DIR` pointing at the running service's persistent directory:

```sh
node --import tsx scripts/review-price-proposals.ts list
node --import tsx scripts/review-price-proposals.ts resolve <proposal-id> rejected
node --import tsx scripts/review-price-proposals.ts resolve <proposal-id> verified
```

The list returns up to 500 pending proposals, oldest first. Resolve processed entries before listing more. Review the price, actual serving, conditions and supporting evidence. After independently verifying a proposal, update the relevant city catalogue source using the normal research/publication workflow, then mark it verified. Resolving a proposal does not itself modify the catalogue. Never label a GPS-only submission as an operator menu source. Pending and resolved proposals are private to host operators; there is no public listing API. Retain proposals for catalogue review, and remove unnecessary resolved records during routine data maintenance.
