import { ANALYTICS_HOST, sanitizeAnalyticsEvent, type AnalyticsClient } from './analytics-policy';

export async function createAnalyticsClient(
  key: string,
  allowed: () => boolean,
): Promise<AnalyticsClient> {
  if (process.env.EXPO_PUBLIC_POSTHOG_ENABLED === 'false') {
    return { screen() {}, stop() {} };
  } else {
    const { PostHog } = await import('posthog-js');
    if (!allowed()) return { screen() {}, stop() {} };
    const controller = new AbortController();
    let stopped = false;
    const active = () => !stopped && allowed();
    const client = new PostHog();
    client.init(key, {
      api_host: ANALYTICS_HOST,
      ui_host: 'https://eu.posthog.com',
      cookieless_mode: 'always',
      person_profiles: 'never',
      persistence: 'memory',
      disable_persistence: true,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_performance: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      advanced_disable_feature_flags: true,
      internal_or_test_user_hostname: null,
      request_batching: false,
      disable_beacon: true,
      before_send(event) {
        if (!event) return null;
        const clean = sanitizeAnalyticsEvent(event, active(), true);
        if (!clean) return null;
        // Use the documented event hook and public batch API. This gives withdrawal
        // an abortable transport, without relying on SDK queues or internal methods.
        void fetch(ANALYTICS_HOST + '/batch/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
          body: JSON.stringify({
            api_key: key,
            batch: [{ ...clean, distinct_id: '$posthog_cookieless' }],
          }),
        }).catch(() => {});
        return null; // Prevent a second SDK-owned transmission of the same event.
      },
    });
    return {
      screen: (name) => {
        if (active()) client.capture('$screen', { $screen_name: name });
      },
      feature: (name) => {
        if (active()) client.capture(name);
      },
      stop() {
        stopped = true;
        controller.abort();
        // opt_out_capturing() is a no-op in cookieless "always" mode. The grant
        // and transport are stopped above; shutdown releases SDK listeners/timers.
        void client.shutdown().catch(() => {});
      },
    };
  }
}
