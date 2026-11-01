/** Always pair an event's wall-clock display with its own timezone. */
export function eventWhenLabel(
  when:
    | { kind: 'date'; date: string; timeZone: string }
    | { kind: 'time'; start: number; timeZone: string },
  locales?: Intl.LocalesArgument,
) {
  return when.kind === 'date'
    ? when.date
    : new Date(when.start).toLocaleString(locales, { timeZone: when.timeZone });
}

/** Human-facing plan summary; keep the persisted timezone for all conversion. */
export function planWhenLabel(
  when:
    | { kind: 'date'; date: string; timeZone: string }
    | { kind: 'time'; start: number; timeZone: string },
  locale: string,
  now: number,
  deviceZone: string,
  t: (source: string, values?: Record<string, string | number>) => string,
) {
  const civilDate = (instant: number, timeZone: string) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
    return ['year', 'month', 'day']
      .map((type) => parts.find((part) => part.type === type)!.value)
      .join('-');
  };
  const date = when.kind === 'date' ? when.date : civilDate(when.start, when.timeZone);
  const today = civilDate(now, when.timeZone);
  const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  const day =
    date === today
      ? t('Tonight')
      : date === tomorrow
        ? t('Tomorrow')
        : new Intl.DateTimeFormat(locale, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' as const } : {}),
            timeZone: 'UTC',
          }).format(new Date(date + 'T12:00:00Z'));
  if (when.kind === 'date') return `${day} · ${t('Time undecided')}`;
  const time = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: when.timeZone,
  }).format(when.start);
  const civilClock = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: zone,
    }).format(when.start);
  const zone =
    civilClock(when.timeZone) === civilClock(deviceZone)
      ? ''
      : ` · ${t('%{v0} time', { v0: when.timeZone.split('/').at(-1)!.replaceAll('_', ' ') })}`;
  return `${day} · ${time}${zone}`;
}
