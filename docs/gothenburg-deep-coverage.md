# Gothenburg deep coverage — 18 October 2026

The reviewed Gothenburg catalogue contains **1,099 venue records and 2,291 sourced price observations across 186 venues**. This is an increase of 1,592 observations and 90 venues with prices from the frozen 1,099-record, 699-observation baseline. Counts describe researched records, including historical or restricted service; they are not a census of currently open pubs.

Eight consumer records were added and eight unpriced duplicate, replaced or permit-scope records were retired. The additions are Hakata, Café Agnes, Heaven 23, Dubbelhakan, Bar Otto, Långedrag Trädgård & Kafé, Gourmetkorv Södra Larmgatan and Pocket Göteborg. A confirmed operator closure at DubbelDubbel Surbrunnsgatan is recorded without inventing a closure date. The full retired records remain in the research archive; no predecessor prices are transferred to Hakata.

## Coverage and sources

All 1,099 original records received a source disposition across three independently assigned areas: west 347, central 471 and outer 281. The work also revisited 901 held OpenStreetMap discovery candidates, refreshed the municipal register to 1,027 rows and reconciled 159 official tourism entries. The nine new municipal rows received public-access and current-identity review; private workplaces, military access and unconfirmed arena service did not become ordinary pub offers. Register permissions and maximum licence hours do not establish current operation or opening times.

The research attempted more than 6,900 unique public URLs. The shared crawl includes more than 400 PDF responses and 1,600 image responses, with byte hashes and retrieval dates. Previously unseen image bodies were screened with OCR; every accepted image or scanned-PDF price table was visually read. Earlier image menus rejected solely by the former draught-only policy were reopened. Exact crawl totals, failures, finite queue counts and source manifests appear in the [audit bundle](../evidence/gothenburg-deep-audit.json) and its linked research artifacts.

Automated crawling was bounded to depth 3 and 28 targets per venue. A separate check of drink-specific links, PDF overflow and lazy embedded viewers caught additional material, including Poppels Citybryggeri’s Canva tap list and Arken Hotel’s bottle/can pages. Foreign Texas Longhorn branch PDFs, decorative images, booking widgets, generic photo-gallery runtimes and industry articles were distinguished from venue price menus. Taj Mahal’s 24-page illustrated Canva menu and Poppels’ lunch embed contained food or included alcohol-free meal drinks rather than additional alcoholic beer servings.

## Accepted prices and access

The additional observations comprise **1,589 current-linked operator menu facts, two explicitly archived operator-menu facts and one dated local-guide report**. Draught, bottle, can and unspecified dispensing formats are retained when the publication states a named alcoholic beer, positive SEK price and numeric metric serving volume. No standard bottle size, pint, galopp or neighbour’s serving size is assumed. Literal 35 cl,37 cl,47.3 cl and large containers remain their published quantities. Low-strength alcoholic beers keep their qualifications. Cider, mead, seltzer, non-alcoholic products, retail-only prices and food bundles do not substitute for beer prices.

Prices are observations, not guarantees of stock or a newly revised menu. The Silverkällan guide observation retains its actual 27 July 2026 visit and 28 July publication; the retrieval date does not make it a new visit. Paddington’s existing guide keeps its 30 August 2025 visit date. Lanterne Rouge’s two 8 October menu-version observations remain archived and ineligible because the current menu no longer confirms them.

Admission, performance tickets, cruise boarding, weekly selections without confirmed availability and outdoor service with unknown applicable hours remain ineligible for ordinary cheapest-price ranking. Eighteen existing Stigbergets Bryggan observations retain their exact price/volume/source facts but now carry the operator-supported seasonal/event service restriction; their original full records are archived. The current comparison code was exercised across a full week to confirm these exclusions.

## Identities, branches and locations

Beerista’s two branches independently link the same menu panels, supporting their shared prices. Tandoori Kitchen’s Friggagatan and Kungsgatan sections have distinct prices and corroborated current identities; the explicitly closed Nordstan branch was withheld. Separate concepts such as 2112/MG 5, Bar Bruno/Champagnebaren and Café Agnes/Mei Rose retain their own menus. Liseberg’s common navigation is not evidence that different restaurants share prices.

Google links identify 111 observed business or qualified premises profiles. They contain real listing identifiers, not text-search stand-ins. All eight newly added consumers have observed profiles. Independent municipal, OSM and operator location evidence supports application points; Google geometry is not copied. Café Agnes uses the independently registered hotel building point, explicitly qualified as a building rather than a surveyed counter or entrance. Five unsupported original locations remain null. House-number conflicts and historical identities remain qualified rather than receiving guessed coordinates.

## Validation and publication

Independent reviews checked source hashes, literal menu rows, serving columns, branch identities and restricted-price eligibility. All 699 original Gothenburg numeric/source facts survive. Nineteen original observations with corrected date or access metadata have full before/after archives. Every original venue is either active or explicitly represented in the retirement archive.

Lint, typecheck and the complete 237-test suite passed. Additional data checks cover unique IDs, prices, currencies, sources, access restrictions, closure handling, source preservation and publication boundaries. The [audit](../evidence/gothenburg-deep-audit.json) records the exact candidate hash and reviews; the [release ledger](../evidence/gothenburg-deep-audit-release.json) records publication and independent public readback.

Gothenburg was published at 14:19:04 UTC on 18 October 2026 as `gothenburg-deep-20261018T141848Z`. The public API returned the exact reviewed candidate bytes. The release contains Gothenburg and all 750 previously released Oslo venue objects, preserving Oslo’s 1,972 observations exactly. Copenhagen’s source bytes remain unchanged and Copenhagen is excluded from this release. Application and group databases are not replaced. The [working preview](http://127.0.0.2:4799/?venue=gothenburg-haket) uses the same reviewed public candidate.

## Remaining unknowns

The 913 records without a quantified price remain searchable with prices blank. They include sources with missing serving sizes, unavailable websites, conditional access, closed or historical identities and venues that do not publish a beer menu. Source queue completion does not establish every real-world pub, all current stock, ordinary opening hours or unlisted prices. The audit records failed requests and held conflicts; no value is invented to make coverage appear complete.
