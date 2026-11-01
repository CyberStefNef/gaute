import { useCallback } from 'react';
import { router, useFocusEffect } from 'expo-router';
export default function Index() {
  useFocusEffect(
    useCallback(() => {
      // The root stack anchors (tabs) beneath this route. Reuse it rather than
      // replacing index with a second tab navigator above the anchor.
      router.dismissTo('/explore');
    }, []),
  );
  return null;
}
