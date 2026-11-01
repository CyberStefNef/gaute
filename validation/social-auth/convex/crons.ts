import { cronJobs, makeFunctionReference } from 'convex/server';

const crons = cronJobs();
// Accelerated recovery for the disposable proof, not production polling policy.
crons.interval(
  'Recover interrupted calendar proof jobs',
  { seconds: 2 },
  makeFunctionReference<'mutation'>('calendarSync:recover'),
  {},
);
export default crons;
