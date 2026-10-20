import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval('Recover interrupted push deliveries', { minutes: 5 }, internal.push.recover, {});
crons.interval('Expire resolved content reports', { hours: 24 }, internal.moderation.expire, {});
export default crons;
