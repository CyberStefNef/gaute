# Starting the map

The map starts without a city picker or a location permission prompt. Startup selection runs while the map is usable; it never waits for a network lookup or a location fix.

The order of preference is:

1. A recent, already-authorized location inside a supported city's bounds.
2. The last saved map center and zoom, or a previously saved city on older installations.
3. An IP-derived city inside a supported city's bounds, with the matching country.
4. An overview of the supported region.

Local storage loads first. The saved view appears immediately. In parallel, an existing location grant may provide a better starting city. Native startup accepts a cached fix up to five minutes old with accuracy within 25 km. Otherwise it requests low-power accuracy for up to five seconds, without showing a system settings dialog. This is foreground startup work, not a background location subscription. The existing explicit location button still requests permission when necessary.

Without a saved view or city, a permissionless HTTPS request to `ipwho.is` runs with a 2.5-second deadline. It sends no coordinates, account ID or search text. IP location is a hint: VPNs and mobile networks can put it in the wrong city. A country, timezone or language never selects a city on its own. For example, a Stockholm IP leaves the supported-region overview rather than selecting Göteborg. A failed lookup silently leaves the usable overview in place. The external provider's free rate limit can also make the hint unavailable.

An IP hint cannot override a saved view or an accepted device location. Any user interaction, including panning, zooming, searching, selecting a city, or opening another screen, cancels automatic repositioning. A late location result can update the position marker but cannot move the camera. Venue deep links also suppress automatic startup positioning.

Manual view changes save the exact center and zoom on the device. The untouched initial overview is not saved, so it cannot accidentally prevent a future city hint. Storage failures do not interrupt browsing.

Below zoom level 8, individual price markers become compact city-name markers with counts of distinct mapped bars in the current results. The markers use the existing purple styling and have 44-point/pixel touch targets. A city tap zooms to level 12, revealing the existing price clusters. Cities without matching results have no marker; active beer, time, and price filters therefore remain reflected in the counts. Both native MapLibre and browser Leaflet use the same aggregation and startup policy.

Tests cover saved-view validation, supported-city checks, source priorities in either arrival order, late-result cancellation, deep links, persistence, distinct filtered counts, and native permission/accuracy behavior. Native device checks are still needed to exercise OS-specific location availability and MapLibre gestures.
