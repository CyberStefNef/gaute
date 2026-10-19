import type { ViewInstance } from 'react-native';
import type { Ref } from 'react';
import type { PointerDragCallbacks } from './web';

export function usePointerDrag(
  _enabled: boolean,
  _callbacks: PointerDragCallbacks,
): Ref<ViewInstance> | undefined {
  return undefined;
}
