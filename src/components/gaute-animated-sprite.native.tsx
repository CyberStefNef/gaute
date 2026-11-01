import { memo, useEffect, type ComponentProps } from 'react';
import {
  cancelAnimation,
  Easing,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { GauteSprite } from './gaute-map-avatar';

/** Native sprite playback never schedules a JS timer, state update or RN callback. */
export const GauteAnimatedSprite = memo(function GauteAnimatedSprite({
  animationId,
  animate,
  loop,
  ...sprite
}: Omit<ComponentProps<typeof GauteSprite>, 'frame'> & {
  animationId: number;
  animate: boolean;
  loop: boolean;
}) {
  const clock = useSharedValue(0);
  const sequence = useSharedValue(animationId);
  const frame = useDerivedValue(() =>
    animate && sequence.value === animationId ? Math.min(7, Math.floor(clock.value)) : 0,
  );
  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      cancelAnimation(clock);
      clock.set(0);
      sequence.set(animationId);
      if (animate)
        clock.set(
          loop
            ? withRepeat(withTiming(8, { duration: 880, easing: Easing.linear }), -1, false)
            : withTiming(7, { duration: 770, easing: Easing.linear }),
        );
    });
    return () => {
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(clock);
      });
    };
  }, [animationId, animate, loop, clock, sequence]);
  return <GauteSprite {...sprite} frame={frame} />;
});
