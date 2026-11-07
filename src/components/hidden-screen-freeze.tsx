import React, {
  Suspense,
  use,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Platform, View, type LayoutChangeEvent } from 'react-native';
import { useIsFocused } from 'expo-router';

/**
 * Pause a subtree while the web stack hides its screen.
 *
 * On web, a pushed stack screen (Account, Manage friends, a venue) sets
 * `display: none` on the tab screens below it. Virtualized lists then measure a
 * zero-height viewport and zero-height rows, so FlashList keeps engaging more
 * rows until the whole catalogue is mounted. Suspending the subtree keeps its
 * state and DOM, but stops renders, layout effects and size observers until the
 * screen is shown again.
 *
 * Focus changes in the same commit that hides the screen, so the layout effect
 * below freezes before the browser reports the new size. A transparent sheet
 * also blurs the screen but keeps it visible, so the DOM decides, not focus.
 * Native stacks keep covered screens laid out, so native renders children as is.
 */
export function HiddenScreenFreeze({ children }: { children: ReactNode }) {
  if (Platform.OS !== 'web') return children;
  return <WebHiddenScreenFreeze>{children}</WebHiddenScreenFreeze>;
}

function hiddenInDocument(node: unknown) {
  const element = node as { getClientRects?: () => { length: number } } | null;
  return !!element?.getClientRects && element.getClientRects().length === 0;
}

function WebHiddenScreenFreeze({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  const container = useRef<React.ComponentRef<typeof View>>(null);
  const [frozen, setFrozen] = useState(false);
  useLayoutEffect(() => {
    setFrozen(!focused && hiddenInDocument(container.current));
  }, [focused]);
  // Backstop for visibility changes without a focus change, such as replacing a
  // transparent sheet with an opaque screen.
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      const hidden = width === 0 && height === 0 && hiddenInDocument(container.current);
      if (!hidden || !focused) setFrozen(hidden);
    },
    [focused],
  );
  return (
    <View ref={container} style={{ flex: 1, minHeight: 0 }} onLayout={onLayout}>
      <Suspense fallback={null}>
        <Suspender frozen={frozen}>{children}</Suspender>
      </Suspense>
    </View>
  );
}

// Suspending on a promise that never settles keeps the last committed children
// in place, hidden, without rendering their updates. Unfreezing re-renders
// Suspender without suspending, which reveals the children with their latest state.
const forever = new Promise<never>(() => {});
function Suspender({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  if (frozen) use(forever);
  return children;
}
