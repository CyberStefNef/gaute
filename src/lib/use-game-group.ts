import { useShallow } from 'zustand/react/shallow';
import { useSocial } from './social-context';
import { useStore } from './store';

/**
 * Tonight's group, when this member can play games in it: the backend and the
 * group proof that game actions need. `proof` is null outside a playable group.
 */
export function useGameGroup() {
  const { backend } = useSocial();
  const s = useStore(
    useShallow((state) => ({
      shared: state.shared,
      readonly: state.readonly,
      groupClosed: state.groupClosed,
      leftTonight: state.leftTonight,
      groupUnavailable: state.groupUnavailable,
      currentGroupProof: state.currentGroupProof,
    })),
  );
  const inGroup =
    s.shared && !s.readonly && !s.groupClosed && !s.leftTonight && !s.groupUnavailable;
  let proof: { token: string; memberToken: string } | null = null;
  if (inGroup)
    try {
      proof = s.currentGroupProof();
    } catch {
      proof = null;
    }
  return { backend, proof };
}
