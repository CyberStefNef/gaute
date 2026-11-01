import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { GautePresence } from './gaute-presence';
import { CompanionWorldProvider } from '@gaute/companion-engine/react-native';

const Context = createContext<GautePresence | null>(null);
export function GauteProvider({ children }: { children: ReactNode }) {
  const [presence] = useState(() => new GautePresence());
  useEffect(() => {
    const release = presence.behavior.retain();
    return () => {
      presence.cancelDeferred();
      release();
    };
  }, [presence]);
  return (
    <Context.Provider value={presence}>
      <CompanionWorldProvider registry={presence.world}>{children}</CompanionWorldProvider>
    </Context.Provider>
  );
}
export function useGaute() {
  const presence = useContext(Context);
  if (!presence) throw new Error('GauteProvider is missing');
  return presence;
}
export function useGauteMapVisible() {
  const presence = useGaute();
  return useSyncExternalStore(presence.subscribe, presence.mapVisible, presence.mapVisible);
}

/** Native marker layout can lag its first frame; retry only during a map handoff. */
export function useGauteMapArrival(hasFrame: boolean) {
  const presence = useGaute();
  const pending = useSyncExternalStore(
    presence.subscribe,
    () => presence.getSnapshot().flight?.to === 'map' && !presence.getSnapshot().arrival,
    () => false,
  );
  useEffect(() => {
    if (!pending || !hasFrame) return;
    presence.captureArrival();
    const timer = setInterval(() => presence.captureArrival(), 80);
    return () => clearInterval(timer);
  }, [pending, hasFrame, presence]);
}
