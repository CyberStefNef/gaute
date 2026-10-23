import { memo, useEffect, useState, type ComponentProps } from 'react';
import { GauteSprite } from './gaute-map-avatar';

/** Sprite ticks must not rerender the companion's gestures and physics worklets. */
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
  const [tick, setTick] = useState({ sequence: animationId, frame: 0 });
  useEffect(() => {
    if (!animate) return;
    let frame = 0;
    const timer = setInterval(() => {
      frame = loop ? (frame + 1) % 8 : Math.min(frame + 1, 7);
      setTick({ sequence: animationId, frame });
      if (!loop && frame === 7) clearInterval(timer);
    }, 110);
    return () => clearInterval(timer);
  }, [animationId, animate, loop]);
  return (
    <GauteSprite {...sprite} frame={animate && tick.sequence === animationId ? tick.frame : 0} />
  );
});
