import { analyticsScreen } from './analytics-policy';
import { recordFeature } from './analytics-events';

export const LOCAL_USAGE_KEY = 'local-usage-v1';
export const USAGE_DAYS = 30;
const DAY = 86400_000;
export const usageLabels = {
  'screen.home': 'Home',
  'screen.route': 'Route planner',
  'screen.queue-map': 'Queue map',
  'screen.venue': 'Venue details',
  'screen.join': 'Join queue',
  route_started: 'Route attempts',
  route_completed: 'Routes found',
  route_failed: 'Route failures',
  beer_added: 'Beers added',
  group_created: 'Groups created',
  group_joined: 'Groups joined',
  route_saved: 'Routes saved',
  share_started: 'Share attempts',
  share_fallback: 'Share link shown',
} as const;
export type UsageMetric = keyof typeof usageLabels;
type DayCounts = { day: string; counts: Partial<Record<UsageMetric, number>> };
export type LocalUsageData = { version: 1; enabled: boolean; days: DayCounts[] };
export type UsageState = LocalUsageData & { ready: boolean; busy: boolean; error: string };
const blank = (): LocalUsageData => ({ version: 1, enabled: false, days: [] });
const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10);

export function sanitizeLocalUsage(value: unknown, now = Date.now()): LocalUsageData {
  if (!value || typeof value !== 'object') return blank();
  const v = value as Partial<LocalUsageData>;
  if (v.version !== 1 || typeof v.enabled !== 'boolean' || !Array.isArray(v.days)) return blank();
  const today = dayKey(now),
    oldest = dayKey(now - (USAGE_DAYS - 1) * DAY);
  const days = new Map<string, DayCounts>();
  for (const row of v.days.slice(-USAGE_DAYS)) {
    if (
      !row ||
      typeof row.day !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
      row.day < oldest ||
      row.day > today
    )
      continue;
    const parsed = Date.parse(row.day + 'T00:00:00Z');
    if (!Number.isFinite(parsed) || dayKey(parsed) !== row.day) continue;
    if (!row.counts || typeof row.counts !== 'object') continue;
    const counts: DayCounts['counts'] = {};
    for (const metric of Object.keys(usageLabels) as UsageMetric[]) {
      const count = row.counts[metric];
      if (Number.isSafeInteger(count) && count! > 0) counts[metric] = Math.min(999_999, count!);
    }
    if (Object.keys(counts).length) days.set(row.day, { day: row.day, counts });
  }
  return {
    version: 1,
    enabled: v.enabled,
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}

export function usageSummary(data: LocalUsageData) {
  const totals: Partial<Record<UsageMetric, number>> = {};
  for (const row of data.days)
    for (const metric of Object.keys(usageLabels) as UsageMetric[]) {
      if (row.counts[metric]) totals[metric] = (totals[metric] ?? 0) + row.counts[metric]!;
    }
  return totals;
}

// No network client, identifiers, event payloads, URL history or exact timestamps.
export class LocalUsage {
  private state: UsageState = { ...blank(), ready: false, busy: false, error: '' };
  private listeners = new Set<() => void>();
  private writes = Promise.resolve();
  private epoch = 0;
  private loading?: Promise<void>;
  private hasCounterBase = false;
  constructor(
    private storage: { read(): Promise<unknown>; write(value: LocalUsageData): Promise<void> },
    private now = Date.now,
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(state: UsageState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
  load() {
    return (this.loading ??= this.loadStored());
  }
  private async loadStored() {
    let data = blank();
    try {
      const value = await this.storage.read();
      data = sanitizeLocalUsage(value, this.now());
      this.hasCounterBase = true;
      // Persist pruning so old buckets are removed when this feature next runs.
      await this.storage.write(data);
      this.update({ ...data, ready: true, busy: false, error: '' });
    } catch {
      this.update({
        ...data,
        enabled: false,
        ready: true,
        busy: false,
        error: 'Device statistics are unavailable. Nothing is being counted.',
      });
    }
  }
  private save(data: LocalUsageData, epoch = this.epoch) {
    this.writes = this.writes.then(async () => {
      if (epoch !== this.epoch) return;
      try {
        await this.storage.write(data);
      } catch {
        if (epoch !== this.epoch) return;
        this.epoch++;
        this.update({
          ...this.state,
          enabled: false,
          busy: false,
          error:
            'Could not save device statistics. Counting is off for this visit. Retry before closing the app.',
        });
      }
    });
    return this.writes;
  }
  async setEnabled(enabled: boolean) {
    if (!this.state.ready || this.state.busy) return;
    const epoch = ++this.epoch;
    this.update({ ...this.state, enabled: false, busy: true, error: '' });
    // A preference change must not replace unread counters with the empty
    // fail-closed display. Only explicit deletion may discard unknown data.
    if (!this.hasCounterBase) {
      try {
        const data = sanitizeLocalUsage(await this.storage.read(), this.now());
        if (epoch !== this.epoch) return;
        this.hasCounterBase = true;
        this.update({ ...data, enabled: false, ready: true, busy: true, error: '' });
      } catch {
        if (epoch === this.epoch)
          this.update({
            ...this.state,
            enabled: false,
            busy: false,
            error: 'Device statistics are unavailable. Nothing is being counted.',
          });
        return;
      }
    }
    const data = { ...sanitizeLocalUsage(this.state, this.now()), enabled };
    await this.save(data, epoch);
    if (epoch === this.epoch) this.update({ ...data, ready: true, busy: false, error: '' });
  }
  clear() {
    const data = { ...blank(), enabled: false };
    this.hasCounterBase = true;
    this.epoch++;
    this.update({ ...data, ready: true, busy: false, error: '' });
    return this.save(data);
  }
  record = (metric: UsageMetric) => {
    // Cloud consent is independent of the optional local counter preference.
    recordFeature(metric);
    if (
      !this.state.ready ||
      !this.state.enabled ||
      this.state.busy ||
      !Object.hasOwn(usageLabels, metric)
    )
      return;
    const data = sanitizeLocalUsage(this.state, this.now());
    const day = dayKey(this.now());
    let row = data.days.find((row) => row.day === day);
    if (!row) {
      row = { day, counts: {} };
      data.days.push(row);
    }
    row.counts[metric] = Math.min(999_999, (row.counts[metric] ?? 0) + 1);
    this.update({ ...this.state, ...data });
    void this.save(data);
  };
  screen(path: string) {
    const screen = analyticsScreen(path);
    if (screen) this.record(('screen.' + screen) as UsageMetric);
  }
  report() {
    const data = sanitizeLocalUsage(this.state, this.now());
    return JSON.stringify(
      {
        format: 'gaute-device-usage-v1',
        scope: 'this device only',
        timezone: 'UTC',
        retentionDays: USAGE_DAYS,
        days: data.days,
        totals: usageSummary(data),
      },
      null,
      2,
    );
  }
}
