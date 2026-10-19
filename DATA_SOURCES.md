# Catalogue sources and verification

The catalogue combines reviewed city data from [Oslo](src/data/oslo.json), [Gothenburg](src/data/gothenburg.json), and [Copenhagen](src/data/copenhagen.json). Source observations describe the evidence available when reviewed; they do not guarantee that a venue is still operating or that its prices and opening hours are unchanged. Production catalogue publication is separate from application deployment.

## Prices and beer identities

Keep the original menu wording, source URL, actual price, currency, serving quantity, conditions, and observation date. Operator menus, ordering pages, public beer lists, image menus, and PDFs can support a price when the venue identity and serving are clear. Visually review image menus and scanned PDFs because text extraction can lose quantities and table columns.

Dated guide reports remain `sourceKind: guide`, with their actual publication or visit date. Do not relabel them as operator-confirmed observations or substitute a visit date for an unknown publication date. Imported observations without independent confirmation remain qualified as imported; do not invent a source or refresh their verification date.

Unknown-volume servings, meal bundles, takeaway prices, predecessor-operator prices, and insufficiently specified reports are excluded from ordinary beer comparisons. Student, membership, seasonal, admission, and timed offers retain their literal restrictions. A normalized 500 ml comparison is not evidence that the venue sells a 500 ml serving.

Compare only eligible observations in the same currency: `price per 500 ml = actual price × 500 / actual ml`. NOK, SEK, and DKK remain separate. Keep bottle, can, and draught formats distinct. Canonical beer names and reviewed spellings are maintained through [beer identities](docs/beer-identities.md); the original menu label remains available.

## Venues, locations, and opening times

Municipal alcohol registers, tourism directories, operator sites, and OpenStreetMap support discovery. A licence or directory entry alone does not establish public access, current operation, beer availability, or a verified price. Account for source overlap rather than adding source-row counts as distinct venues.

Reconcile the venue's identity and address before importing facts. Use source-supported coordinates and distinguish premises/address points from surveyed entrances. Leave unresolved coordinates absent instead of assigning a city-centre pin. Retired or replaced operators do not transfer prices to a new business.

Opening schedules retain their source, review date, partial information, seasonal qualifications, overnight closing, and known conflicts. Licence service-hour limits, kitchen hours, and reservation availability are not ordinary bar opening hours. Raw permit-holder, invoice, and private contact fields do not belong in application data.

OpenStreetMap discovery carries the source attribution and licence in the discovery files. Preserve attribution and applicable source licences when changing or redistributing the data. Evidence images and source-audit ledgers under `evidence/` support reviewed observations; their source terms are separate from the application code licence.

## Maintenance

```bash
npm run data:sync
npm run data:snapshot
npm run data:assemble
npm run preview
```

The research service and imports use a separate local catalogue database. `data:sync` refreshes supported menu sources, `data:snapshot` checks database integrity and writes a snapshot, and `data:assemble` generates the canonical catalogue from reviewed city seeds. The isolated preview uses `output/preview/`. These commands do not publish production data.

Reusable research tools include:

- `scripts/import-evidence.ts`: imports reviewed visual menu observations.
- `scripts/import-verification.ts`: imports reviewed verification JSON files supplied as arguments.
- `scripts/import-osm.ts`: imports reviewed OSM discovery candidates.
- `scripts/discover-osm.py`, `scripts/discover-cities.py`: extract venue candidates from downloaded OSM PBF files.
- `scripts/resolve-city-locations.py`: produces location candidates for human review.

The optional Python tools use `osmium` and, where required, `shapely`; downloaded extracts and municipal boundaries stay under ignored `output/`. Discovery candidates never establish prices automatically.

Production selects its curated catalogue through `GAUTE_CATALOGUE_FILE`. Application deployments preserve that selection and the separate live group database. Before publishing catalogue changes, validate the generated data and inspect an isolated preview; preserve source dates, qualifications, identities, and unaffected city records.
