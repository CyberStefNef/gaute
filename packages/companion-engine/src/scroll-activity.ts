export type ScrollActivity = { owner: string; until: number };

type Value<T> = { get(): T; set(value: T): void };

/** Observing a scroll view does not mean standing on its content. Zero is detached. */
export function scrollAttachmentShift(
  attached: number,
  binding: number,
  offset: number,
  baseline: number,
) {
  'worklet';
  return attached !== 0 && attached === binding ? offset - baseline : 0;
}

/** Standard RN callbacks also work when a list wraps its native scroll view. */
export function createScrollHandlers(
  owner: string,
  offset: Value<number>,
  activity: Value<ScrollActivity>,
  now = Date.now,
) {
  const begin = () => activity.set(armUserScroll(owner, now()));
  const recordOffset = (y: number) => {
    offset.set(y);
    if (isUserScroll(activity.get(), owner, now())) begin();
  };
  return {
    begin,
    recordOffset,
    onScroll: (event: { nativeEvent: { contentOffset: { y: number } } }) =>
      recordOffset(event.nativeEvent.contentOffset.y),
  };
}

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
