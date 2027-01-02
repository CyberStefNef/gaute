# Price proposals

On a venue page, price proposals start from **Something wrong here?**, the dialog that also reports a bar closed (see [venue reports](venue-reports.md)). Its **A price is wrong** choice, or **Add the price** where no price is listed, moves the dialog to **What does it cost?** and checks proximity straight away; Back returns to the choices. The dialog prefills the listed beer and serving and shows the listed price for reference. The price is the one large field; size is a choice of 0.33, 0.4 or 0.5 L or Other (millilitres), and **Which price is this?** optionally marks a regular, happy-hour or student price (tap again to clear). **Send for review** sends it and the dialog confirms **Sent for review**. Closing the dialog discards an unsent draft. No account or shared group is required. A new precise foreground GPS fix must place the user within 150 m, including the reported accuracy margin (at most 75 m). Fixes older than one minute and approximate fixes are rejected. The server checks against its own live catalogue coordinates.

A check-in permits one proposal for that venue for ten minutes. Only serving size in ml and price in the venue city's currency are required. Beer selection and conditions are optional. The beer row opens the searchable canonical beer picker, with beers already listed at this venue first. Searches include aliases. **Beer not specified** leaves it unspecified. There is no custom beer-name entry. Known choices store the canonical beer ID and the name resolved by the server from its live catalogue. Conditions use fixed choices: none, Regular price, Happy hour or Student price (stored as `''`, `regular`, `happy-hour` or `student`). The API rejects free-text beer names, unknown beer IDs and arbitrary conditions. An unspecified beer is stored as an empty name, without inferring a product from the current catalogue. Price is never prefilled from estimates. Repeating a successful submission with the same check-in returns the original receipt. Drafts remain in the open form after network errors, but are not saved across app restarts. A price check-in does not broadcast a group check-in.

The Worker stores proposals in its `CatalogueService` Durable Object and copies them to the private backup bucket every day; see [deployment.md](deployment.md#cloudflare-hosting). GPS coordinates and accuracy are validated in memory and never inserted into the database. Check-in tokens expire after ten minutes. The next check-in request removes stored token hashes older than one hour. Tokens remain in client memory only. Intake is limited to 30 check-ins per venue per hour with a 4 KB request limit. GPS is client-reported and can be spoofed; proximity is a contribution gate, not proof of purchase. All proposals therefore require review.

## Review

Anyone who can publish venues (see [venue-contributions.md](venue-contributions.md)) can review proposals with their GitHub login:

```sh
npm run venues -- proposals
npm run venues -- resolve-proposal <proposal-id> rejected
npm run venues -- resolve-proposal <proposal-id> verified
```

The list returns up to 500 pending proposals, oldest first. Resolve processed entries before listing more. Review the price, actual serving, conditions and supporting evidence. After independently verifying a proposal, update the relevant city catalogue source using the normal research/publication workflow, then mark it verified. Resolving a proposal does not itself modify the catalogue. Never label a GPS-only submission as an operator menu source. Proposals are private to catalogue publishers; there is no public listing API. Retain proposals for catalogue review, and remove unnecessary resolved records during routine data maintenance.
