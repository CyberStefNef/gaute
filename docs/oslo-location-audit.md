# Oslo location and Google Maps audit — 17 October 2026

Reviewed all **728 published Oslo records**. The [portable ledger](../evidence/oslo-location-audit.json) preserves every record’s disposition, original point, source URLs, precision, qualifications and accepted Google business identity. This is a location audit, not a census of currently open bars or a survey of every entrance.

## Location results

- **654 independently supported locations:** 645 retained points and 9 corrections. Sources include current named OSM objects, exact Kartverket addresses, municipal premises records and operator business points.
- **70 source-record refreshes still need independent consumer-identity confirmation.** These receive no fresh verification stamp in the app data.
- **4 locations remain independently unconfirmed:** Bar Voyage (1214), Café Stensparken (1387), Norway Yacht Charter (700), and To-To (852). Their existing points remain qualified; a boat company’s business listing does not establish the current position of a vessel.

Fresh source reads included 1,904 food/drink OSM objects, two targeted parent-building lookups and 600 government address queries yielding 623 reconciled venue address matches. The operator sweep read 914 URLs; a reachable website alone does not establish current operation.

| Venue                                  | Pin moved | Replacement precision |
| -------------------------------------- | --------: | --------------------- |
| The Pub Majorstuen                     |     197 m | venue                 |
| Dumpling AS                            |     188 m | venue                 |
| Svovelstikka Oslo                      |     113 m | venue                 |
| Jorda rundt kafé                       |     389 m | building              |
| Vega Snackbar                          |     106 m | entrance              |
| SALT - Art & Music                     |     122 m | premises              |
| Sentralpuben                           |     120 m | premises              |
| 26 North Restaurant & Social Club Oslo |      90 m | premises              |
| Buen Bar                               |     116 m | venue                 |

The Pub had shared Highbury’s point despite different addresses. Jorda rundt uses the circular Rondellen café building rather than the hospital’s broad address representation. Vega uses the mapped main entrance to its shared building. SALT, Sentralpuben and 26 North use qualified premises points; station floor, hotel restaurant door and waterfront access details are not represented as surveyed entrances.

## Google business links

**45 venues now have observed links to specific Google business listings:** 22 operator-published named links with exact street matches and 28 independently opened business listings, with five consistent overlaps. Two actual Place IDs were literally observed; no Place IDs were fabricated from CIDs. Remaining venues use their name, full address, city and country in Google’s search URL.

The venue page has a Google Maps action. Walking directions use the business identity and a destination Place ID when available. Listing URLs are checked for HTTPS, a supported Google host and listing form. Coordinate-only, embedded, private, keyed and misleading branch links are rejected. Google viewport coordinates are never used to change the application’s map geometry.

The approach follows [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), which require no API key. No paid Places integration, account provisioning or tile-provider change was needed.

## Identity and operation corrections

- No Stress Torggata retains its supported point. Its discovery association now references the matching OSM object instead of the separate Strøget branch. Rampen Mathallen is also kept separate from the Schweigaards gate record.
- Digg Majorstuen’s operator header pointed to Storo; the verified Majorstuen business link is used instead. Ingensteds and Bortenfor remain separate businesses. Operator schema conflicts at Castello, Girotondo and Svovelstikka do not override corroborated locations.
- SALT’s current [operator homepage](https://www.salted.no/) says it is opening soon and links a [closure Q&A](https://www.salted.no/s/QA1.pdf). Reopening remains unconfirmed. Its historical prices remain in the source data, while current comparison/route eligibility is withheld and old standard hours are hidden.
- The claim that Hos Victoria was replaced by Rolis is withdrawn: sharing a street number does not establish replacement. Its operator business point corroborates the saved pin. Current operation and ordinary hours are not inferred; old closure wording is removed and the hours record explicitly withdrawn. No prices were transferred.
- No Name’s two legacy IDs, Bar Voyage/Guilty Pleasure identity changes, Bobler’s address discrepancy and the yacht departure berth remain explicit research qualifications. Existing saved-plan IDs are retained.

## Refresh behavior and validation

Location, Google listing, availability and opening-hours observations merge independently of menu dates. A menu-only update or older API/cache cannot restore a wrong pin, wrong branch association, superseded listing, withdrawn schedule or prices at a confirmed closed venue. A later explicit reopening observation can restore price eligibility. Historical price values, quantities, conditions and observation dates are unchanged.

The catalogue is assembled from the city seeds with `npm run data:assemble`. The application preview uses `npm run preview` and isolated data under `output/preview`; no publication or deployment is part of either command. Validation includes lint, TypeScript, the project tests, integration tests and browser checks of the mobile venue page and outbound URLs.

[Validation record](../evidence/oslo-location-validation.json): Expo lint and TypeScript passed; 182 application tests and eight hosted tests passed. The local hosted integration passed all ten scenarios against port 4791. Browser checks at 375 × 667 covered the exact listing button, a literal destination Place ID, corrected-address fallback, selected map venue, SALT status, withdrawn Hos Victoria hours and horizontal layout. These are web checks, not installed-device tests.

A later [Oslo business-link follow-up](oslo-business-links.md) expands the earlier45-link snapshot through a complete lookup and exception review of all728 Oslo records. The location corrections above remain unchanged.
