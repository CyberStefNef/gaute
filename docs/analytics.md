# Anonymous PostHog analytics

This change is separate from the published Gaute 1.1.2 and link-fix releases. No app deployment, APK build or OTA publication has been performed for analytics. Unrelated UI work in the shared tree must not be included accidentally in an analytics release.

## Configuration without a personal name

The integration requires only a public project key and `EXPO_PUBLIC_POSTHOG_ENABLED=true`. **There is no personal-name, company-name or controller-name configuration field or runtime prerequisite.** The existing key for EU project 308913 is saved in ignored `.env.local`. No personal name or email is populated from Google login. `EXPO_PUBLIC_PRIVACY_EMAIL` and `EXPO_PUBLIC_POSTHOG_RETENTION_NOTICE` are optional public notice text, not technical enablement gates.

The shared `.env.local` keeps the enable flag false to prevent another release task from silently publishing analytics. Use an explicit environment override in a dedicated preview or a separate analytics release. The project's cookieless setting is enabled independently on PostHog. After enabling the integration, each app user must still explicitly allow analytics in Sources & settings. The first visit has no analytics popover; collection stays off until a saved opt-in. Decline prevents collection entirely. Cookieless measurement does not run after a decline.

## What the documentation means

PostHog distinguishes **anonymous events** (no person profile) from **cookieless measurement** (no browser-persisted analytics identity). Neither mode needs the app developer's personal name in SDK config, event data or app UI. Anonymous events can support product insights without identifying users. The SDK naming is not a blanket declaration that every associated processing activity is outside GDPR.

The prior implementation unnecessarily coupled SDK startup to publishing an operator name and left cloud analytics unusable under the user's constraint. That technical gate has been removed. Processor agreements, accurate retention information and applicable transparency obligations remain operational/legal considerations; this change neither signs an agreement nor certifies that an unnamed operator satisfies every GDPR obligation. The PostHog legal-documents page was empty when inspected. The configuration switch is deployment control, not a compliance certificate.

References: [anonymous and identified events](https://posthog.com/docs/data/anonymous-vs-identified-events), [cookieless tracking](https://posthog.com/tutorials/cookieless-tracking), [React Native SDK](https://posthog.com/docs/libraries/react-native), [GDPR guidance](https://posthog.com/docs/privacy/gdpr-compliance).

## Web

Expo's `.web.ts` resolution selects `analytics-client.web.ts`, which uses `posthog-js` with `cookieless_mode: 'always'`, `person_profiles: 'never'`, disabled persistence, and no automatic capture, replay, flags, surveys, tours, errors or performance capture. PostHog's project-side **Cookieless tracking** switch is enabled for EU project 308913. Its **Discard client IP data** switch was already enabled.

The SDK is imported and initialized only after a valid, saved consent grant. Explicit `$screen` and feature events pass through the documented `before_send` hook. The hook reconstructs an allowlist and sends once through the public EU `/batch/` API using an abortable fetch; returning null prevents a second SDK-owned send. This transport allows withdrawal to abort in-flight work and prevents queued retries without relying on private SDK methods.

Web properties carry PostHog's `$cookieless_mode: true` marker, the `$posthog_cookieless` distinct-ID sentinel and the fixed hostname `gaute.beer`. There is no random browser/device/session identifier or `$ip` override. A fake IP would collapse cookieless visitor measurements. PostHog transiently uses the network IP and user agent for its daily-salted server hash, then strips the IP before transformations. Browser credentials and referrers are omitted by the event transport. The app itself stores only its versioned consent choice, not a PostHog cookie or persisted analytics identity.

The app owns consent even in cookieless mode: PostHog's `opt_out_capturing()` is a no-op with `cookieless_mode: 'always'`. Withdrawal invalidates the grant, aborts the transport and calls SDK `shutdown()` instead. No events are sent after declining or withdrawing.

## Native

`analytics-client.ts` uses `posthog-react-native` with `personProfiles: 'never'` and `persistence: 'memory'`. Native does not pretend to implement the web-only cookieless option. Anonymous IDs exist only in memory and reset on restart or withdrawal. Native payloads have a placeholder IP and `$geoip_disable: true`. The public transport boundary permits only EU event batches and blocks remote config and other requests. Lifecycle capture, replay, persistent sessions, person properties, feature flags, surveys and exception capture are disabled.

## Useful product events

Generic screen names: `home`, `about`, `directory`, `route`, `queue-map`, `venue`, `join`. Concrete venue IDs, URL queries and invite fragments never leave the device.

Feature events: `route_started`, `route_completed`, `route_failed`, `beer_added`, `group_created`, `group_joined`, `route_saved`, `share_started`, `share_fallback`. They carry no names, email, GPS, search text, notes, ratings, invite URLs or error messages. Share events describe attempts/fallbacks, not confirmed delivery. They are forwarded independently of optional local counters, with cloud transmission gated by cloud consent.

Consent notice version 2 describes the web/native distinction and feature events. Existing grants for notice version 1 cannot enable this broader collection. Consent records expire after 180 days. Storage errors fail closed, and browser storage events propagate withdrawal between tabs. Already delivered events cannot be recalled by aborting a request.

## Retention and organizational setup

PostHog's documented one-year Free and seven-year paid event-query windows are not automatic deletion guarantees. Do not promise 90-day product-event deletion based on recording defaults. Review [event retention](https://posthog.com/docs/data/events-retention), [deletion tools](https://posthog.com/docs/privacy/data-storage#data-deletion), and [processor agreements](https://eu.posthog.com/legal) before publication. No deletion job or legal agreement is created by this change.

## Optional device statistics

The separate on-device mode remains off initially and sends nothing externally itself. Enable, inspect, download/share or delete its 30-day daily counter report in Sources & updates. It does not provide a fleet-wide dashboard. Cloud consent and local counting are independent controls. Local records contain only allowlisted daily integers, never raw event history or identity. Counts can be approximate across simultaneous browser tabs. Old days are pruned on loading and recording. Stop keeps the report; Delete counts & stop clears it and disables local counting.

## Validation

Run `npm run lint`, `npm run typecheck`, and `npm test`. Use a fake local key with intercepted PostHog requests for preview tests; do not emit fabricated production events. Verify: no requests before consent; cookie/storage inventory after opt-in; cookieless markers and no identity or sensitive fields; feature events while local counters are off; sanitized native events; withdrawal cancelling pending work; no sends on navigation after withdrawal; and consent staying off after reload.

Verified: PostHog project cookieless tracking remains enabled after reload. All 102 tests pass. In the browser, intercepted requests confirmed no collection before consent, anonymous cookieless screen and feature events while local counters were off, no SDK cookies or persistent IDs, two in-flight requests aborted on withdrawal, and zero additional events on subsequent navigation. No fabricated events were ingested into production. Temporary preview environment configuration was removed; the shared production enable flag remains false pending a separate app release.
