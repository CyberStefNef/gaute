# App Store release

Apple Developer team: `9Z6Y9X5J88`. Bundle identifier: `dev.stef.gaute`. App Store Connect app: [6824974588](https://appstoreconnect.apple.com/apps/6824974588/distribution).

The App Store name is exactly **Gaute**. Apple rejected the English (U.S.) name. The English (U.K.) localization accepted capitalized Gaute and is the final primary localization. Store text lives in `store/apple/en-GB/` and `store/apple/sv/`. The app interface remains English and Norwegian. Do not change the listing name to Gaute Beer or Gaute Beer Corner.

Apple rejected adding Norwegian metadata because the name is reserved by another app in that localization; the in-app Norwegian interface remains available. Do not add a Norwegian listing with a different name without the owner's instruction.

The account's Free Apps Agreement is active, and the account holder declared non-trader status for this personal, non-commercial project. Pricing is free. The age questionnaire declares frequent alcohol references and guest user content, with an 18+ override. Privacy labels declare linked user identifiers, push identifiers, shared content, support reports and voluntary venue check-ins, solely for app functionality and without tracking.

## Signed build

The first successful store archive is version `0.1.0`, build `4`, [EAS build 91ef9526-a631-40d4-b07e-dce83ef8a47e](https://expo.dev/accounts/stefnef/projects/gaute/builds/91ef9526-a631-40d4-b07e-dce83ef8a47e). Its embedded runtime, read from the archive's `EXUpdates.bundle/fingerprint`, is `201704cda915da4aae6c04780783fa50ce2d727a`.

The archive targets iPhone and iPad, requires iOS 16.4+, includes 17 privacy manifests, and requests only camera and foreground location permissions. Its export declaration uses exempt system encryption. Signed updates use `https://gaute.beer/updates` and the existing trusted certificate.

Distribution signing and provisioning, the APNs key and the App Manager API key for submissions are configured in EAS remote credentials. Local backups are under ignored `credentials/apple/`; `credentials.json` and all private material must remain outside Git. OpenSSL exports intended for macOS Keychain use PKCS#12 legacy 3DES/SHA-1 packaging; the modern default package failed Keychain import. This is certificate-container compatibility, not a change to the app's cryptography.

`GAUTE_APPLE_TEAM_ID` is configured in EAS production and GitHub repository variables. `GAUTE_IOS_RELEASED_RUNTIME` records the verified store archive runtime. Deploy the matching backend, privacy page and generated Apple app association before requesting review. A subsequent native fingerprint change requires a new binary; it cannot be sent to this binary through OTA.

## Release commands

```sh
npm run appstore:build
npm run appstore:submit -- --id <successful-build-id>
```

The submission profile supplies the existing App Store app ID and team ID. Its initial app-creation name and language are unused because `ascAppId` selects the existing app; App Store Connect controls the final English (U.K.) primary localization. EAS Submit uploads to App Store Connect; it does not itself submit an app for App Review or make it public.

The first upload used Apple's [Build Upload API](https://developer.apple.com/documentation/appstoreconnectapi/build-uploads) with the same signed archive after canceling an EAS submission that remained queued. Apple accepted upload `1e0ee0e8-bf1e-4de1-b090-c2994d419e9b`; no second binary was built.

Use the exact successful build ID, verify Apple processing and the selected version/build, then complete the App Review submission in App Store Connect. Validate invitation links, APNs delivery, camera scanning and release OTA behavior on a physical device before relying on those paths. Cloud simulator screenshots and smoke checks cannot verify physical camera, APNs or universal-link association.
