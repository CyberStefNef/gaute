import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval('Recover interrupted push deliveries', { minutes: 5 }, internal.push.recover, {});
crons.interval('Expire resolved content reports', { hours: 24 }, internal.moderation.expire, {});
crons.interval(
  'Expire abandoned group preparations',
  { hours: 1 },
  internal.groups.expireCreations,
  {},
);
crons.interval(
  'Resume interrupted group deletions',
  { minutes: 5 },
  internal.groups.recoverDeletions,
  {},
);
export default crons;
