# APK delivery

The signed Android APK is served at [gaute.beer/apk](https://gaute.beer/apk) by the production Node service. It supports byte ranges and stable download URLs and does not require the maintainer workstation or Tailscale.

Pushes to `main` build/sign a new arm64 APK and deploy it with the website/API and signed update. See [GitHub deployment](deployment.md) for the workflow, credentials, checks, and rollback. The complete release is retained as an Actions artifact and the APK is attached to a private GitHub prerelease.

The download always selects `/opt/gaute/current/gaute.apk`. Its application ID and signing certificate stay stable across updates; version codes increase with workflow runs. Main deployments do not submit to Google Play.
