# Venue reports

On a venue page, **Something wrong here?** lets a signed-in person who is at the
bar report **The bar is closed** or **Prices don't match**. Reports never change
the catalogue. They warn other people and queue the venue for an operator, the
same rule as [price proposals](price-proposals.md).

## Who can report

- A Gaute account linked to a sign-in provider. Guest accounts are refused,
  because they are free to create and would allow repeat votes.
- At the bar: a fresh (under one minute), precise (75 m or better, not
  approximate) foreground position within 150 m of the catalogue coordinates,
  including the accuracy margin. This is the shared `checkNearVenue` rule used by
  price proposals. GPS is client-reported and can be spoofed, so this is a gate,
  not proof. The position is checked in memory and never stored.
- One current report per person, bar and kind; reporting again refreshes it,
  and Undo removes it. At most 20 reports per person per day.
- Venues need coordinates in the Convex venue index. They arrive with the next
  catalogue activation; until then such venues refuse reports.

## What people see

When **3 different people** report the same kind within **14 days** (and since
the last review of that kind), the venue page shows:

- "Several people report this bar may be closed. Check before you go."
- "Several people report prices here may have changed."

The page never shows who reported or how many. The catalogue's own
`availability` remains the authority, and the map does not change.

## Review

Run against the production deployment with the admin key:

```sh
npx convex run venueReports:pending
npx convex run venueReports:resolve '{"venueId":"<id>","kind":"closed","outcome":"confirmed"}'
npx convex run venueReports:resolve '{"venueId":"<id>","kind":"prices","outcome":"still-right"}'
```

`pending` lists venues over the threshold, oldest first (at most 200), with the
kind, number of reporters and first and last report time. Check the bar
independently. After confirming, update the catalogue through the normal
[venue contribution workflow](venue-contributions.md), for example
`availability.status` or the offers, then resolve. Resolving does not change the
catalogue by itself. Reports from before a resolution no longer count.

## Retention and privacy

Reports are deleted after 14 days and resolutions after 90 days by the
`social:expire` job. Reports are part of account deletion, are dropped for the
merged account in an identity merge, and appear in the personal data export as
venue, kind and time.
