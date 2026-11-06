/** Compact, locale-formatted time for activity: today's time, otherwise date and time. */
export function activityTime(at: number, now: number, locale: string) {
  const date = new Date(at);
  const time = { hour: '2-digit', minute: '2-digit' } as const;
  if (date.toDateString() === new Date(now).toDateString())
    return date.toLocaleTimeString(locale, time);
  return date.toLocaleString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...time,
  });
}
