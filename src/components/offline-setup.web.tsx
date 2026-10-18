import { useEffect } from 'react';

export function OfflineSetup() {
  useEffect(() => {
    // sw.js is generated for web builds, not served by Expo's dev server.
    if (__DEV__ || !window.isSecureContext || !('serviceWorker' in navigator)) return;
    const register = () => {
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((error) => {
        console.warn('Offline setup is unavailable:', error.message);
      });
    };
    // The app can mount before or after load, including after restoring a tab.
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);
  return null;
}
