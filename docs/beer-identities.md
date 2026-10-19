# Canonical beer identities

The catalogue SQLite database has `beer_types(id, canonical_name)` and
`beer_aliases(alias_key, menu_name, beer_type_id)`. `offers.beer_type_id` links a
price observation to its beer. `offers.beer` keeps the original menu wording.
These tables live in the catalogue database, separate from the hosted group SQLite
database.

API catalogues include `beerTypes` and `beerTypeId` on identified offers. The
public `beer` label is canonical; `menuBeer` retains original wording when it
differs. Prices, serving sizes, conditions, source URLs and dates are retained.
The app also normalizes older downloaded/offline catalogues.

`src/data/beer-aliases.json` contains reviewed canonical names and spellings.
Case, accents, punctuation and serving annotations can match automatically.
Lite, Dark, alcohol-free, IPA and other product distinctions are retained.
Unidentified taps and generic styles are not assigned to a named beer.
Unreviewed named beers receive deterministic IDs; unknown misspellings are not
fuzzily assigned to another product.

Add confirmed spelling variants to the canonical entry's `aliases`, then run:

```sh
npm run data:beers
```

This backs up both existing SQLite files under ignored `output/`, applies the
additive migration, links old offers, registers beer names from all city seeds,
checks integrity and original observations, and regenerates the API JSON.
It preserves each database's own venue/offer records; the runtime database must
not replace the larger research snapshot. Re-running it is safe.

New menu imports register identities in the same transaction as their offers.
The map/list beer filter uses canonical IDs and chooses the cheapest eligible
price for that beer. The selector shows each beer once, counts distinct venues,
and searches canonical names plus aliases. Any beer clears the selection.
