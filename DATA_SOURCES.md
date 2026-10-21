# Catalogue sources and verification

The catalogue combines reviewed city data from [Oslo](src/data/oslo.json), [Gothenburg](src/data/gothenburg.json), [Copenhagen](src/data/copenhagen.json), and [Ålesund](src/data/alesund.json). Source observations describe the evidence available when reviewed; they do not guarantee that a venue is still operating or that its prices and opening hours are unchanged. Production catalogue publication is separate from application deployment.

## Prices and beer identities

Keep the original menu wording, source URL, actual price, currency, serving quantity, conditions, and observation date. Operator menus, ordering pages, public beer lists, image menus, and PDFs can support a price when the venue identity and serving are clear. Visually review image menus and scanned PDFs because text extraction can lose quantities and table columns.

Dated guide reports remain `sourceKind: guide`, with their actual publication or visit date. Do not relabel them as operator-confirmed observations or substitute a visit date for an unknown publication date. Imported observations without independent confirmation remain qualified as imported; do not invent a source or refresh their verification date.

Literal prices recovered from an undated guide, customer menu photograph or archived operator menu may be retained with `sourceDateUnknown: true`. Preserve the actual amount, explicit quantity where available, and public evidence link. Leave `sourcePublishedAt` and `sourceObservedAt` absent, and qualify the condition as undated or historical. If only a capture month is known, preserve it in the condition and audit without inventing a day. The retrieval time records inspection only. These observations remain excluded from current-price comparisons, including after saving or sharing a route.

Unknown-volume servings, meal bundles, takeaway prices, predecessor-operator prices, and insufficiently specified reports are excluded from ordinary beer comparisons. Student, membership, seasonal, admission, and timed offers retain their literal restrictions. A normalized 500 ml comparison is not evidence that the venue sells a 500 ml serving. When explicitly requested, a serving-volume estimate may be used if venue-specific glass photographs and a documented glass capacity or local serving context support it. Label the estimated quantity in the offer condition and record the photo, reasoning, alternatives and uncertainty in the venue review notes. Keep the actual reported price, original source and date; a glass-capacity reference does not verify the pour or refresh an older price. Comparisons based on such volumes remain estimates.

Compare only eligible observations in the same currency: `price per 500 ml = actual price × 500 / actual ml`. NOK, SEK, and DKK remain separate. Keep bottle, can, and draught formats distinct. Canonical beer names and reviewed spellings are maintained through [beer identities](docs/beer-identities.md); the original menu label remains available.

## Venues, locations, and opening times

Municipal alcohol registers, tourism directories, operator sites, and OpenStreetMap support discovery. A licence or directory entry alone does not establish public access, current operation, beer availability, or a verified price. Account for source overlap rather than adding source-row counts as distinct venues.

Reconcile the venue's identity and address before importing facts. Use source-supported coordinates and distinguish premises/address points from surveyed entrances. Leave unresolved coordinates absent instead of assigning a city-centre pin. Retired or replaced operators do not transfer prices to a new business.

Opening schedules retain their source, review date, partial information, seasonal qualifications, overnight closing, and known conflicts. Licence service-hour limits, kitchen hours, and reservation availability are not ordinary bar opening hours. Raw permit-holder, invoice, and private contact fields do not belong in application data.

Some venue discovery and opening observations originate from OpenStreetMap: © OpenStreetMap contributors, ODbL. Preserve the source attribution and applicable licences when changing or redistributing observations. Operator publications and guide reports retain their own source URLs and qualifications in the city data.

Gothenburg venue records retain actual beer amounts, literal or explicitly estimated serving quantities, source URLs, source dates and unresolved qualifications. Unsized prices remain available without a normalized comparison. Historical and undated observations, ex-VAT event tariffs, bundled drinks and prices tied to a different operator do not establish a current ordinary beer price. Related database records may describe the same physical bar; shared premises alone do not transfer a tariff between businesses.

Venue classification records the supported operating type and activities separately from public access: bars, restaurant-bars, restaurants, cafes, hotels, activity venues, private event spaces and institutions. Unknown identities or types stay explicit. A wedding offering or institutional licence does not establish public bar service; missing beer-menu entries do not establish that no beer is sold.

Serving-size inferences use `volumeEstimate` with confidence, basis, public evidence links and alternative quantities. The literal serving price stays exact; its normalized comparison carries `≈`. An inferred 500 ml serving cannot pass the verified half-litre filter. A manufacturer's package or glass specification alone does not prove what a particular venue serves. Supporting photographs, venue identity, dates, product changes and competing capacities remain part of the evidence. Unknown sizes remain visible as published amounts without a normalized price.

Venue `access` records the supported audience or entry requirement, source, review date and notes separately from price and opening hours. Missing or explicitly unknown access stays visible by default. Only confirmed student, member, customer/resident, private-booking, event-admission or non-venue restrictions are hidden, with an opt-in in account settings. The visibility preference is saved on the device; it does not establish eligibility for restricted prices. Public restaurants within institutional premises are evaluated separately: Restaurang Dickson and Restaurang Fritz have public access evidence. Restricted records stay available in the catalogue and direct details, with their qualifications, while ordinary comparisons and generated routes exclude them.

The [Ålesund coverage review](docs/alesund-coverage-2026-10-19.json) reconciles 94 national serving-register cards across Ålesund, Sula and Giske. The destination includes the urban islands, student-housing/campus area, Sula, Giske/Vigra and the road corridor through Skodje/Sjøholt. The review records replacements, private/event-only premises, mobile vessels, distant ferry-island venues and unresolved operators. Licence counts are not bar counts. Qualified discovery entries can lack a verified beer menu or current public access; these limits remain in their venue notes. Historical customer prices keep their original dates and explicitly historical conditions, and do not qualify as current ordinary prices.

The [Ålesund price follow-up](docs/alesund-prices-2026-10-19.json) records 114 additional source-backed beer servings at 12 existing venues: 72 literal quantities and 42 explicitly estimated quantities. No NOK amount was estimated in that research pass. It preserves the full source rows, actual prices, inspection times, menu-photo date uncertainty and quantity reasoning separately from the product names used for beer matching. Operator dine-in menus, a published airport table menu and previously overlooked drinks pages supplied new prices; historical photos remain qualified. That pass left recorded prices at 40 of 74 venues and no recovered beer amount at 34. Only 26 venues had an offer eligible under ordinary-price rules; the other priced venues had historical, access-restricted or unconfirmed-applicability records.

The subsequent [Ålesund estimate review](docs/alesund-estimates-2026-10-19.json) follows the user's explicit request to infer both amount and serving size. It adds 42 labelled estimates: one for each of the 34 missing venues and eight current planning alternatives alongside historical or uncertain-applicability records. All 74 venues now have an observed or estimated amount and quantity, with all 287 original observations preserved. This does not establish a verified current price, beer availability or public access at every venue.

Use generic beer descriptions unless venue-specific product evidence exists. Estimates record local comparisons in the same currency, a plausible total-serving price range, assumed ml, confidence, reasoning, serving alternatives and access qualifications. Their `sourceKind` remains `imported`; comparison/context URLs live in `priceEstimate.sources`, not the observed-price source field. Their `checkedAt` records model creation/review, not confirmation of a venue tariff. The application shows `≈` and “Estimated price”, with range, exact assumed ml, confidence and basis in details. Eligible observed prices take priority over estimates before price/product/size filtering. Event, student/member, seasonal, reservation, airside and unconfirmed-service restrictions still apply. Conditions omit “Regular” so older clients cannot silently treat models as ordinary observations after discarding the new metadata.

The [display and evidence follow-up](docs/alesund-display-followup-2026-10-19.json) identifies 32 priced venues whose access qualifications excluded their numbers from the default map and list. A contextual display price remains separate from an eligible comparison: show the actual serving amount and qualifications in cards and lists, retaining the map’s labelled per-500-ml scale, without entering it into ordinary cheapest-price rankings or routes. Explicit price and product filters retain their meaning. The follow-up also replaces Liv & Røre's inferred quantity with the current student association's published 400 ml and 600 ml Dahls draught formats; its NOK amount, range and price confidence remain estimated. A dated Alnes purchase and producer packaging support a named 330 ml bottle model, with current stock and amount still inferred. Newer Namaste beer observations corroborate service but establish no amount or quantity. No price-confidence label is upgraded merely to fill a display gap.

## Maintenance

Keep reviewed findings, source links, dates and uncertainty in the city data. Research downloads, browser captures, temporary scripts and detailed investigation reports are disposable after the useful findings are saved; do not commit them. For unresolved records, retain a short venue note describing the missing fact.

Edit the reviewed city JSON files linked above and the canonical spellings in `src/data/beer-aliases.json`, then run:

```bash
npm run data:assemble
npm test
npm run preview
```

`data:assemble` generates `src/data/catalogue.json` from the city seeds and current beer aliases without modifying the seeds. The API export is ignored generated output. Tests, the local server command, and web builds prepare it automatically. No separate research database, scraping service, or archive import is required.

Production selects its curated catalogue through `GAUTE_CATALOGUE_FILE`. Application deployments preserve that selection and the separate live group database. Before publishing catalogue changes, validate the generated data and inspect an isolated preview; preserve source dates, qualifications, identities, and unaffected city records.
