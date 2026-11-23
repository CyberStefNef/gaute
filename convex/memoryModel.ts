import type { QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { summarizeNight } from './eveningModel';

const DAY = 86_400_000;
/** How many years back "on this night" looks. */
export const MEMORY_YEARS = 5;

const pad = (value: number) => String(value).padStart(2, '0');
const leapYear = (year: number) => new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;

/**
 * The night dates in an earlier year that belong to today's date. A leap-day
 * evening is remembered on 28 February in years without a 29 February.
 */
export function memoryDates(date: string, yearsAgo: number) {
  const [year, month, day] = date.split('-').map(Number);
  const then = year - yearsAgo;
  const dates = [];
  if (!(month === 2 && day === 29 && !leapYear(then)))
    dates.push(`${then}-${pad(month)}-${pad(day)}`);
  if (month === 2 && day === 28 && !leapYear(year) && leapYear(then)) dates.push(`${then}-02-29`);
  return dates;
}

/**
 * The person's own evenings on this night in earlier years, for a private
 * "one year ago tonight" card. Only their own visits; withdrawn ones are left
 * out. Nothing is stored: the card disappears the next day.
 */
export async function memoriesOn(
  ctx: Pick<QueryCtx, 'db'>,
  owner: Id<'people'>,
  date: string,
  now = Date.now(),
) {
  const memories = [];
  for (let yearsAgo = 1; yearsAgo <= MEMORY_YEARS; yearsAgo++)
    for (const target of memoryDates(date, yearsAgo)) {
      const [year, month, day] = target.split('-').map(Number);
      const midnight = Date.UTC(year, month - 1, day);
      const visits = (
        await ctx.db
          .query('visits')
          .withIndex('ownerTime', (q) =>
            q
              .eq('ownerId', owner)
              .gte('occurredAt', midnight - DAY)
              .lt('occurredAt', midnight + 2 * DAY),
          )
          .take(200)
      ).filter((visit) => visit.withdrawnAt === undefined && visit.night.date === target);
      if (!visits.length) continue;
      const night = summarizeNight(visits, now);
      memories.push({
        yearsAgo,
        date: target,
        stops: night.stops.map((stop) => ({ venueId: stop.venueId, venueName: stop.venueName })),
        bars: night.bars,
        minutes: Math.round((night.endedAt - night.startedAt) / 60_000),
      });
    }
  return memories;
}
