import { useEffect } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { armUserScroll, type ScrollActivity } from './scroll-activity';

/** Passive input observers distinguish actual input from DOM offset restoration. */
export function useScrollInput(activity: SharedValue<ScrollActivity>, owner: string) {
  useEffect(() => {
    const input = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest<HTMLElement>('[data-companion-scope]')?.dataset.companionScope === owner
      )
        activity.set(armUserScroll(owner));
    };
    document.addEventListener('wheel', input, { passive: true, capture: true });
    document.addEventListener('touchmove', input, { passive: true, capture: true });
    document.addEventListener('keydown', input, { capture: true });
    return () => {
      document.removeEventListener('wheel', input, true);
      document.removeEventListener('touchmove', input, true);
      document.removeEventListener('keydown', input, true);
    };
  }, [activity, owner]);
}
