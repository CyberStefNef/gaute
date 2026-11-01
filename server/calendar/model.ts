export type CalendarProjection = {
  title: string;
  location?: string;
  url: string;
  when:
    | { kind: 'date'; date: string; timeZone: string }
    | { kind: 'time'; start: number; end: number; timeZone: string };
};
export type ManagedCalendarEntry = {
  uid: string;
  revision: number;
  projection: CalendarProjection;
};
export type RemoteCalendarEntry = {
  version: string;
  owned: boolean;
  entry: ManagedCalendarEntry | null;
  deleted: boolean;
};
export type CalendarFailureKind = 'retry' | 'reconnect' | 'conflict' | 'unavailable' | 'recreate';
export class CalendarFailure extends Error {
  constructor(
    public kind: CalendarFailureKind,
    public retryAfterMs = 0,
  ) {
    super(`Calendar synchronization: ${kind}`);
  }
}
export interface CalendarProvider {
  read(uid: string): Promise<RemoteCalendarEntry | null>;
  write(entry: ManagedCalendarEntry, previous: RemoteCalendarEntry | null): Promise<void>;
  remove(uid: string, previous: RemoteCalendarEntry): Promise<void>;
}

export function nextDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000'))
    throw new Error('Invalid calendar date.');
  const instant = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== date)
    throw new Error('Invalid calendar date.');
  const next = new Date(instant + 86_400_000).toISOString();
  if (!/^\d{4}-/.test(next)) throw new Error('Invalid calendar date.');
  return next.slice(0, 10);
}

// Construct a new object from allowed fields; never serialize a social record.
export function calendarProjection(input: CalendarProjection): CalendarProjection {
  const text = (value: string, max: number) => {
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > max ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
    )
      throw new Error('Invalid calendar text.');
    return value;
  };
  const url = new URL(input.url);
  if (
    url.origin !== 'https://gaute.beer' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/event\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname)
  )
    throw new Error('An ordinary authorized Gaute event link is required.');
  const timeZone = text(input.when.timeZone, 100);
  new Intl.DateTimeFormat('en', { timeZone }).format(0);
  let when: CalendarProjection['when'];
  if (input.when.kind === 'date') {
    nextDate(input.when.date);
    when = { kind: 'date', date: input.when.date, timeZone };
  } else {
    const { start, end } = input.when;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start >= end ||
      !Number.isFinite(new Date(start).getTime()) ||
      !Number.isFinite(new Date(end).getTime())
    )
      throw new Error('Invalid calendar time range.');
    if (new Date(start).getUTCFullYear() < 1 || new Date(end).getUTCFullYear() > 9999)
      throw new Error('Invalid calendar time range.');
    when = { kind: 'time', start, end, timeZone };
  }
  return {
    title: text(input.title, 300),
    ...(input.location !== undefined ? { location: text(input.location, 500) } : {}),
    url: url.href,
    when,
  };
}

export function projectionKey(value: CalendarProjection | null): string {
  if (!value) return 'withdrawn';
  const when = value.when;
  return JSON.stringify([
    value.title,
    value.location ?? null,
    value.url,
    when.kind,
    when.timeZone,
    ...(when.kind === 'date' ? [when.date] : [when.start, when.end]),
  ]);
}
export function sameCalendarEntry(left: ManagedCalendarEntry | null, right: ManagedCalendarEntry) {
  return (
    left?.uid === right.uid &&
    left.revision === right.revision &&
    projectionKey(left.projection) === projectionKey(right.projection)
  );
}

// This single reconciliation routine is used by the worker for every adapter.
export async function synchronizeCalendarEntry(
  provider: CalendarProvider,
  uid: string,
  desired: ManagedCalendarEntry | null,
  authorized: () => Promise<boolean>,
) {
  const remote = await provider.read(uid);
  if (remote && !remote.owned) throw new CalendarFailure('conflict');
  if (!(await authorized())) return 'stale' as const;
  if (!desired) {
    if (remote && !remote.deleted) await provider.remove(uid, remote);
  } else if (remote?.deleted) {
    // Google retains cancelled IDs; republishing uses a new managed entry ID.
    throw new CalendarFailure('recreate');
  } else if (!sameCalendarEntry(remote?.entry ?? null, desired)) {
    await provider.write(desired, remote);
  }
  return 'ok' as const;
}
