import { shiftEventDate } from './event-schedule';

export function calendarDays(month: string, firstWeekday = 2) {
  const first = month + '-01',
    weekday = new Date(first + 'T12:00:00Z').getUTCDay();
  const offset = (weekday - (firstWeekday - 1) + 7) % 7;
  return Array.from({ length: 42 }, (_, index) => shiftEventDate(first, index - offset));
}
export function localCalendarDate(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)!.value)
    .join('-');
}
export type CalendarWhen =
  | { kind: 'date'; date: string; timeZone: string }
  | { kind: 'time'; start: number; end?: number; timeZone: string };
export function planCalendarDates(when: CalendarWhen, timeZone: string) {
  if (when.kind === 'date') return [when.date];
  const first = localCalendarDate(when.start, timeZone),
    last = localCalendarDate(Math.max(when.start, (when.end ?? when.start + 1) - 1), timeZone);
  const dates: string[] = [];
  for (let day = first; day <= last && dates.length < 32; day = shiftEventDate(day, 1))
    dates.push(day);
  return dates;
}
