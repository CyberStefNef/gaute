import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';

const GamePresentation = createContext(false);
const ClaimGamePresentation = createContext<() => () => void>(() => () => {});

/** Only a focused game owns the app chrome; retained stack screens release it. */
export function GamePresentationProvider({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<symbol>();
  const claim = useCallback(() => {
    const token = Symbol();
    setOwner(token);
    return () => setOwner((current) => (current === token ? undefined : current));
  }, []);
  return (
    <ClaimGamePresentation.Provider value={claim}>
      <GamePresentation.Provider value={owner !== undefined}>{children}</GamePresentation.Provider>
    </ClaimGamePresentation.Provider>
  );
}

export function useGamePresentation(enabled: boolean) {
  const claim = useContext(ClaimGamePresentation);
  useFocusEffect(useCallback(() => (enabled ? claim() : undefined), [enabled, claim]));
}

export function AppChrome({ children }: { children: ReactNode }) {
  return useContext(GamePresentation) ? null : children;
}
