import { ANALYTICS_HOST, sanitizeAnalyticsEvent, type AnalyticsClient } from './analytics-policy';

/** Explicit cookieless events need only PostHog's public batch endpoint. */
export async function createAnalyticsClient(
  key: string,
  allowed: () => boolean,
): Promise<AnalyticsClient> {
  const controller = new AbortController();
  const send = (event: string, properties?: Record<string, unknown>) => {
    const clean = sanitizeAnalyticsEvent(
      { event, properties, timestamp: new Date() },
      process.env.EXPO_PUBLIC_POSTHOG_ENABLED !== 'false' &&
        !controller.signal.aborted &&
        allowed(),
      true,
    );
    if (!clean) return;
    void fetch(ANALYTICS_HOST + '/batch/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      body: JSON.stringify({ api_key: key, batch: [clean] }),
    }).catch(() => {});
  };
  return {
    screen: (name) => send('$screen', { $screen_name: name }),
    feature: (name) => send(name),
    stop: () => controller.abort(),
  };
}
