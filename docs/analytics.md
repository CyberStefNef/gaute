# Optional analytics

Cloud PostHog analytics defaults off. Enabling the deployment flag requires a public project key and `EXPO_PUBLIC_POSTHOG_ENABLED=true`; each user must also save a valid consent grant in the app before collection starts. Local environment files and project credentials stay outside Git. `EXPO_PUBLIC_PRIVACY_EMAIL` and `EXPO_PUBLIC_POSTHOG_RETENTION_NOTICE` provide optional public notice text.

## Web

Expo's `.web.ts` resolution selects `analytics-client.web.ts`, which uses `posthog-js` with `cookieless_mode: 'always'`, `person_profiles: 'never'`, disabled persistence, and no automatic capture, replay, flags, surveys, tours, errors or performance capture. Configure the project's **Cookieless tracking** and **Discard client IP data** settings to match this behavior.

The SDK is imported and initialized only after a valid, saved consent grant. Explicit `$screen` and feature events pass through the documented `before_send` hook. The hook reconstructs an allowlist and sends once through the public EU `/batch/` API using an abortable fetch; returning null prevents a second SDK-owned send. This transport allows withdrawal to abort in-flight work and prevents queued retries without relying on private SDK methods.

Web properties carry PostHog's `$cookieless_mode: true` marker, the `$posthog_cookieless` distinct-ID sentinel and the fixed hostname `gaute.beer`. There is no random browser/device/session identifier or `$ip` override. A fake IP would collapse cookieless visitor measurements. PostHog transiently uses the network IP and user agent for its daily-salted server hash, then strips the IP before transformations. Browser credentials and referrers are omitted by the event transport. The app itself stores only its versioned consent choice, not a PostHog cookie or persisted analytics identity.

The app owns consent even in cookieless mode: PostHog's `opt_out_capturing()` is a no-op with `cookieless_mode: 'always'`. Withdrawal invalidates the grant, aborts the transport and calls SDK `shutdown()` instead. No events are sent after declining or withdrawing.

## Native

`analytics-client.ts` uses `posthog-react-native` with `personProfiles: 'never'` and `persistence: 'memory'`. Native does not pretend to implement the web-only cookieless option. Anonymous IDs exist only in memory and reset on restart or withdrawal. Native payloads have a placeholder IP and `$geoip_disable: true`. The public transport boundary permits only EU event batches and blocks remote config and other requests. Lifecycle capture, replay, persistent sessions, person properties, feature flags, surveys and exception capture are disabled.

## Useful product events

Generic screen names: `home`, `route`, `queue-map`, `venue`, `join`. The Explore, Prices and Tonight tabs report `home`. Concrete venue IDs, URL queries and invite fragments never leave the device.

Feature events: `route_started`, `route_completed`, `route_failed`, `beer_added`, `group_created`, `group_joined`, `route_saved`, `share_started`, `share_fallback`. They carry no names, email, GPS, search text, notes, ratings, invite URLs or error messages. Share events describe attempts/fallbacks, not confirmed delivery. They are forwarded independently of optional local counters, with cloud transmission gated by cloud consent.

Consent notice version 2 describes the web/native distinction and feature events. Existing grants for notice version 1 cannot enable this broader collection. Consent records expire after 180 days. Storage errors fail closed, and browser storage events propagate withdrawal between tabs. Already delivered events cannot be recalled by aborting a request.

## Optional device statistics

The separate on-device mode remains off initially and sends nothing externally itself. Enable, inspect, download/share or delete its 30-day daily counter report in Sources & updates. It does not provide a fleet-wide dashboard. Cloud consent and local counting are independent controls. Local records contain only allowlisted daily integers, never raw event history or identity. Counts can be approximate across simultaneous browser tabs. Old days are pruned on loading and recording. Stop keeps the report; Delete counts & stop clears it and disables local counting.

## Validation

Use an intercepted test endpoint and a fake key for analytics checks. Verify no requests before consent, allowlisted fields only, withdrawal cancelling pending requests, and consent staying off after reload. Cloud events must not contain names, coordinates, search text, invite tokens, notes, or ratings. Run the normal lint, formatting, type and test checks before changing analytics.
