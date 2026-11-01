import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** GPU symbols have no individual accessibility nodes; retain view buttons for readers. */
export function useMapScreenReader() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', (value) => {
      changed = true;
      setEnabled(value);
    });
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => {
        if (active && !changed) setEnabled(value);
      })
      .catch(() => {
        if (active && !changed) setEnabled(true);
      });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}
