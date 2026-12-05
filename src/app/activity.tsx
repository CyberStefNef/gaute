import { useCallback } from 'react';
import { router, useFocusEffect } from 'expo-router';

/** Activity is a section of Community now; old links land there. */
export default function Activity() {
  useFocusEffect(
    useCallback(() => {
      router.replace('/community?section=activity');
    }, []),
  );
  return null;
}
