/** A server-resolved night. Persist these instants; never recompute them on replay. */
export type SocialNight = {
  date: string;
  timeZone: string;
  startsAt: number;
  expiresAt: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  const existing = formatters.get(timeZone);
  if (existing) return existing;
  const value = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  // Bound the cache even when timezones come from untrusted requests.
  if (formatters.size >= 64) formatters.delete(formatters.keys().next().value!);
  formatters.set(timeZone, value);
  return value;
}

function parts(instant: number, timeZone: string) {
  if (!Number.isFinite(instant) || !Number.isSafeInteger(instant))
    throw new Error('Invalid night instant.');
  const values = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  if (values.year < 100 || values.year > 9998) throw new Error('Unsupported night date.');
  return values;
}

function dateKey(instant: number) {
  return new Date(instant).toISOString().slice(0, 10);
}

/** Resolve 06:00 civil time, rejecting missing/ambiguous boundaries rather than guessing. */
function boundary(date: number, timeZone: string) {
  const wall = date + 6 * 60 * 60 * 1000;
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = wall + hours * 60 * 60 * 1000;
    const p = parts(sample, timeZone);
    offsets.add(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - sample);
  }
  const matches = [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => {
      const p = parts(instant, timeZone);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) === wall;
    });
  if (matches.length !== 1) throw new Error('Night boundary requires timezone review.');
  return matches[0];
}

/**
 * Use only at the first live action, with a validated occurrence time. Future
 * event creation/RSVP must not call this to change the current sharing night.
 * An existing server-owned window freezes the timezone when travelling.
 */
export function resolveSocialNight(
  occurredAt: number,
  timeZone: string,
  existing?: SocialNight,
): SocialNight {
  parts(occurredAt, timeZone);
  if (existing && occurredAt >= existing.startsAt && occurredAt < existing.expiresAt)
    return existing;
  const p = parts(occurredAt, timeZone);
  const date = Date.UTC(p.year, p.month - 1, p.day - (p.hour < 6 ? 1 : 0));
  return {
    date: dateKey(date),
    timeZone,
    startsAt: boundary(date, timeZone),
    expiresAt: boundary(date + 24 * 60 * 60 * 1000, timeZone),
  };
}

/** Read-time expiry remains authoritative even when an expiry job is delayed. */
export function isSocialNightActive(night: SocialNight, now: number) {
  return Number.isFinite(now) && now >= night.startsAt && now < night.expiresAt;
}
