'use node';
import { v } from 'convex/values';
import { internalAction } from './functions';
import { deliverCalendar } from '../../../convex/calendarWorker';
import { testProvider } from './calendarProvider';

export const deliver = internalAction({
  args: { id: v.id('calendarEntries') },
  handler: (ctx, { id }) => deliverCalendar(ctx, id, async () => testProvider()),
});
