# Data sources and evidence

The catalogue combines a guide baseline, independent reviews of venues’ own menus and a separate discovery layer. A venue appearing in the database does not mean its price or menu has been confirmed independently.

## Provenance

| Layer | Source | What it supports |
| --- | --- | --- |
| Guide baseline | [Pilsguiden Oslo](https://www.pilsguiden.no/liste/oslo) and individual venue pages | Reported beer name, actual serving size, price, conditions, source check date, address and coordinates. Stored as `source_kind='guide'`. |
| First-party menus | Venue websites, linked official menu PDFs and venue-linked ordering pages | Individually observed named beers, prices, serving sizes and conditions. Stored as `source_kind='menu'` when the evidence supports a complete offer. |
| Visual audit trail | `evidence/*-audit.json` and their screenshots | Review outcomes, notes, observation dates and unresolved omissions, including unsuccessful checks. |
| Independent discovery | [OpenStreetMap](https://www.openstreetmap.org/copyright), via the [Geofabrik Østlandet extract](https://download.geofabrik.de/europe/norway/ostlandet.html) | Candidate bars, pubs and nightclubs, their coordinates and tagged website/menu links. No beer prices are inferred. ODbL; © OpenStreetMap contributors. |
| Address matching | [Geonorge address search](https://ws.geonorge.no/adresser/v1/) | Coordinates for newly reviewed venues when a matching Oslo address is returned. |
| Map display | OpenStreetMap standard raster tiles; native MapLibre / web Leaflet | Map imagery, separate from beer-price evidence. |

The initial 16 October 2026 import had 589 guide venues: approximately 590 baseline records, not 590 independently confirmed menus. A contemporaneous independent pass contained 28 menu reviews, with usable first-party prices at 12 venues, and an OSM extraction produced 307 discovery candidates. These are dated audit-stage figures, not promises about the current catalogue. Imports and further reviews can change them; query the files and database below for current totals.

The 16 October delivery pass expanded this to **695 app venues, 673 price records, 50 recorded menu reviews and 18 venues with usable first-party prices**. The raw SQLite snapshot retains one clearly out-of-area Kristiansand entry for audit (696 raw venues); the Oslo API and bundled catalogue exclude it. Most venues still need a menu review. These counts are a dated snapshot.

## Inspect the current scope

Run from the repository root; these reads do not fetch or alter sources:

```bash
node --input-type=module - <<'JS'
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
const db = new DatabaseSync('data/pils.sqlite', { readOnly: true });
const count = sql => db.prepare(sql).get().n;
console.log({
  venues: count('SELECT COUNT(*) AS n FROM venues'),
  guideVenues: count("SELECT COUNT(DISTINCT venue_id) AS n FROM offers WHERE source_kind='guide'"),
  menuPriceVenues: count("SELECT COUNT(DISTINCT venue_id) AS n FROM offers WHERE source_kind='menu'"),
  priceRecords: count('SELECT COUNT(*) AS n FROM offers'),
  menuReviews: count('SELECT COUNT(*) AS n FROM menu_reviews'),
});
console.table(db.prepare('SELECT status, COUNT(*) AS reviews FROM menu_reviews GROUP BY status').all());
if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='venue_discoveries'").get()) {
  console.log({ importedDiscoveries: count('SELECT COUNT(*) AS n FROM venue_discoveries') });
}
if (existsSync('data/osm-candidates.json')) {
  const candidates = JSON.parse(readFileSync('data/osm-candidates.json', 'utf8'));
  console.log({ osmDiscoveryCandidates: candidates.venues.length });
}
db.close();
JS
```

`menu_reviews` retains outcomes and observations; the count of review rows can exceed distinct venues. `offers` contains usable prices with explicit positive price and serving size. Candidate discoveries with no usable offer do not enter the price ranking. The app’s displayed number of places also depends on time, price and evidence filters, and the map needs coordinates.

## What a checked menu means

A first-party review must identify the actual beer, price, serving volume and applicable conditions. Reviewers inspect the rendered menu visually and save evidence. The import archives the selected screenshot by content hash under `evidence/archive/`; the service exposes those archived files for venue evidence links.

Review statuses distinguish `menu-price-verified`, `menu-no-price`, `site-no-menu` and `unreachable`. A checked website without a complete beer offer stays unverified. A numeric guide brewery identifier stays “House beer (brand unconfirmed)”; it is not translated into a guessed brand. Missing menu serving volumes remain missing in the observations and cannot enter normalized-price ranking. A screenshot date records when it was observed, not when the venue last changed its menu.

Service mode and address are checked separately. Phuket’s official Winorder page exposes alcohol only after selecting dine-in; its takeaway menu is different. Doug’s Aker Brygge price was checked with dine-in selected. Döner Bros’ live official site identifies Oslo S at Jernbanetorget 1, so its menu is recorded for that venue rather than attached to the older Osterhaus address. A delivery or pickup listing does not prove an on-premises price.

## Ranking and serving sizes

The intended comparison is ordinary draught lager, keeping the named beer and actual amount paid visible. It is a price-by-volume comparison, not alcohol-content pricing. The normalization is:

```text
NOK per 500 ml = actual NOK price × 500 / actual serving ml
```

For example, a 400 ml beer at 48 kr normalizes to 60 kr per 500 ml. The customer still buys a 400 ml glass for 48 kr. A larger serving can have the lowest normalized price while the same beer’s 500 ml serving is also retained for the “0.5 L glasses” filter. Kos Kos’ documented Aass Pilsner prices illustrate the distinction: 600 ml at 149 kr normalizes to about 124.17 kr, while its actual 500 ml glass costs 129 kr.

Usable first-party menu offers replace all older guide offers for that venue in the displayed comparison, including guide timed specials. Venues without usable first-party offers retain their guide baseline. The app displays one eligible price per venue. Restricted student/member prices and unrecognized conditions are excluded from automatic cheapest-price selection. Time calculations use Europe/Oslo. Opening hours are not verified by the price eligibility function. The complete observed menu can include alternatives beyond the principal lager comparison; not every menu drink belongs in that ranking.

## Maintaining the evidence

`npm run data:sync` refreshes guide data and the specific supported checks in `server/menus.ts`. It does not perform a complete new visual audit. The service retains saved prices after individual fetch failures and records fetch time, HTTP status and SHA-256 for successful responses. Automated text checks preserve existing visually verified menu prices, their source and their original observation date until another visual review replaces them. The completed-sync timestamp advances only when the guide pass has no detail failures.

After reviewing a venue’s current official menu, update the appropriate audit JSON with the evidence path, exact observations, date and status, then run:

```bash
node --import tsx scripts/import-evidence.ts
# Import an additional reviewed audit file explicitly:
node --import tsx scripts/import-evidence.ts evidence/cheap-expansion-audit.json
npm run data:snapshot
```

The importer updates SQLite, retains review observations, archives the selected evidence and regenerates `src/data/catalogue.json`. Keep every already-observed relevant serving size, including exact 500 ml alternatives. Exclude sold-out offers and takeaway-only offers from usable on-premises prices. Do not create volumes, brands or prices to fill gaps. Preserve a previous valid observation when a newer source is temporarily unreachable, and show its date rather than describing it as freshly verified.

The OSM extractor is reproducible with an existing local `.osm.pbf` file:

```bash
uv run --no-project --with osmium python scripts/discover-osm.py /path/to/ostlandet-latest.osm.pbf
```

It reads named `bar`, `pub` and `nightclub` nodes within the script’s Oslo-area bounding box. It omits ways/relations, many restaurants and venues missing suitable tags; it is a useful expansion source, not a complete inventory of Oslo or proof of active operation.

Import that local candidate file separately:

```bash
node --import tsx scripts/import-osm.ts --dry-run
node --import tsx scripts/import-osm.ts
```

The dry run writes `data/osm-import-report.json` without importing candidates. The normal run matches existing venues by name plus address/proximity, records provenance in `venue_discoveries`, adds unmatched venues without offers and regenerates the bundled seed. It does not fetch candidate websites or verify their prices. Review the match report for ambiguous names; imported candidates remain a discovery layer in the searchable directory until reviewed.

## Final verification pass, 16 October 2026

Three research agents reviewed the scope of all **695 app venues** using official venue and branch websites, menus and PDFs, linked social pages, tourism and business listings, Pilsguiden, OpenStreetMap and government address records. All **589 guide detail fetches succeeded**; 588 of those venues are in the Oslo app catalogue, with the existing Kristiansand outlier retained only in raw SQLite. Guide fetches preserve the source's original price-check dates.

The final dataset contains **686 offers**, with visually reviewed first-party menu prices at **19 venues**. This pass visually reviewed Arco, Per på Hjørnet and The Broker, retaining every observed usable serving size. Other proposed prices without a completed visual review were left as research observations.

Opening information is available for **426 venues**: **313 official venue sources, 45 business listings and 68 OpenStreetMap listings**. **269 venues remain unconfirmed**. These records include partial schedules, kitchen-only information, seasonal closures and event-only operation; their text and notes preserve those limits. The app shows each source and observation date and labels listing information separately from venue publication. Overnight closing times refer to the following day. Price eligibility does not check whether a venue is open.

The direct OSM API supplied 107 live discovery nodes. Another 200 nodes could not be refreshed because requests were rate limited; prior dated discovery data was retained. Forty of the selected OSM schedules still come from that imported discovery layer. Those hours have not received fresh venue confirmation.

The review recorded **1,785 source checks**, supplied **371 sourced website fields**, corrected **25 addresses and 27 coordinate pairs**, updated two venue names, and added sourced operating or identity notices at **27 venues**. Ambiguous replacements, possible closures and duplicate identities retain explicit notices and their evidence instead of inheriting another venue's prices.

Government address matching additionally checked **609 street-address records**. It accepted unique exact Oslo street, house number and letter matches. The 109 unresolved matches, including incomplete house letters or ranges, were left unchanged. Large pin errors for Los Tacos Bjørvika, Ambassaden and Wright Sørenga were corrected with corroborating venue or registry evidence. Herregårdskroen's park venue point was retained after comparing its official location with the government's property address point.

`venue_facts` stores each corrected field or hours record with its source URL, source kind, observation date and notes. Official venue facts take precedence over business listings, then OSM; guide refreshes preserve those facts. `venue_checks` retains successful, unavailable and inconclusive source outcomes. The normalized snapshot at `data/catalogue.sqlite` includes this provenance. Runtime SQLite, the bundled `src/data/catalogue.json` and the [full public catalogue](https://gautesbeercorner.stef-mue02.chatgpt.site/api/catalogue?full=1) were checked for consistency; the public response matched the bundled file byte for byte.

The local detailed report is `evidence/verification-2026-10-16/audit-report.json`; unresolved hours are listed in `unconfirmed-hours.json` beside it. Raw research in that directory is excluded from the public source upload. The committed SQLite snapshot retains the imported field-level provenance and source outcomes.

To apply another reviewed verification file and refresh both distributed datasets:

```bash
node --import tsx scripts/import-verification.ts path/to/reviewed-audit.json
npm run data:snapshot
```

The importer validates venue scope, source references and fact values atomically. An unavailable source preserves a previous valid observation and its original date. Refreshing the app downloads the saved catalogue; a new source or menu review requires a separate evidence pass.

## Gap follow-up, 16 October 2026

Three agents revisited all **269 missing-opening-information records** with fresh venue-name and exact-address searches, followed by official branch pages, rendered JavaScript pages and public branch APIs, linked social publications, tourism/business listings and identity checks. Independent review checked accepted listing URLs against the actual venue and timetable. This corrected a Persia/Aryo source-link error and qualified Klingenberg's cinema house hours rather than claiming separately confirmed bar service.

The reviewed catalogue now contains **607 opening-information records**, up from 426: **432 official, 108 listing and 67 OSM**. The **181 newly informed records** include full schedules, explicitly partial information, event access, seasonal patterns and documented closures. They do not represent 181 complete weekly bar schedules. **88 records remain without opening information**, each with a specific diagnosis and checked source outcomes in the final audit. Typical barriers are conflicting publications, unidentified legacy or replacement businesses, unavailable operator pages, and delivery, telephone or reservation times that do not establish bar access.

The follow-up records **28 operating classifications**. **13 records are documented closed or replaced**, including clearly labelled temporary seasonal closures. Ten had historical offers; these offers are withheld from the distributed catalogue. All **687 raw offer rows** remain unchanged in SQLite, including the out-of-area audit record; the Oslo catalogue exports **676 offers**. Beer names, prices, volumes and original observation dates were not refreshed by hours research. A later sourced active classification can restore stored offers; guide refreshes alone cannot undo a reviewed closure. Generic seasonal or event-only classifications do not automatically suppress offers.

The [Oslo municipal licence map](https://od2.pbe.oslo.kommune.no/xkart/skjenkebevilling/) supplied 1,405 licence records for identity and address comparison. Its permitted closing limits were **never used as actual opening hours**. Licence presence does not prove current operation, and absence does not prove closure. Government address records and reviewed venue identities supported missing-letter and address refinements. The follow-up changes **63 displayed addresses and 61 website fields** in total, including the separate venue research. **Every coordinate remains unchanged**, including the corrected Los Tacos Bjørvika, Ambassaden and Wright Sørenga pins. Tåsen's misspelled municipal point and Klosterkroa's generic island/property point were rejected as reasons to move venue entrances.

The final dataset has **3,268 saved source checks** and sourced notices at **70 venues**. Two earlier uncertainty notices were superseded: Baba's shared postal address does not establish replacement by SIP, and the current operator identifies Bar Bellini as a private function room. Historical check outcomes are retained. SQLite integrity, foreign keys, unchanged offer history, preserved coordinates and unique notice-source URLs passed validation; lint, typecheck and all 38 tests passed at the data handoff.

The committed audit is [final-report.json](evidence/gap-resolution-2026-10-16/final-report.json), including all 269 outcomes, unresolved diagnoses, address reviews, source links and validation results. Raw research remains excluded from the public source upload. The accepted regenerated JSON SHA-256 is `7b983832201f1135eaaa0da66bb258bf14dbdc7b05a39123378ad96b82598fcb`. This documents the data handoff; public release verification is coordinated separately with the app release.
