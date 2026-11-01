import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { readState, writeState } from './storage';
import type { AccountNameProfile } from './account-name';

type LocalProfile = AccountNameProfile;
const EMPTY_PROFILE: LocalProfile = { version: 1, displayName: '' };
const ProfileContext = createContext<{
  profile: LocalProfile;
  error: string;
  saveName: (name: string, pendingSocialName?: LocalProfile['pendingSocialName']) => Promise<void>;
  clearProfile: () => Promise<void>;
} | null>(null);

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void readState<LocalProfile>('profile')
      .then((saved) => {
        if (!active || saved == null) return;
        if (
          saved.version !== 1 ||
          typeof saved.displayName !== 'string' ||
          saved.displayName.length > 40
        ) {
          throw new Error('Invalid profile');
        }
        setProfile(saved);
      })
      .catch(() => {
        if (active) setError('Your profile couldn’t be loaded. Try saving your name again.');
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const saveName = useCallback(
    async (value: string, pendingSocialName?: LocalProfile['pendingSocialName']) => {
      const displayName = value.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (!displayName || displayName.length > 40)
        throw new Error('Use a name of 1–40 characters.');
      const next: LocalProfile = {
        version: 1,
        displayName,
        ...(pendingSocialName ? { pendingSocialName } : {}),
      };
      const write = writes.current.catch(() => {}).then(() => writeState('profile', next));
      writes.current = write;
      try {
        await write;
      } catch {
        throw new Error('Your name couldn’t be saved. Try again.');
      }
      setProfile(next);
      setError('');
    },
    [],
  );
  const clearProfile = useCallback(async () => {
    const write = writes.current.catch(() => {}).then(() => writeState('profile', EMPTY_PROFILE));
    writes.current = write;
    await write;
    setProfile(EMPTY_PROFILE);
    setError('');
  }, []);
  const value = useMemo(
    () => ({ profile, error, saveName, clearProfile }),
    [profile, error, saveName, clearProfile],
  );
  return <ProfileContext.Provider value={value}>{ready ? children : null}</ProfileContext.Provider>;
}

export function useProfile() {
  const value = useContext(ProfileContext);
  if (!value) throw new Error('useProfile must be used inside ProfileProvider');
  return value;
}
