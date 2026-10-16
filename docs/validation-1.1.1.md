# Version 1.1.1 validation — 16 October 2026

Expo SDK 57, React Native 0.86, Android version code 3, runtime `gautesbeercorner-native-2`. The app, hosted service, migrations and tests are in this repository; the temporary separate hosting checkout was consolidated and removed while preserving its Git history.

## Hosted service and data

Public service: https://gautesbeercorner.stef-mue02.chatgpt.site

Sites version 3 deployed successfully from `704223000266deeba5281ea311b5805799653b7b`. Hosted Cloudflare D1 stores shared queues, memberships, private votes and saved routes. The published catalogue is bundled from `src/data/catalogue.json`; `/api/catalogue?full=1` returns the complete seed, retaining all serving and timed-offer alternatives for Android filtering. Browser search receives one eligible price per venue. Prices and shared planning work without the laptop or Tailscale. Signed JavaScript updates and archived menu evidence still use the private laptop service.

The deployed complete catalogue was downloaded and its byte SHA-256 matched `884964aba971bef1471d3d9b652c0c80c3b0ff56e8f7e99d55eadd4d0353b04f`: 695 venues, 686 offers, 426 venues with opening information and 27 with sourced notices. All three final coordinate corrections—Los Tacos Bjørvika, Ambassaden and Wright Sørenga—were asserted against the public response. This does not mean every price has first-party confirmation; 19 venues have usable first-party menu offers. See [data sources](../DATA_SOURCES.md) for provenance and remaining gaps.

## Checks and interaction tests

All 38 application/data tests and 3 hosted backend tests pass. Root and hosted TypeScript checks and Expo lint pass; Expo Doctor passes 21/21 checks. The hosted integration test passed ten scenarios, including an exact full-catalogue match, private score projection, authorization, automatic and creator reveal, concurrent queue fields, operation deduplication, invalid-route rejection and saved-route persistence.

The public browser was exercised at mobile width: create a group, add a priced beer, edit a note while another member marks it done, preserve textarea focus through polling, submit private votes, reveal after the final vote, rename a member, and display a saved route with tiles and geometry. Name editing survives sync and unrelated metadata changes preserve the map DOM/viewport. No horizontal overflow was observed. Existing group data survived subsequent deployments.

Android emulator checks covered group creation, private vote editing, anonymous/member/admin score redaction, late-member eligibility, automatic reveal and creator early-end confirmation. Moving a legacy queue online preserved its four visible beers, original legacy group and personal queue; pending operations blocked migration. Creator identity and nickname survived leaving and rejoining without duplicate members.

The native live Spread out route selected three stops over 2.06 km and 27.5 minutes. Extra walking was 557 seconds within a 600-second allowance; the minimum actual foot-matrix distance between selected bars was 522.2 m. Saving, Android route sharing and opening the saved route through its invite passed; shared text contained no member/admin secrets. Spread out defaults to a 500 m gap, Cheapest disables spacing, and impossible combinations return fewer stops with an actionable message.

## Android artifact and updates

APK SHA-256: `583ebf2636e73824d68cc459667a912bba0232155215526f881dac27bf774c19`, 100,510,481 bytes. Extracted APK configuration confirms the public Sites catalogue URL, version 1.1.1/code 3 and runtime 2. All 28 mapped source code files match the release source; the dated offline seed contains 695 venues, 426 opening schedules and 27 notices. Later data corrections arrive through public refresh. Signature, 16 KB ZIP alignment and ELF alignment for all 52 native libraries pass.

The build script now refreshes Expo's generated embedded manifest before assembling. Offline upgrade tests with retained older OTA cache kept the newer embedded group UI across cold starts. Final embedded update: `7578cdc6-a0e6-4df0-bce3-530a0523b4be`.

Signed OTA `527cafd4-19ed-4847-aba8-cea7c7cac4c8` includes public catalogue configuration and the final data seed. Its RSA signature was independently verified against the app certificate, then Android downloaded and cold-launched it with `signatureVerified=true`, one successful launch and zero failed launches. The final APK upgrade retained creator/group/routes, displayed packaged hours and notices offline, and repopulated its catalogue from the public endpoint after reconnecting. The app error log was empty. The disposable emulator was stopped cleanly. Native launch and transfer evidence are recorded in ignored `artifacts/`; physical phone execution is not claimed.
