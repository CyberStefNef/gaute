'use node';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { deliverCalendar } from './calendarWorker';
import { CalendarFailure } from '../server/calendar/model';
import { authenticatedGoogleCalendar } from '../server/calendar/google';
import { openCalendarCredential, sealCalendarCredential } from '../server/calendar/credentials';

export const deliver = internalAction({
  args: { id: v.id('calendarEntries') },
  handler: (ctx, { id }) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    return deliverCalendar(ctx, id, async (claim) => {
      const { connection } = claim;
      // Apple is deliberately unavailable until its approved scopes/protocol and
      // backend use are established. It will use this same worker when supported.
      if (connection.provider !== 'google') throw new CalendarFailure('unavailable');
      const binding = `google:${connection.credentialOwnerId}:${connection.calendarId}`;
      let refreshToken: string;
      try {
        refreshToken = openCalendarCredential(connection.credential, binding);
      } catch {
        throw new CalendarFailure('unavailable');
      }
      let storedCredential = connection.credential;
      return authenticatedGoogleCalendar({
        calendarId: connection.calendarId,
        refreshToken,
        persistRefreshToken: async (token) => {
          const credential = sealCalendarCredential(token, binding);
          await ctx.runMutation(
            makeFunctionReference<
              'mutation',
              {
                connectionId: Id<'calendarConnections'>;
                generation: number;
                expectedCredential: string;
                credential: string;
              }
            >('calendarSync:rotateCredential'),
            {
              connectionId: connection.id,
              generation: claim.generation,
              expectedCredential: storedCredential,
              credential,
            },
          );
          storedCredential = credential;
        },
      });
    });
  },
});
