// Keep this policy independent of React Native so privacy boundaries can be tested.
import { isFeatureEvent, type FeatureEvent } from './analytics-events';
export const ANALYTICS_HOST = 'https://eu.i.posthog.com';
export function cloudAnalyticsConfigured(key: string, enabled: string | undefined) {
  return /^phc_[A-Za-z0-9]+$/.test(key.trim()) && enabled === 'true';
}
export const CONSENT_KEY = 'analytics-consent';
export const NOTICE_VERSION = 2;
export const CONSENT_MAX_AGE = 180 * 24 * 60 * 60 * 1000;
export type Consent = { version: number; choice: 'accepted' | 'declined'; updatedAt: number };

export function currentConsent(value: unknown, now = Date.now()): Consent | null {
  if (!value || typeof value !== 'object') return null;
  const c = value as Partial<Consent>;
  if (
    c.version !== NOTICE_VERSION ||
    (c.choice !== 'accepted' && c.choice !== 'declined') ||
    typeof c.updatedAt !== 'number' ||
    !Number.isFinite(c.updatedAt) ||
    c.updatedAt > now ||
    now - c.updatedAt >= CONSENT_MAX_AGE
  )
    return null;
  return c as Consent;
}

const screens = new Set(['home', 'route', 'queue-map', 'venue', 'join']);
export function analyticsScreen(path: string): string | null {
  // Never send concrete venue IDs, query parameters, fragments or invite capabilities.
  const pathname = path.split(/[?#]/, 1)[0];
  if (pathname === '/') return 'home';
  if (['/explore', '/prices', '/tonight'].includes(pathname)) return 'home';
  if (/^\/venue\/[^/]+$/.test(pathname)) return 'venue';
  const screen = pathname.slice(1);
  return screens.has(screen) ? screen : null;
}

type Event = {
  event: string;
  properties?: Record<string, unknown>;
  timestamp?: Date;
  uuid?: string;
};
export function sanitizeAnalyticsEvent<T extends Event>(
  event: T,
  allowed: boolean,
  cookieless = false,
): T | null {
  if (!allowed || (event.event !== '$screen' && !isFeatureEvent(event.event))) return null;
  const p = event.properties ?? {};
  if (
    event.event === '$screen' &&
    (typeof p.$screen_name !== 'string' || !screens.has(p.$screen_name))
  )
    return null;
  // Rebuild instead of denylisting: future SDK fields cannot leak URLs, device details or user input.
  const properties: Record<string, unknown> = {
    $process_person_profile: false,
    $geoip_disable: true,
    consent_version: NOTICE_VERSION,
  };
  if (event.event === '$screen') properties.$screen_name = p.$screen_name;
  for (const key of [
    'token',
    '$lib',
    '$lib_version',
    ...(cookieless ? [] : ['distinct_id', '$session_id']),
  ]) {
    if (typeof p[key] === 'string') properties[key] = p[key];
  }
  if (cookieless) {
    properties.distinct_id = '$posthog_cookieless';
    properties.$cookieless_mode = true;
    properties.$host = 'gaute.beer';
  } else properties.$ip = '0.0.0.0';
  return { event: event.event, timestamp: event.timestamp, uuid: event.uuid, properties } as T;
}

export interface AnalyticsClient {
  screen(name: string): void;
  feature?(name: FeatureEvent): void;
  stop(): void;
}

// A revoked grant cannot be revived by a slow SDK import finishing later.
export class AnalyticsSession {
  private generation = 0;
  private client: AnalyticsClient | null = null;
  private grant: Consent | null = null;
  constructor(private readonly create: (allowed: () => boolean) => Promise<AnalyticsClient>) {}
  allowed = () => currentConsent(this.grant)?.choice === 'accepted';
  async start(consent: Consent) {
    this.stop();
    if (currentConsent(consent)?.choice !== 'accepted') return;
    this.grant = consent;
    const generation = this.generation;
    const allowed = () => generation === this.generation && this.allowed();
    const client = await this.create(allowed);
    if (!allowed()) {
      client.stop();
      return;
    }
    this.client = client;
  }
  screen(path: string) {
    const name = analyticsScreen(path);
    if (this.allowed() && name) this.client?.screen(name);
  }
  feature(event: FeatureEvent) {
    if (this.allowed() && isFeatureEvent(event)) this.client?.feature?.(event);
  }
  stop() {
    this.generation++;
    this.grant = null;
    this.client?.stop();
    this.client = null;
  }
}
