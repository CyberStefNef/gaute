import type { SharedValue } from 'react-native-reanimated';
import type { ScrollActivity } from './scroll-activity';

// Native drag/momentum callbacks arm activity on the UI runtime.
export function useScrollInput(_activity: SharedValue<ScrollActivity>, _owner: string) {}
