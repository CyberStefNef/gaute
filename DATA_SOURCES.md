# Gaute catalogue sources and verification

The catalogue contains 728 venue records, 636 opening-information records, 1,463 exported beer offers and notices at 75 venues. The SQLite snapshot retains all 1,477 historical offer rows. It includes seasonal, closed, event-only and historical venues, plus three pre-existing venues outside Oslo's municipal boundary; these counts are not a census of distinct currently open Oslo bars.

## Independently reviewed prices

There are 84 venues with independently reviewed first-party menu prices. Those offers retain the actual operator menu or ordering URL, named beer, published NOK price, literal serving amount, conditions and observation date. A menu review does not imply that the operator updated its menu on the review date. Every accepted relevant serving size remains available, including exact 500 ml alternatives. Unavailable, takeaway-only, alcohol-free and ambiguous-volume observations are withheld from ordinary beer comparisons.

Proud Mary Pub Oslo at Nedre Vollgate 19 has 27 reviewed draught offers and opening times from its own Oslo branch page. Its shared draught table's litre unit is corroborated by an explicit litre description in the same menu; exceptional small Guinness and Liefmans servings retain their actual 500 ml sizes.

## Imported observations awaiting independent confirmation

Inherited price values are retained as source-less `imported` observations. They are explicitly not independently verified menu facts. Their original observation dates, prices, serving sizes and restrictions remain unchanged. They do not receive invented venue links, fabricated Gaute provenance or a fresh verification date. Independently checked menu offers take precedence for the venue's displayed comparison.

Legacy supplier names and links have been removed from the published JSON, SQLite snapshot and documentation. Historical fetch identifiers are anonymous internal references; they are not independent verification evidence. No automatic supplier refresh remains. The supported menu sync checks only independently selected operator publications and preserves prior reviewed facts when a page fails.

## Opening times, locations and operation

Opening information is available for 636 venues: 461 operator publications, 108 business or tourism listings and 67 OpenStreetMap records. These include complete schedules and explicitly qualified partial, seasonal or event information. Overnight closing times refer to the following day. Source kind, source URL and actual check date remain attached. Licence closing limits, kitchen-only hours and reservation availability are not substituted for ordinary bar hours.

The review compared all 1,405 Oslo municipal licence records, 159 tourism bar/pub entries, 21 nightclub entries and regional OpenStreetMap nodes, ways and relations. Newly added locations were compared with Oslo's municipal boundary. Licence presence alone does not establish public access or current operation. Government address points support exact address matching, without claiming a surveyed entrance. The corrected Bjørvika, Ambassaden and Wright coordinates are unchanged.

Source-confirmed closed or replaced venues retain their historical raw observations while their offers are withheld from the distributed catalogue. A new operator does not inherit its predecessor's beer prices. Solsiden and BAR Vulkan have qualified seasonal closures; Holzweiler Platz's closure has independent published support. Source conflicts and uncertain identities remain visible in notices.

## Comparison and remaining gaps

`NOK per 500 ml = actual NOK price × 500 / actual serving ml`. The amount actually purchased remains visible. Restricted or unrecognised conditions are excluded from automatic cheapest-price selection. Time calculations use Europe/Oslo. General price eligibility does not independently establish that a venue is open. Source-supported exclusive time endpoints remain unchanged.

There are 92 records without opening information, 501 venues with imported rather than independently verified menu prices, and 143 without exported offers. Some missing prices belong to documented closed or replaced venues. Duplicate aliases and uncertain transitions remain recorded for separately reviewed handling. Deeper research is isolated and is excluded from this cleanup update.

The [comprehensive audit](evidence/gap-resolution-2026-10-16/comprehensive-review/final-report.json) records the earlier review and this publication cleanup. Independent QA of the underlying facts passed 217,343 assertions. The cleanup preserves all price, volume, condition, date, venue, opening and notice values; only public attribution and proof-link presentation change. All raw offer rows remain present. SQLite was vacuumed and scanned as raw bytes, including UTF-8 and UTF-16 encodings, to ensure removed references do not survive in free pages. Private screenshot URLs are omitted; genuine public menu sources remain available.

The public catalogue is served at https://gaute.beer/api/catalogue?full=1. Catalogue publication is coordinated separately from native builds. Runtime and group databases are not replaced by a publication snapshot.
