# Venue reports

On a venue page, **Something wrong here?** opens one dialog for correcting a
venue from the spot. It offers two choices:

- **The bar is closed**, described here.
- **A price is wrong** (**Add the price** when none is listed), which continues
  to the [price proposal](price-proposals.md) step in the same dialog.

Neither changes the catalogue. A closed report queues the venue for an operator,
and three of them warn other people; a price proposal goes to operator review.

## Who can report a bar closed

- Anyone using Gaute, including guest accounts. No sign-in step is required.
  Guest accounts are free to create, so one determined person with a spoofed
  location could fake the three reports a warning needs. The warning only says
  "may be closed", and the catalogue changes only after an operator review.
- At the bar: a fresh (under one minute), precise (75 m or better, not
  approximate) foreground position within 150 m of the catalogue coordinates,
  including the accuracy margin. This is the shared `checkNearVenue` rule used by
  price proposals. GPS is client-reported and can be spoofed, so this is a gate,
  not proof. The position is checked in memory and never stored.
- One current report per person and bar; reporting again refreshes it,
  and Undo removes it. At most 20 reports per person per day.
- Venues need coordinates in the Convex venue index. They arrive with the next
  catalogue activation (`convex import --replace` of the index). Until then the
  `summary` query returns `canReport: false` and the dialog leaves out **The bar is
  closed**, so nobody is asked for a location that the server cannot check. The
  price choice still works, because price proposals check the hosted catalogue.
  Warnings need reports, so none appear before then either.

## What people see

When **3 different people** report a bar closed within **14 days** (and since
its last review), the venue page shows a warning: "This bar may be closed.
Several people reported it closed in the last two weeks. Check before you go."

The page never shows who reported or how many. The `summary` query reads at
most three reports and returns only the warning, whether the viewer's own report
is current and whether the venue can be reported yet. The catalogue's own
`availability` remains the authority, and the map does not change.

## Review

Run against the production deployment with the admin key:

```sh
npx convex run venueReports:pending
npx convex run venueReports:resolve '{"venueId":"<id>","outcome":"confirmed"}'
npx convex run venueReports:resolve '{"venueId":"<id>","outcome":"still-right"}'
```

`pending` lists every bar with a current report, most reporters first (at most
200), with the number of reporters, whether the venue page warns yet (`warning`)
and the first and last report time. A single report is worth a check while Gaute
has few people; the warning on the venue page still needs three. It reads the
oldest 2,000 reports in the window. `resolve` returns `resolved: false` with a reason for an ID that is
neither in the venue index nor reported, so a typo cannot record an empty review. Check the bar
independently. After confirming, update the catalogue through the normal
[venue contribution workflow](venue-contributions.md), for example
`availability.status`, then resolve. Resolving does not change the
catalogue by itself. Reports from before a resolution no longer count.

## Retention and privacy

Reports are deleted after 14 days and resolutions after 90 days by the
`social:expire` job. Reports are part of account deletion, are dropped for the
merged account in an identity merge, and appear in the personal data export as
venue and time. Both tables are part of the encrypted administrative restore
checkpoint (`securityTables` in `convex/privacySecurity.ts`). No position,
accuracy or device detail is stored with a report.
