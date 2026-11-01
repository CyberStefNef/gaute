import { useShallow } from 'zustand/react/shallow';
import { BACKEND_URL } from './backend-url';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useProfile } from './profile';
import { useSocial, useSocialQuery } from './social-context';
import { useStore } from './store';
import { readState } from './storage';
import { identityStorageLock } from './identity-storage-lock';
import { privateLocalLock } from './private-local-edits';
import { coordinatePrivateLocalSystem } from './private-local-coordination';
import {
  accountNameView,
  readAccountName,
  saveAccountName,
  NAME_OWNER_CHANGED,
  type AccountNameSnapshot,
} from './account-name';

const origin = new URL(BACKEND_URL).origin;

export function useAccountName() {
  const social = useSocial();
  const me = useSocialQuery(api.people.me, {});
  const { profile, saveName, error: profileError } = useProfile();
  const store = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      memberName: state.memberName,
      readonly: state.readonly,
      renameMember: state.renameMember,
      shareUrl: state.shareUrl,
      shared: state.shared,
    })),
  );
  const selected = social.state?.status === 'active' ? social.state.personId : null;
  const [local, setLocal] = useState<AccountNameSnapshot>();
  const [error, setError] = useState('');
  const scope = {
    backend: social.backend,
    selected,
    transition: social.transition,
    groupKey: store.shared && !store.readonly ? `${store.shareUrl}:${store.currentMemberId}` : null,
  };
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
  });
  useEffect(() => {
    let alive = true;
    let generation = 0;
    const refresh = () => {
      const attempt = ++generation;
      void identityStorageLock(privateLocalLock(origin), () =>
        readAccountName(origin, { read: readState }),
      )
        .then((value) => {
          if (!alive || generation !== attempt) return;
          setLocal(value);
          setError('');
        })
        .catch((failure: unknown) => {
          if (!alive || generation !== attempt) return;
          setLocal(undefined);
          setError(
            failure instanceof Error
              ? failure.message
              : 'Your profile couldn’t be loaded. Try saving your name again.',
          );
        });
    };
    refresh();
    const changed = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === 'pils:profile' ||
        event.key === `pils:socialIdentity:${origin}` ||
        event.key === `pils:identityTransition:${origin}` ||
        event.key === `pils:socialDeletion:${origin}`
      )
        refresh();
    };
    // Native can define window without the browser's storage-event methods.
    const storageWindow =
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      typeof window.removeEventListener === 'function'
        ? window
        : null;
    storageWindow?.addEventListener('storage', changed);
    return () => {
      alive = false;
      storageWindow?.removeEventListener('storage', changed);
    };
  }, [profile, social.backend, selected, social.transition]);
  // An unavailable connection still has a selected durable owner. The local
  // snapshot is read under the transition lock rather than borrowed from React's
  // potentially preceding-owner profile value.
  const owner = selected ?? local?.owner ?? null;
  const live = me.data?.id === selected ? me.data : undefined;
  const online = !!social.backend && !me.error;
  const view = accountNameView(local, owner, live, online, origin);
  const blocked =
    !!social.transition ||
    social.state?.status === 'recovery-required' ||
    (social.enabled && (social.state === null || social.busy));
  const ready = !blocked && (online ? !!live : !!local);
  const save = useCallback(
    async (name: string) => {
      if (!ready) throw Error(error || 'Your profile is still connecting. Try again shortly.');
      const group = store.shared && !store.readonly ? store : undefined;
      const captured = {
        backend: social.backend,
        selected,
        transition: social.transition,
        groupKey: group ? `${group.shareUrl}:${group.currentMemberId}` : null,
      };
      return saveAccountName(name, owner, origin, social.enabled, {
        read: readState,
        coordinate: coordinatePrivateLocalSystem,
        assertCurrent: () => {
          const latest = current.current;
          if (
            latest.backend !== captured.backend ||
            latest.selected !== captured.selected ||
            latest.transition !== captured.transition ||
            latest.transition
          )
            throw Error(NAME_OWNER_CHANGED);
          if (latest.groupKey !== captured.groupKey)
            throw Error('The active group changed. Try saving your name again.');
        },
        saveLocal: saveName,
        saveSocial:
          social.backend && live
            ? async (displayName, expectedPersonId) => {
                await social.backend!.mutation(api.people.setName, {
                  displayName,
                  _expectedPersonId: expectedPersonId as Id<'people'>,
                });
              }
            : undefined,
        renameGroup: group ? (displayName) => group.renameMember(displayName) : undefined,
      });
    },
    [
      ready,
      error,
      store,
      owner,
      selected,
      social.enabled,
      social.backend,
      social.transition,
      live,
      saveName,
    ],
  );
  return {
    ...view,
    owner,
    ready,
    saveName: save,
    error:
      error ||
      profileError ||
      (social.state?.status === 'recovery-required'
        ? 'Restore access to continue. Your local plans are saved.'
        : ''),
    needsGroupUpdate: store.shared && !store.readonly && store.memberName !== view.displayName,
  };
}
