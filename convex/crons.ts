import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval('Recover interrupted push deliveries', { minutes: 5 }, internal.push.recover, {});
export default crons;
