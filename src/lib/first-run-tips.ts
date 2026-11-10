/** One-time orientation tips, shown in order on the first launch of a primary tab. */
export const FIRST_RUN_TIPS_KEY = 'firstRunTipsVersion';
export const FIRST_RUN_TIPS_VERSION = 1;

export const FIRST_RUN_TIPS = [
  {
    title: 'Find your way around',
    body: 'Explore finds bars on the map, Prices compares them, Tonight is your plan for the evening and Friends shows who is out.',
  },
  {
    title: 'Inbox',
    body: 'Invitations and updates from friends and your group arrive in the Inbox at the top of every tab.',
  },
  {
    title: 'Ghost',
    body: 'Ghost hides what you share with friends. Tap it to turn it on or off.',
  },
] as const;

/** The tips are only offered on the four primary tabs, never over a detail screen or sheet. */
export function showsFirstRunTips(path: string): boolean {
  return ['/explore', '/prices', '/tonight', '/friends'].includes(path);
}

/** Whether the saved marker means the tips were already seen. */
export function firstRunTipsSeen(saved: unknown): boolean {
  return typeof saved === 'number' && saved >= FIRST_RUN_TIPS_VERSION;
}
