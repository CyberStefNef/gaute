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
  const [error, setError] = useState('');
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);
  const clearing = useRef(false);
  useEffect(() => {
    let active = true;
    const request = revision.current;
    void readState<LocalProfile>('profile')
      .then((saved) => {
        if (!active || request !== revision.current || saved == null) return;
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
        if (active && request === revision.current)
          setError('Your profile couldn’t be loaded. Try saving your name again.');
      });
    return () => {
      active = false;
    };
  }, []);
  const saveName = useCallback(
    async (value: string, pendingSocialName?: LocalProfile['pendingSocialName']) => {
      if (clearing.current) throw new Error('Profile deletion is in progress. Try again.');
      const displayName = value.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (!displayName || displayName.length > 40)
        throw new Error('Use a name of 1–40 characters.');
      const next: LocalProfile = {
        version: 1,
        displayName,
        ...(pendingSocialName ? { pendingSocialName } : {}),
      };
      revision.current++;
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
    if (clearing.current) throw new Error('Profile deletion is in progress. Try again.');
    clearing.current = true;
    revision.current++;
    try {
      const write = writes.current.catch(() => {}).then(() => writeState('profile', EMPTY_PROFILE));
      writes.current = write;
      await write;
      setProfile(EMPTY_PROFILE);
      setError('');
    } finally {
      clearing.current = false;
    }
  }, []);
  const value = useMemo(
    () => ({ profile, error, saveName, clearProfile }),
    [profile, error, saveName, clearProfile],
  );
  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile() {
  const value = useContext(ProfileContext);
  if (!value) throw new Error('useProfile must be used inside ProfileProvider');
  return value;
}
