# Canonical beer identities

`src/data/beer-aliases.json` contains reviewed canonical names and spellings. `src/lib/beers.ts` normalizes offers for the bundled app and generated API catalogue. Identified offers use `beerTypeId`; `beerTypes` lists canonical names and aliases. The public `beer` label is canonical, while `menuBeer` retains the original menu wording when it differs. Prices, quantities, conditions, source URLs, and dates are preserved.

Case, accents, punctuation, and serving annotations can match automatically. Lite, Dark, alcohol-free, IPA, and other product distinctions remain separate. Unidentified taps and generic styles are not assigned to a named beer. Unreviewed named beers receive deterministic IDs; unknown misspellings are not fuzzily assigned to another product.

Add confirmed spelling variants to the canonical entry's `aliases`, then run:

```bash
npm run data:assemble
npm test
```

The app also normalizes downloaded and offline catalogues. The map/list filter uses canonical IDs and chooses the cheapest eligible price for the selected beer. The selector lists each beer once, counts distinct venues, and searches canonical names and aliases.
