# City coverage and source reconciliation

The expansion census uses the whole published municipal alcohol register for Göteborg, København and Frederiksberg, supplemented by complete official tourism nightlife directories and OSM nodes, ways and relations. It does not equate a licence, map entry or tourism listing with a currently operating public beer venue. Prices and serving sizes require separate first-party menu evidence.

The machine-readable source manifest is [city-source-inventories.json](../evidence/city-source-inventories.json). Raw responses, normalized venue-only records and repeatable extraction scripts are under `output/city-inventories/`. The manifest records source URLs, observations, source counts, request details, file sizes and SHA-256 digests. Raw operator, invoice and permit-holder fields are not copied into normalized candidates or app data.

## Inventories observed on 17 October 2026, Stockholm time

| Source                              | Whole source | Name/address | Coordinates | Scope and qualification                                                                                                                                                             |
| ----------------------------------- | -----------: | -----------: | ----------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Göteborg municipal serving permits  |        1,020 |        1,020 |       1,002 | 980 public-audience rows, 36 private-party-only rows, 4 audience unknown; 1,012 rows explicitly include strong beer, 3 list other drinks without it, 5 have no drink specification. |
| København municipal alcohol map     |        2,390 |        2,390 |       2,390 | Entire WFS layer, exact matched/returned count. Concept, night permission and trading status are separate facts.                                                                    |
| Frederiksberg municipal alcohol map |          224 |          223 |         204 | Entire public map table. One anonymous point is unsuitable for publication. Row refresh date is unknown.                                                                            |
| Göteborg & Co bar/pub directory     |          159 |          159 |         159 | All 2 stable CMS API pages, 159 unique IDs; 146 operator websites. Regional editorial directory.                                                                                    |
| VisitCopenhagen Nightlife and Clubs |           96 |           96 |          96 | All 8 alphabetical API pages, 96 unique product IDs; all 96 detail pages inspected, 87 operator websites. Regional editorial directory.                                             |

These sources overlap. Their counts must not be added to claim a unique venue total. The existing Oslo app catalogue and earlier Oslo licence review are different scopes again: 728 published venue records and a 1,405-row licence review do not establish equivalent current price coverage in either new city.

## Source semantics

Göteborg's [municipal dataset](https://catalog.goteborg.se/store/6/resource/48024) describes restaurants with valid serving permits. Its [CSV distribution](https://catalog.goteborg.se/store/6/resource/49543) was last modified on 16 October 2026 at 04:11:04 UTC. The [distribution metadata](https://catalog.goteborg.se/store/6/metadata/49544) states normal daily updates with a one-day delay and CC0 reuse. The public audience, allowed drinks and service-time fields are useful classification evidence. Permitted service time is not the venue's actual opening schedule; a valid licence does not prove current trading.

København's [licensing committee](https://www.kk.dk/politik/lokaludvalg-saerlige-udvalg-raad-og-naevn/naevn/bevillingsnaevnet) links the public alcohol map and warns that inactive restaurants may remain on it. The `k101:bevillinger` WFS response returned all 2,390 matching features. Do not interpret concepts such as private clubs, student bars or function rooms as ordinary walk-in public bars without review.

Frederiksberg's public municipal map exposes `stab.alkoholbevillinger_geom`. The extraction selects only venue name, street/address, public geographic point, row ID and the extended-hours permission. The map layer's schema timestamp is March 2022; it is not an individual row update date. The [2025 annual report](https://www.frederiksberg.dk/media/lyopt5iq/aarsberetning-bevillingsnaevnet-2025.pdf) records 196 definitive licences and 64 extended-hours permissions as of 31 December 2025, excluding temporary police permits. It warns that businesses need not report closure or bankruptcy. The dated report and current 224 map rows do not establish which individual entries remain active.

The official tourism directories are completely enumerated within their own published categories, but their editorial selection is not an exhaustive legal or real-world venue census. Both include locations beyond the target municipalities. A tourism website link is discovery evidence until identity is reconciled against an operator page.

## Geographic scope

Use the complete Göteborg municipality, including the southern archipelago, rather than the original central-map rectangle. The national [Trafikverket municipality layer](https://vektor-pr.trafikverket.se/gis/rest/services/GCM/Trafiks%C3%A4kerhetsklass_Passager_GCM/FeatureServer/9) returns Göteborg with `Kommunkod=1480`; the exported GeoJSON explicitly requests `outSR=4326`. Bounds are west 11.23152253, south 57.49967128, east 12.24161126, north 57.86600383. All 1,002 geolocated Göteborg permit rows fall inside this polygon. The boundary edition is not stated in the service response.

For Copenhagen coverage, use København (`0101`) plus Frederiksberg (`0147`). The `k101:kommunegraense` WFS returns eight municipalities; filter the attributes instead of treating all eight as the city. The derived `copenhagen-official-boundary.geojson` contains København alone; `copenhagen-frederiksberg-boundary.geojson` contains the intended two-municipality union. Their source extraction date is 28 January 2024 and output coordinates are WGS84.

Three valid København map entries lie outside the land-oriented polygon at harbour/bridge locations: Cykelkokken (source ID 12730), Green Island of Copenhagen (12731), and Kulturtårnet på Knippelsbro (12795). Keep the municipality's own attribution and flag the geographic disagreement; do not silently discard these venues. All 204 mapped Frederiksberg rows lie inside its polygon. Missing geographic points remain unknown rather than being placed at a city centre or municipal office.

## Reconciliation and publication

1. Preserve source IDs and each source observation. Collapse exact repeated source IDs, then compare normalized venue names, street/house numbers and nearby geographic points across sources. Shared coordinates alone are insufficient: multiple separately licensed venues can share a building.
2. Keep each inclusion or exclusion decision explicit. Separate public walk-in candidates, private-party-only permits, member/student venues, wine-only/other-drink-only permissions, anonymous rows, known closures, seasonal places and event/function venues. Withhold uncertain public-beer claims.
3. Retain venue records without prices where identity and geography are supported. Annotate missing price, serving volume, current hours and operational verification independently. Never create a default price, assumed 400/500 ml serving, or inferred hours to fill coverage gaps.
4. Use exact first-party branch identity before importing a chain menu. A chain-wide PDF or a menu from another city is not proof of the local branch's price. Record literal serving sizes and conditions; only comparable beer observations enter price ranking.
5. Report coverage with separate denominators: discovered records, deduplicated venue identities, public-beer candidates, verified operating venues, venues with explicit-volume published beer prices, and venues with actual opening hours. A complete source extraction is not a guarantee that every real-world venue is present or every price current.

## Repeatable extraction and issues resolved

`collect-public-tourism.py` enumerates Göteborg category 2366 with stable ascending ID order and verifies `X-WP-Total`/`X-WP-TotalPages`. The visual directory's 18 pages use a per-request random ordering seed: fetching every rendered page initially produced 159 rows but only 103 unique IDs. This is retained as an audit and is not counted as a complete census. The stable two-page CMS export resolves the missing and duplicated entries.

The same collector uses VisitCopenhagen's normal public `POST /api/explore` requests: category 62, subcategory 107, sort `ALPHABETICAL`, zero-based page numbers. Category 63 is Restaurants, not Nightlife and Clubs. It verifies 96 total products, 96 unique IDs and no next page after the eighth page, then reads each public product's structured address/coordinate and operator link. Initial server-rendered pages can contain an error/empty placeholder while the browser API succeeds; that placeholder is not evidence of an empty directory. Direct GuideDanmark exports require OAuth/account approval, so they are not represented as available anonymous feeds.

`normalize-source-inventories.py` produces public venue-only licence records, separates allowed serving times from opening-hours evidence, checks official boundaries, and writes `municipal-source-quality.json`. The root OSM extraction uses the local city PBFs and handles nodes, ways and relations separately; its counts and union decisions must be reported alongside, not substituted for, the municipal-source counts above.
