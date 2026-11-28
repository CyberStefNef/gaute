import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

const subscribe = (onChange: () => void) => {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
};
// React Native Web reports a hidden page as background. iOS reports `unknown`
// until its first transition, while the app is starting in the foreground.
const active = () => {
  const state = AppState.currentState;
  return state == null || state === 'unknown' || state === 'active';
};

/** Whether someone can see the app: it is in the foreground, or its web page is visible. */
export function useAppActive() {
  return useSyncExternalStore(subscribe, active, active);
}
