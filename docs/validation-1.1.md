# Version 1.1 validation — 16 October 2026

Expo SDK 57 / React Native 0.86, Android version code 2, runtime `gautesbeercorner-native-2`. The added Expo Checkbox is a JavaScript component. This release deliberately advances the runtime to prevent cached 1.0 updates from restoring the old UI, which the native offline test caught.

## Automated checks

TypeScript and Expo lint pass. All 30 tests pass, covering existing data imports, SQLite transactions, menu precedence, timed prices, map grouping, GPS distances, walking-route budgets and ordering, offline queue operation merging, idempotent retries, capability isolation and rejected/atomic invalid changes. Expo Doctor passes all 21 checks.

## Browser checks

Used the T3 collaborative browser at 412 × 915 and a separate route workflow at 390 × 844. Whole-card and price-row navigation, offer selection, source disclosure, map return, search, filtered empty states and persistent checked beers/notes work. Price cards have no verified/unverified distinction. Official offers replace all guide offers for that venue. Eight list cards render initially through FlatList; map pins group rather than overlaying hundreds of price labels.

With Oslo GPS fixture 59.911,10.75, nearby filtering returned 403 offers within 2 km and 79 within 500 m. No page horizontal overflow was observed.

Live FOSSGIS foot routing from Oslo S to Nationaltheatret returned three beer stops, about 2.0 km / 27 minutes walking and 145 kr actual serving cost, within the +10-minute walking allowance. Numbered stops and walking geometry rendered, and adding the route preserved stop order and actual serving prices. Typed endpoint changes disable planning until a result is selected. Place selection, swapping, cancellation and errors are handled.

Created a shared queue from the app, opened the public invite page, edited a note there and confirmed the new value returned to the app. Browser search selected Phuket's 69 kr / 500 ml offer and added it to the same queue. Timed conditions remained visible. A focused textarea retained its DOM node, focus and draft after a full nine-second polling interval. Public queue totals use actual serving prices.

## Android and delivery evidence

The signed release was installed in the Android 16 / API 36 x86_64 emulator and exercised without Metro. Native card/details/source/map navigation, Add button propagation, Expo checkbox, GPS radii and the complete walking route rendered and worked. Native radii were monotonic at a different Oslo fix: 116 / 275 / 451 / 570 venues within 0.5 / 1 / 2 / 5 km. The first build revealed that price markers could cover the GPS dot; the final build moves the GPS marker above them.

The final runtime-2 APK was installed over the existing SQLite and update cache. Two offline cold starts retained the new UI and shared checked state. The blue GPS dot was visibly above price markers. Signed OTA `edb40285-69cc-45c6-b0a8-669caa02a182` was downloaded and launched with signature verification, one successful launch and zero failed launches. Runtime-specific server responses and asset hashes were also checked, while retaining support for the older APK.

Final APK SHA-256: `87cb7a333c18d009218a3f4fd08388eaed8c715c0e478a737bf9984f2e2eceb0`, 100,338,345 bytes. Signing, ZIP 16 KB alignment and ELF LOAD alignment for all 52 native libraries pass. Taildrop to Pixel 10 completed with CLI exit 0; receipt is in `artifacts/taildrop-receipt.json`. Installed validation is in `artifacts/native-1.1-validation.json`. Browser screenshots and route/native evidence remain in `artifacts/`. Physical phone execution is not claimed.

## Hosting limitation

Shared queue SQLite is persistent on this laptop, exposed publicly over HTTPS through free Tailscale Funnel on port 10000. The user service is enabled for restart. Friends need no app account or Tailscale. The laptop must stay online. This is not managed cloud storage; no usable Convex/cloud deployment credentials were available and no paid service was provisioned. Private price/evidence/OTA service ports remain private to the tailnet.

See [sharing](sharing.md), [Android testing](android-testing.md), and the historical [1.0 validation](validation.md).
