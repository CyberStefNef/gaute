export type ScrollActivity = { owner: string; until: number };

export function armUserScroll(owner: string, now = Date.now()): ScrollActivity {
  'worklet';
  return { owner, until: now + 350 };
}

/** Restored offsets and layout changes are not scroll gestures. */
export function isUserScroll(
  activity: ScrollActivity | undefined,
  owner: string,
  now = Date.now(),
) {
  'worklet';
  return !!activity && activity.owner === owner && activity.until >= now;
}
