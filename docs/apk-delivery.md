# APK delivery

Android release 1.1.1 is available at:

https://gautesbeercorner.stef-mue02.chatgpt.site/apk

The hosted download uses standard HTTPS and does not depend on the laptop or Tailscale. The hosting build verifies the signed release artifact and stages five static parts smaller than the provider's per-file limit. The Worker streams those parts as a single APK with byte-range support, including ranges that cross part boundaries. `npm run build` needs the pinned release APK under `artifacts/`; it deliberately fails if the binary is absent or its checksum differs.

The laptop-hosted fallback is:

https://stef-laptop.tail2c84a9.ts.net:10000/apk

The versioned alias is `/gautesbeercorner-1.1.1.apk` on the same origin. Both return the signed APK directly with its Android MIME type, attachment filename, length and SHA256. HTTP byte ranges allow Android to resume interrupted downloads. This is a public Tailscale Funnel download; the phone does not need a working Taildrop receiver or a VPN connection. The laptop must remain online.

- File: `artifacts/gautesbeercorner-1.1.1.apk`
- Size: 100510481 bytes
- SHA256: `583ebf2636e73824d68cc459667a912bba0232155215526f881dac27bf774c19`
- Server: `node scripts/serve-apk.mjs`, bound only to `127.0.0.1:4785`; validates the complete release hash before listening and exposes only this APK.
- User service: `gautesbeercorner-apk.service`, enabled with restart on failure.
- Existing public queue proxy on port 10000 remains the `/` handler.

Mount the download without changing that queue handler:

```sh
tailscale funnel --bg --https=10000 --set-path=/apk http://127.0.0.1:4785
tailscale funnel --bg --https=10000 --set-path=/gautesbeercorner-1.1.1.apk http://127.0.0.1:4785
```

`scripts/send-apk.mjs` separately retries Taildrop for up to one hour, verifies the original phone identity and release checksum, and exits after the first successful transfer. `artifacts/taildrop-receipt.json` records actual delivery status. A connected VPN or successful ping alone does not count as delivery.
