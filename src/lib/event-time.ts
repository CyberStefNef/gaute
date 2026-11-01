import type { CalendarProjection } from '../../server/calendar/model';

function civilParts(instant: number, timeZone: string) {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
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
    })
      .formatToParts(instant)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
}
export function eventTimeCandidates(date: string, time: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
    throw Error('Use YYYY-MM-DD and HH:MM.');
  const [year, month, day] = date.split('-').map(Number),
    [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  if (year < 100 || hour > 23 || minute > 59 || new Date(wall).toISOString().slice(0, 10) !== date)
    throw Error('Choose a valid date and time.');
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const instant = wall + hours * 3_600_000,
      p = civilParts(instant, timeZone);
    offsets.add(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant);
  }
  return [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => {
      const p = civilParts(instant, timeZone);
      return (
        p.year === year &&
        p.month === month &&
        p.day === day &&
        p.hour === hour &&
        p.minute === minute
      );
    })
    .sort((a, b) => a - b);
}
export function eventWhen(
  date: string,
  time: string,
  timeZone: string,
  durationHours = 2,
  occurrence?: 'earlier' | 'later',
): CalendarProjection['when'] {
  const candidates = eventTimeCandidates(date, time || '12:00', timeZone);
  if (!candidates.length)
    throw Error('That local time does not exist because the clocks change. Choose another time.');
  if (!time) return { kind: 'date', date, timeZone };
  if (candidates.length > 1 && !occurrence)
    throw Error('The clocks repeat that time. Choose the first or second occurrence.');
  if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 12)
    throw Error('Choose a calendar duration between zero and twelve hours.');
  const start = occurrence === 'later' ? candidates[candidates.length - 1] : candidates[0];
  return { kind: 'time', start, end: start + durationHours * 3_600_000, timeZone };
}
export function eventCivilInput(when: CalendarProjection['when']): {
  date: string;
  time: string;
  timeZone: string;
  durationHours: number;
  occurrence?: 'earlier' | 'later';
} {
  if (when.kind === 'date')
    return { date: when.date, time: '', timeZone: when.timeZone, durationHours: 2 };
  const p = civilParts(when.start, when.timeZone),
    pad = (n: number) => String(n).padStart(2, '0');
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time = `${pad(p.hour)}:${pad(p.minute)}`;
  const candidates = eventTimeCandidates(date, time, when.timeZone);
  return {
    date,
    time,
    timeZone: when.timeZone,
    durationHours: (when.end - when.start) / 3_600_000,
    ...(candidates.length > 1
      ? { occurrence: when.start === candidates[0] ? ('earlier' as const) : ('later' as const) }
      : {}),
  };
}
