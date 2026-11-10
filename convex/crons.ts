import { cronJobs, makeFunctionReference } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval(
  'Recover interrupted personal data deletion',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('personalDeletion:recover'),
  {},
);
crons.interval(
  'Recover linked group night expiry',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('groupPrivacy:expire'),
  {},
);
crons.interval(
  'Expire resolved person safety reports',
  { hours: 24 },
  makeFunctionReference<'mutation'>('socialSafety:expire'),
  {},
);
crons.interval(
  'Recover interrupted calendar grant revocation',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('calendarConsent:recoverRevocations'),
  {},
);
crons.interval(
  'Deliver current authorized event reminders',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('events:remind'),
  {},
);
crons.interval(
  'Expire social presence and night-limited Ghost mode',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('social:expire'),
  {},
);
crons.interval('Recover interrupted push deliveries', { minutes: 5 }, internal.push.recover, {});
crons.interval('Expire resolved content reports', { hours: 24 }, internal.moderation.expire, {});
crons.interval(
  'Recover and reconcile managed calendar entries',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('calendarSync:recover'),
  {},
);
crons.interval(
  'Expire identity pairings and reconcile devices',
  { hours: 1 },
  makeFunctionReference<'mutation'>('identity:cleanup'),
  {},
);
crons.interval(
  'Recover interrupted identity merges',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('identityMerge:recover'),
  {},
);
crons.interval(
  'Rebuild delayed all-time community discovery and retire private staging',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('community:build'),
  {},
);
crons.interval(
  'Recover current authorized social notifications',
  { minutes: 1 },
  makeFunctionReference<'mutation'>('socialNotifications:recover'),
  {},
);
crons.interval(
  'Apply published abandoned-guest retention policy',
  { hours: 24 },
  makeFunctionReference<'mutation'>('retention:sweep'),
  {},
);
crons.interval(
  'Erase expired unresolved moderation evidence',
  { hours: 24 },
  makeFunctionReference<'mutation'>('retention:expireEvidence'),
  {},
);
crons.interval(
  'Expire old invitation and privacy audit records',
  { hours: 1 },
  makeFunctionReference<'mutation'>('retention:expireTransient'),
  {},
);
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
crons.interval('Delete finished and idle group games', { minutes: 15 }, internal.games.sweep, {});
crons.interval(
  'Import the signed games catalogue from GitHub',
  { minutes: 10 },
  makeFunctionReference<'action'>('gameCatalogue:sync'),
  {},
);
crons.interval(
  'Close group evenings at their morning boundary',
  { minutes: 1 },
  internal.groups.recoverEvenings,
  {},
);
export default crons;
