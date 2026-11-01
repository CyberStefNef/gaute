'use node';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import type { CalendarSync } from './calendarSync';
import { GOOGLE_CALENDAR_SCOPE } from '../server/calendar/google';
import { openCalendarCredential, sealCalendarCredential } from '../server/calendar/credentials';

// Called only after the authenticated calendar consent service has
// verified its state/owner, offline grant and dedicated app-created destination.
// This is NOT an OAuth callback or a public way to submit a person's identifier.
export const installGoogleGrant = internalAction({
  args: {
    ownerId: v.string(),
    calendarId: v.string(),
    credential: v.string(),
    scope: v.string(),
    connectionId: v.optional(v.id('calendarConnections')),
  },
  handler: async (ctx, input) => {
    if (process.env.GAUTE_CALENDAR_SYNC_ENABLED !== '1')
      throw Error('Calendar synchronization is disabled.');
    if (input.scope.trim() !== GOOGLE_CALENDAR_SCOPE)
      throw Error('Unexpected calendar authorization scope.');
    // The trusted server consent callback seals the refresh token before the
    // function call, so reusable plaintext is never a Convex function argument.
    const binding = `google:${input.ownerId}:${input.calendarId}`;
    const credential = sealCalendarCredential(
      openCalendarCredential(input.credential, binding),
      binding,
    );
    return ctx.runMutation(
      makeFunctionReference<'mutation', Parameters<CalendarSync['register']>[0]>(
        'calendarSync:register',
      ),
      {
        ownerId: input.ownerId,
        provider: 'google',
        calendarId: input.calendarId,
        credential,
        ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      },
    );
  },
});
