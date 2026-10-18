# APK delivery

The signed Android APK is served at [gaute.beer/apk](https://gaute.beer/apk) by the production Node service. It supports byte ranges and stable download URLs and does not require the maintainer workstation or Tailscale.

Pushes to `main` deploy web/API and signed OTA updates. Native compatibility changes or a manual release build/sign a new arm64 APK and Play testing bundle; JavaScript-only pushes retain the existing binaries. See [GitHub deployment](deployment.md) for the workflow, credentials, checks, and rollback. Web/OTA, signed APK, and Play artifacts are retained separately in Actions for 14 days. The APK has an independent server release pointer so web deployments preserve the current download.

The download always selects `/opt/gaute/current/gaute.apk`. Its application ID and signing certificate stay stable across updates; version codes increase with workflow runs. Main deployments do not submit to Google Play.
