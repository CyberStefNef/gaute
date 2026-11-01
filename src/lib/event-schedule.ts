// Civil dates use UTC only for calendar arithmetic; eventWhen resolves the saved zone.
export function shiftEventDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function eventMonthDays(month: string) {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => shiftEventDate(first, i - offset));
}

export function eventTimeChoices(current: string) {
  const values = Array.from(
    { length: 96 },
    (_, i) =>
      `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
  );
  // Preserve exact minutes on existing plans rather than rounding during editing.
  if (current && !values.includes(current)) values.push(current);
  return values.sort();
}
