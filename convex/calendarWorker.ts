import { makeFunctionReference } from 'convex/server';
import type { ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import type { CalendarSync } from './calendarSync';
import {
  CalendarFailure,
  synchronizeCalendarEntry,
  type CalendarProvider,
} from '../server/calendar/model';

export type CalendarClaim = NonNullable<Awaited<ReturnType<CalendarSync['claim']>>>;
type Attempt = Pick<CalendarClaim, 'id' | 'token' | 'generation' | 'revision'>;
const claimRef = makeFunctionReference<
  'mutation',
  { id: Id<'calendarEntries'> },
  CalendarClaim | null
>('calendarSync:claim');
const authorizeRef = makeFunctionReference<'query', Attempt, boolean>('calendarSync:authorize');
const finishRef = makeFunctionReference<'mutation', Parameters<CalendarSync['finish']>[0]>(
  'calendarSync:finish',
);

// The production worker and the isolated network proof call this same routine.
// Only provider construction differs; no mock selector exists in app config.
export async function deliverCalendar(
  ctx: Pick<ActionCtx, 'runMutation' | 'runQuery'>,
  id: Id<'calendarEntries'>,
  provider: (claim: CalendarClaim) => Promise<CalendarProvider>,
) {
  const claim = await ctx.runMutation(claimRef, { id });
  if (!claim) return;
  const attempt: Attempt = {
    id,
    token: claim.token,
    generation: claim.generation,
    revision: claim.revision,
  };
  let result: Parameters<CalendarSync['finish']>[0]['result'] = 'ok',
    retryAfterMs = 0;
  try {
    const adapter = await provider(claim);
    const guarded: CalendarProvider = {
      read: async (uid) => {
        const remote = await adapter.read(uid);
        // A missing entry that we previously acknowledged is an external
        // removal, not an invitation to silently create it again.
        return !remote && claim.previouslyApplied && claim.desired
          ? { version: '', owned: true, deleted: true, entry: null }
          : remote;
      },
      write: (entry, previous) => adapter.write(entry, previous),
      remove: (uid, previous) => adapter.remove(uid, previous),
    };
    result = await synchronizeCalendarEntry(guarded, claim.uid, claim.desired, () =>
      ctx.runQuery(authorizeRef, attempt),
    );
  } catch (error) {
    // Never forward OAuth errors, HTTP request configs, user payloads or tokens
    // to logs or the database. Persist only the small public failure category.
    result = error instanceof CalendarFailure ? error.kind : 'retry';
    retryAfterMs = error instanceof CalendarFailure ? error.retryAfterMs : 0;
  }
  await ctx.runMutation(finishRef, { ...attempt, result, retryAfterMs });
}
