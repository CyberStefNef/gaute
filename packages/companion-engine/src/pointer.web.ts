import type { ViewInstance } from 'react-native';
import { useCallback, useRef, type Ref } from 'react';
import { attachPointerDrag, type PointerDragCallbacks } from './web';

export function usePointerDrag(
  enabled: boolean,
  callbacks: PointerDragCallbacks,
): Ref<ViewInstance> | undefined {
  const dispose = useRef<(() => void) | undefined>(undefined);
  return useCallback(
    (node: ViewInstance | null) => {
      dispose.current?.();
      dispose.current =
        node && enabled ? attachPointerDrag(node as unknown as HTMLElement, callbacks) : undefined;
    },
    [enabled, callbacks],
  );
}
