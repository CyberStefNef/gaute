export type ScrollActivity = { owner: string; until: number };

export type ScrollGesture = {
  distance: number;
  velocity: number;
  age: number;
  quiet: number;
  direction: number;
  generation: number;
};
export const idleScrollGesture: ScrollGesture = {
  distance: 0,
  velocity: 0,
  age: 0,
  quiet: 220,
  direction: 0,
  generation: 0,
};

/** Smooth batched native offsets; a brief spike is not a sustained fast swipe. */
export function stepScrollGesture(
  previous: ScrollGesture,
  delta: number,
  dt: number,
  active: boolean,
): ScrollGesture {
  'worklet';
  if (!active) return { ...idleScrollGesture, generation: previous.generation };
  const moving = Math.abs(delta) >= 0.5;
  const direction = moving ? Math.sign(delta) : previous.direction;
  const fresh = moving && (previous.quiet >= 220 || direction !== previous.direction);
  const base = fresh ? idleScrollGesture : previous;
  const elapsed = Math.max(1, dt);
  const blend = 1 - Math.exp(-elapsed / 80);
  return {
    distance: base.distance + (moving ? Math.abs(delta) : 0),
    velocity: base.velocity + ((delta / elapsed) * 1000 - base.velocity) * blend,
    age: base.age + elapsed,
    quiet: moving ? 0 : base.quiet + elapsed,
    direction,
    generation: previous.generation + Number(fresh),
  };
}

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
  writeOffset = true,
) {
  const begin = () => activity.set(armUserScroll(owner, now()));
  const recordOffset = (y: number) => {
    if (writeOffset) offset.set(y);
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
