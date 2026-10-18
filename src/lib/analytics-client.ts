import { ANALYTICS_HOST, sanitizeAnalyticsEvent, type AnalyticsClient } from './analytics-policy';
import type { PostHog as PostHogClient } from 'posthog-react-native';

export async function createAnalyticsClient(
  key: string,
  allowed: () => boolean,
): Promise<AnalyticsClient> {
  // Keep the unused SDK out of production native bundles when analytics is off.
  if (process.env.EXPO_PUBLIC_POSTHOG_ENABLED === 'false') {
    return { screen() {}, stop() {} };
  } else {
    const { PostHog } = await import('posthog-react-native');
    if (!allowed()) return { screen() {}, stop() {} };
    const requests = new Set<AbortController>();
    let stopped = false;
    const active = () => !stopped && allowed();
    // The SDK's public transport boundary also gates queued retries and remote configuration.
    // Only explicit event batches may leave the device; surveys, logs and flags are unused.
    class ConsentPostHog extends PostHog {
      override async fetch(url: string, options: Parameters<PostHogClient['fetch']>[1]) {
        if (!active() || url !== ANALYTICS_HOST + '/batch/') {
          return { status: 200, text: async () => '{}', json: async () => ({}) };
        }
        const controller = new AbortController();
        requests.add(controller);
        const abort = () => controller.abort();
        options.signal?.addEventListener('abort', abort);
        if (options.signal?.aborted) controller.abort();
        try {
          return await fetch(url, {
            ...options,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: controller.signal,
          });
        } finally {
          requests.delete(controller);
          options.signal?.removeEventListener('abort', abort);
        }
      }
    }
    const client = new ConsentPostHog(key, {
      host: ANALYTICS_HOST,
      persistence: 'memory',
      personProfiles: 'never',
      captureAppLifecycleEvents: false,
      enableSessionReplay: false,
      enablePersistSessionIdAcrossRestart: false,
      preloadFeatureFlags: false,
      disableRemoteFeatureFlags: true,
      disableSurveys: true,
      sendFeatureFlagEvent: false,
      setDefaultPersonProperties: false,
      customAppProperties: {},
      errorTracking: { autocapture: false, exceptionSteps: { enabled: false } },
      disableGeoip: true,
      flushAt: 5,
      maxQueueSize: 25,
      fetchRetryCount: 0,
      before_send: (event) => sanitizeAnalyticsEvent(event, active()),
    });
    return {
      screen: (name) => {
        if (active()) void client.screen(name);
      },
      feature: (name) => {
        if (active()) client.capture(name);
      },
      stop() {
        stopped = true;
        for (const request of requests) request.abort();
        requests.clear();
        // Block transport first: shutdown must discard unsent events, never flush after withdrawal.
        void client
          .optOut()
          .then(() => client.shutdown(0))
          .catch(() => {});
      },
    };
  }
}
