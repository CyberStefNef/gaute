import { useShallow } from 'zustand/react/shallow';
import { BACKEND_URL } from './backend-url';
import { favoritePlaces } from './favorite-places';
import { reconcileMergedLocalState } from './reconcile-merged-local-state';
import { useStore } from './store';
import { useProfile } from './profile';
import { restoredAccountName } from './account-name';
import { useAppTheme } from './appearance';
import { useTranslation } from './language';
import { useSocial } from './social-context';
import { readState, writeState } from './storage';
import { readIdentityArchive } from './identity-local-state';
import { encodePrivateSync, validatePrivateSync } from './private-sync-state';
const origin = BACKEND_URL;
export function useIdentityRestoration() {
  const store = useStore(
      useShallow((state) => ({
        flushSettings: state.flushSettings,
        importGroupAccess: state.importGroupAccess,
        replaceFavorites: state.replaceFavorites,
        replacePrivatePlan: state.replacePrivatePlan,
        restoreIdentity: state.restoreIdentity,
        setCity: state.setCity,
        setShowRestrictedVenues: state.setShowRestrictedVenues,
      })),
    ),
    profile = useProfile(),
    appearance = useAppTheme(),
    language = useTranslation(),
    social = useSocial();
  return async (personId: string, displayName: string) => {
    const runtime = social.identityRuntime();
    await social.finishIdentityTransition(personId, async () => {
      const archive = await readIdentityArchive(origin, personId, { readState, writeState });
      await store.restoreIdentity(origin, personId);
      await store.importGroupAccess(await runtime.restoredGroupAccess());
      const transition = await runtime.pendingIdentityTransition();
      const merging = transition?.kind === 'merge';
      const replaceFromCloud = !archive.exists || merging;
      const cloud = replaceFromCloud ? await runtime.restoredPrivateState() : null;
      const data = cloud?.data ? await validatePrivateSync(cloud.data) : null;
      const settings = (
        await validatePrivateSync({
          version: 1,
          plan: [],
          audience: 'private',
          // A merged plan comes from the server, but the target's archived
          // preferences include unsynced choices promised by merge confirmation.
          settings: (archive.settings &&
            (!replaceFromCloud || merging) && {
              ...archive.settings,
              showRestrictedVenues: merging
                ? archive.settings.showRestrictedVenues &&
                  (data?.settings.showRestrictedVenues ?? false)
                : archive.settings.showRestrictedVenues,
            }) ||
            data?.settings || {
              appearance: 'system',
              language: 'system',
              city: 'oslo',
              showRestrictedVenues: false,
            },
        })
      ).settings;
      if (replaceFromCloud && data) {
        await store.replacePrivatePlan(data.plan);
        await store.replaceFavorites(data.favorites ?? []);
      }
      // completeIdentityTransition already owns the origin lock. Ordinary edits
      // would queue behind that lock and escape both the flush and owner fence.
      appearance.setPreference(settings.appearance, true);
      language.setPreference(settings.language, true);
      store.setCity(settings.city, true);
      store.setShowRestrictedVenues(settings.showRestrictedVenues, true);
      const results = await Promise.allSettled([
        store.flushSettings(),
        appearance.flushPreference(),
        language.flushPreference(),
      ]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
      // Flushes must verify storage, and the transition also checks the complete
      // installed settings before it can acknowledge a cloud baseline or owner.
      for (const [key, expected] of Object.entries({
        appearance: settings.appearance,
        language: settings.language,
        city: settings.city,
        'show-restricted-venues': settings.showRestrictedVenues,
      })) {
        if ((await readState(key)) !== expected)
          throw Error('Restored settings could not be verified. Retry the saved transition.');
      }
      const visitKey = `socialIdentity:${new URL(origin).origin}:visits:${personId}`;
      const existingJournal = await readState<Record<string, unknown>>(visitKey);
      if (merging || (data && (replaceFromCloud || !existingJournal))) {
        await verified(visitKey, {
          ...(existingJournal ?? { version: 1, revision: 0, entries: [], pending: [] }),
          audiencePreference: merging ? 'private' : data!.audience,
        });
      }
      const syncKey = `privateSync:${new URL(origin).origin}:${personId}`;
      if (replaceFromCloud && data && cloud) {
        const prior = await readState<{ conflict?: boolean }>(syncKey);
        await verified(syncKey, {
          version: 1,
          enabled: true,
          revision: cloud.revision,
          baseline: encodePrivateSync(data),
          // A retried transition can follow archive migration. Installing its
          // baseline cannot acknowledge a review that the user never resolved.
          ...(prior?.conflict ? { conflict: true } : {}),
        });
      }
      await reconcileMergedLocalState(runtime, origin, personId);
      if (transition?.kind === 'merge') {
        for (const source of (await runtime.mergedIdentityOrigins()).origins) {
          const key = `identityLocal:${new URL(origin).origin}:${source.id}`;
          const data = await readState<{ favorites?: string[]; favoritesMergedAt?: number }>(key);
          if (
            !data ||
            (data.favoritesMergedAt !== undefined &&
              data.favoritesMergedAt !== transition.createdAt)
          )
            continue;
          const current = favoritePlaces(await readState('favoritePlaces'));
          await store.replaceFavorites(
            favoritePlaces([...current, ...favoritePlaces(data.favorites)]),
          );
          await verified(key, { ...data, favoritesMergedAt: transition.createdAt });
        }
      }
      const restoredName = restoredAccountName(origin, personId, displayName, archive.profile);
      if (restoredName) {
        await profile.saveName(restoredName.displayName, restoredName.pendingSocialName);
        const installed = await readState('profile');
        if (JSON.stringify(installed) !== JSON.stringify(restoredName))
          throw Error('Restored identity state could not be verified. Retry the saved transition.');
      } else await profile.clearProfile();
    });
  };
}
async function verified(key: string, value: unknown) {
  await writeState(key, value);
  if (JSON.stringify(await readState(key)) !== JSON.stringify(value))
    throw Error('Restored identity state could not be verified. Retry the saved transition.');
}
