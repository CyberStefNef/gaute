import { useFavoritePlaces } from './use-favorite-places';
import type { IdentityGroupAccess } from './identity-group-access';
import { useProfile } from './profile';
import { useAppTheme } from './appearance';
import { useTranslation } from './language';
import type { RoundPayments } from './round-payments';
import { useLocalUsage } from './local-usage';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueOptions, catalogueQueryKey } from './catalogue-query';
import type { Catalogue, Venue, Offer, PlannedBeer } from './domain';
import { restoreState } from './restore-state';
import { readState, writeState } from './storage';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import { clientCatalogue, emptyCatalogue } from './client-catalogue';
import { PRICE_REFRESH_FAILED } from './copy';
import { CITY_IDS, cityForVenue, installCatalogueCities, isCityId, type CityId } from './cities';
import { useCitiesRevision } from './use-cities-revision';
import { PERSONAL_COUNTER, movePlannedBar, reorderPlannedBar } from './tonight';
import { publicPlannedBeer } from './public-prices';
import { SharedQueueSync, type SharedStatus, type SavedGroup } from './shared-queue';
import type {
  GroupMember,
  GroupNotification,
  GroupRatingRound,
  SavedGroupRoute,
} from './shared-protocol';
import type { RoutePlan } from './routes';
import { assertShareableRoute } from './route-privacy';
import { useVenueVisibility } from './use-venue-visibility';
import { visibleVenue } from './venue-access';
import { archiveIdentity, readIdentityArchive } from './identity-local-state';
import {
  privateLocalEdit,
  privateLocalEditAsync,
  privateLocalLock,
  flushPrivateLocalRecovery,
} from './private-local-edits';
import { identityStorageLock } from './identity-storage-lock';
import { canonicalVenueId } from './venue-id';
import {
  configurePrivateLocalStorage,
  bindPrivateLocalOwnerFromStorage,
  bindPrivateLocalOwner,
  coordinatePrivateLocalSystem,
  flushPrivateLocalEdits,
  assertPrivateLocalOwner,
} from './private-local-coordination';

configurePrivateLocalStorage({
  origin: new URL(process.env.EXPO_PUBLIC_CONVEX_URL || 'https://gaute.beer').origin,
  read: readState,
  write: writeState,
  lock: identityStorageLock,
});

type Store = {
  favoritePlaces: string[];
  favoritesReady: boolean;
  favoritesError: string;
  toggleFavorite: (id: string) => Promise<void>;
  replaceFavorites: (places: string[]) => Promise<void>;
  city: CityId;
  setCity: (city: CityId, synchronized?: boolean) => void;
  cityVenues: Venue[];
  visibleVenues: Venue[];
  showRestrictedVenues: boolean;
  setShowRestrictedVenues: (value: boolean, synchronized?: boolean) => void;
  venueVisibilityError: string;
  catalogue: Catalogue;
  plan: PlannedBeer[];
  ready: boolean;
  refreshing: boolean;
  message: string;
  refresh: () => Promise<Catalogue | undefined>;
  add: (v: Venue, o?: Offer) => boolean;
  countBeer: (id: string, delta: 1 | -1) => void;
  remainingSlots: number;
  toggle: (id: string) => void;
  remove: (id: string) => void;
  move: (id: string, delta: number) => void;
  reorderBar: (venueId: string, beforeVenueId: string | undefined, done: boolean) => void;
  moveBar: (venueId: string, delta: number) => void;
  clearDone: () => void;
  shared: boolean;
  readonly: boolean;
  viewShareUrl: string;
  createViewLink: () => Promise<string>;
  setCurrentBar: (venueId: string | null) => Promise<void>;
  paymentRounds?: RoundPayments;
  paymentsHidden: boolean;
  shareOwnPaymentDetails: () => Promise<void>;
  groupPrivacyProofs: () => Promise<{ token: string; memberToken: string }[]>;
  selectIdentityGroupAccess: (row: IdentityGroupAccess) => Promise<void>;
  resumeMergedGroupDraft: (
    saved: import('./shared-protocol').SharedSession,
    row: IdentityGroupAccess,
  ) => Promise<void>;
  groupMemberId?: string;
  groupVaultProofs: () => Promise<{ token: string; memberToken: string; adminToken?: string }[]>;
  importGroupAccess: (
    rows: {
      token: string;
      memberToken: string;
      adminToken?: string;
      memberId: string;
      memberName: string;
      groupKey: string;
    }[],
  ) => Promise<void>;
  archiveIdentity: (origin: string, personId: string) => Promise<void>;
  restoreIdentity: (
    origin: string,
    personId: string,
  ) => Promise<{ version: 1; displayName: string } | null>;
  replacePrivatePlan: (plan: PlannedBeer[]) => Promise<void>;
  privatePlan: () => Promise<PlannedBeer[]>;
  flushSettings: () => Promise<void>;
  currentGroupProof: () => { token: string; memberToken: string };
  reviewShared: () => Promise<void>;
  clearDeletedSocialData: () => Promise<void>;
  paymentRound: (action: 'start' | 'paid' | 'undo') => Promise<void>;
  journey: (
    action: 'travel' | 'arrive' | 'cancel',
    venueId?: string,
    etaMinutes?: number,
  ) => Promise<void>;
  groupTravel?: import('./shared-protocol').TravelStatus;
  onMyWay: (venueId: string | null, etaMinutes?: number) => Promise<void>;
  checkIn: (venueId: string | null) => Promise<void>;
  groupNotifications: GroupNotification[];
  notificationGroupId?: string;
  notificationsReadRevision: number;
  pushEnabled: boolean;
  enablePush: (token: string, language: string) => Promise<void>;
  disablePush: () => Promise<void>;
  comeHere: () => Promise<void>;
  readNotifications: (revision: number) => Promise<void>;
  openNotificationGroup: (groupId: string) => Promise<void>;
  groupName?: string;
  groupSaved: boolean;
  groupClosed: boolean;
  groupUnavailable: boolean;
  leftTonight: boolean;
  groupLifecycle: (
    action: 'save' | 'end' | 'start' | 'leave' | 'join',
    name?: string,
    operationId?: string,
    nextAdminMemberId?: string,
  ) => Promise<void>;
  discardEndedEveningEdits: () => Promise<void>;
  savedGroups: SavedGroup[];
  sharedStatus: SharedStatus;
  shareUrl: string;
  pendingChanges: number;
  sharedError: string;
  createShared: (name?: string) => Promise<string>;
  joinShared: (invite: string, name?: string) => Promise<void>;
  leaveShared: () => Promise<void>;
  deleteGroupIdentity: (invite: string) => Promise<void>;
  deleteAllGroupData: () => Promise<void>;
  prepareForRestart: () => Promise<void>;
  reportContent: (report: import('./shared-protocol').ContentReport) => Promise<string>;
  memberSafety: (action: 'block' | 'unblock' | 'remove-member', memberId: string) => Promise<void>;
  blockedMemberIds: string[];
  syncShared: () => Promise<void>;
  groupMembers: GroupMember[];
  groupRounds: GroupRatingRound[];
  groupCurrentVenueId?: string;
  groupCurrentVenueName?: string;
  groupCurrentRoundId?: string;
  groupAdminMemberId?: string;
  currentMemberId?: string;
  memberName: string;
  isGroupAdmin: boolean;
  renameMember: (name: string) => Promise<void>;
  startRatingRound: (venueId: string, venueName: string) => Promise<void>;
  voteRating: (roundId: string, score: number) => Promise<void>;
  revealRatingRound: (roundId: string) => Promise<void>;
  sharedRoutes: SavedGroupRoute[];
  saveRoute: (name: string, plan: RoutePlan) => Promise<{ route: SavedGroupRoute; invite: string }>;
  removeRoute: (id: string) => Promise<void>;
};
const C = createContext<Store | null>(null);
export function StoreProvider({ children }: { children: React.ReactNode }) {
  useCitiesRevision();
  const favorites = useFavoritePlaces();
  const usage = useLocalUsage();
  const { profile } = useProfile();
  const appearance = useAppTheme();
  const language = useTranslation();
  const venueVisibility = useVenueVisibility();
  const [plan, updatePlan] = useState<PlannedBeer[]>([]),
    [ready, setReady] = useState(false),
    [storageMessage, setStorageMessage] = useState('');
  const [, sharedTick] = useState(0);
  const [shared] = useState(() => new SharedQueueSync(() => {}));
  // Only user mutations project into private recovery. Group snapshots and
  // identity/hydration restores update the displayed plan independently.
  const editPlan = useCallback(
    (next: React.SetStateAction<PlannedBeer[]>) => {
      if (!ready || !planReadable.current) {
        setStorageMessage('Saved plan could not be read. Your stored plan is preserved.');
        return;
      }
      void privateLocalEditAsync(
        async (value) => {
          const edited = value?.plan ?? (typeof next === 'function' ? next(plan) : next);
          const writing = (async () => {
            await writeState('personalPlan', edited);
            if (!shared.session) await writeState('plan', edited);
            if (
              JSON.stringify(await readState('personalPlan')) !== JSON.stringify(edited) ||
              (!shared.session &&
                JSON.stringify(await readState('plan')) !== JSON.stringify(edited))
            )
              throw Error('Your private plan could not be saved.');
            if (!shared.session) updatePlan(edited);
          })();
          writes.current = writing;
          await writing;
        },
        (value) => ({ ...value, plan: typeof next === 'function' ? next(value.plan) : next }),
        { plan },
      ).catch(() =>
        setStorageMessage(
          'Could not save Tonight on this device. Keep the app open and check available storage.',
        ),
      );
    },
    [plan, ready, shared],
  );
  const queryClient = useQueryClient();
  const base =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (process.env.EXPO_PUBLIC_PREVIEW === '1' ||
      !['localhost', '127.0.0.1'].includes(window.location.hostname))
      ? window.location.origin
      : Constants.expoConfig?.extra?.apiUrl;
  const query = useQuery({
    ...catalogueOptions(base, async (catalogue) => {
      try {
        await writeState('catalogue', catalogue);
      } catch {
        setStorageMessage(
          'Latest prices loaded, but could not be saved for offline use. Check available storage.',
        );
      }
    }),
    enabled: ready,
  });
  const catalogue = query.data ?? emptyCatalogue;
  const visibleVenues = React.useMemo(
    () =>
      catalogue.venues.filter((venue) => visibleVenue(venue, venueVisibility.showRestrictedVenues)),
    [catalogue.venues, venueVisibility.showRestrictedVenues],
  );
  const message = query.isError
    ? PRICE_REFRESH_FAILED
    : query.dataUpdatedAt > 0
      ? 'Prices synced'
      : query.data
        ? 'Saved prices'
        : 'Loading prices…';
  const { refetch } = query;
  const refresh = useCallback(async () => {
    if (!ready) return undefined;
    const result = await refetch({ cancelRefetch: false });
    return result.isSuccess ? result.data : undefined;
  }, [ready, refetch]);
  const planReadable = useRef(false);
  const [selectedCity, updateCity] = useState<CityId>('oslo');
  const city = isCityId(selectedCity) ? selectedCity : CITY_IDS[0];
  const cityChosen = useRef(false);
  const cityWrites = useRef(Promise.resolve());
  const setCity = useCallback(
    (next: CityId, synchronized = false) => {
      const apply = () => {
        if (!isCityId(next)) return;
        cityChosen.current = true;
        updateCity(next);
        cityWrites.current = cityWrites.current
          .catch(() => {})
          .then(async () => {
            await writeState('city', next);
            if ((await readState('city')) !== next)
              throw Error('Your selected city could not be saved.');
          });
        void cityWrites.current.catch(() => {});
        return cityWrites.current;
      };
      if (synchronized) apply();
      else
        privateLocalEdit(
          apply,
          (value) => ({
            ...value,
            settings: { ...value.settings, city: isCityId(next) ? next : value.settings.city },
          }),
          { settings: { city } },
        );
    },
    [city],
  );
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    shared.setListener((p) => {
      if (p) updatePlan(p.map(publicPlannedBeer));
      sharedTick((n) => n + 1);
    });
    return () => {
      shared.setListener(null);
      shared.setActive(false);
    };
  }, [shared]);
  useEffect(() => {
    let live = true;
    const restore = async () => {
      await bindPrivateLocalOwnerFromStorage();
      const local = await restoreState(readState);
      if (!live) return;
      planReadable.current = local.planReadable;
      if (!local.planReadable)
        setStorageMessage(
          'Saved plan could not be read. This session’s personal edits cannot be saved; your stored plan is preserved.',
        );
      try {
        if (local.catalogue) {
          const restored = clientCatalogue(local.catalogue);
          installCatalogueCities(restored);
          queryClient.setQueryData(catalogueQueryKey, restored, {
            updatedAt: 0,
          });
        }
      } catch {
        /* A damaged price cache must not discard the saved plan. */
      }
      try {
        const savedCity = await readState<CityId>('city');
        if (live && !cityChosen.current && isCityId(savedCity)) updateCity(savedCity);
      } catch {
        /* City preference is optional. */
      }
      if (local.plan) updatePlan(local.plan.map(publicPlannedBeer));
      try {
        await shared.hydrate();
        if (live && (await readState<unknown[]>(GROUP_ACCESS_RECOVERY))?.length)
          setStorageMessage(
            'Some saved group access could not be restored. Your saved plan is kept on this device. Reopen an invite to join again.',
          );
      } catch {
        if (live)
          setStorageMessage(
            'Could not restore saved groups. Your stored data is preserved. Restart the app or reopen your invite to try again.',
          );
      }
    };
    void restore()
      .catch(() => {
        planReadable.current = false;
        if (live)
          setStorageMessage(
            'Could not restore Tonight. Your stored plan is preserved; this session’s personal edits cannot be saved.',
          );
      })
      .finally(() => {
        if (live) setReady(true);
      });
    return () => {
      live = false;
    };
  }, [shared, queryClient]);
  useEffect(() => {
    if (!ready) return;
    const browser =
      Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined';
    const foreground = () =>
      browser
        ? document.visibilityState !== 'hidden' && navigator.onLine !== false
        : AppState.currentState == null || AppState.currentState === 'active';
    const update = () => shared.setActive(foreground());
    const online = () => {
      if (foreground()) shared.recover();
      update();
    };
    update();
    const sub = AppState.addEventListener('change', update);
    if (browser) {
      document.addEventListener('visibilitychange', update);
      window.addEventListener('online', online);
      window.addEventListener('offline', update);
    }
    return () => {
      sub.remove();
      if (browser) {
        document.removeEventListener('visibilitychange', update);
        window.removeEventListener('online', online);
        window.removeEventListener('offline', update);
      }
      shared.setActive(false);
    };
  }, [ready, shared]);
  const add = useCallback(
    (v: Venue, o?: Offer) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      const item: PlannedBeer = publicPlannedBeer({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        kind: 'bar',
        venueId: v.id,
        venue: v.name,
        city: cityForVenue(v).id,
        currency: o?.currency ?? cityForVenue(v).currency,
        beer: o?.beer ?? '',
        price: o?.price ?? 0,
        ml: o?.ml ?? 0,
        done: false,
        note: '',
        condition: o?.condition ?? '',
        source: o?.source,
        sourceKind: o?.sourceKind,
        ...(o?.priceEstimate ? { priceEstimate: o.priceEstimate } : {}),
        ...(o?.volumeEstimate ? { volumeEstimate: o.volumeEstimate } : {}),
        ...(o?.sourcePublishedAt ? { sourcePublishedAt: o.sourcePublishedAt } : {}),
        ...(o?.sourceObservedAt ? { sourceObservedAt: o.sourceObservedAt } : {}),
        ...(o?.sourceDateUnknown ? { sourceDateUnknown: true as const } : {}),
        addedAt: new Date().toISOString(),
      });
      if (shared.session && !shared.add(item)) return false;
      if (!shared.session)
        editPlan((p) => (p.some((bar) => bar.venueId === v.id) ? p : [...p, item]));
      usage.record('beer_added');
      if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
      return true;
    },
    [shared, usage, editPlan],
  );
  const value: Store = {
    city,
    setCity,
    cityVenues: visibleVenues.filter((venue) => cityForVenue(venue).id === city),
    visibleVenues,
    ...venueVisibility,
    catalogue,
    plan,
    ready,
    refreshing: query.isFetching,
    message: storageMessage || message,
    refresh,
    add,
    countBeer: (id, delta) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) shared.countBeer(id, delta);
      else
        editPlan((items) =>
          items.map((item) =>
            item.id === id
              ? {
                  ...item,
                  beerCounts: {
                    ...item.beerCounts,
                    [PERSONAL_COUNTER]: Math.max(
                      0,
                      Math.min(999, (item.beerCounts?.[PERSONAL_COUNTER] || 0) + delta),
                    ),
                  },
                }
              : item,
          ),
        );
    },
    remainingSlots: shared.session ? shared.remainingSlots : Infinity,
    toggle: (id) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      const item = plan.find((x) => x.id === id);
      if (shared.session && item) shared.patch(id, { done: !item.done });
      else editPlan((p) => p.map((x) => (x.id === id ? { ...x, done: !x.done } : x)));
    },
    remove: (id) => {
      if (shared.session) shared.remove(id);
      else editPlan((p) => p.filter((x) => x.id !== id));
    },
    move: (id, d) => {
      if (shared.session) shared.move(id, d);
      else
        editPlan((p) => {
          const a = [...p],
            i = a.findIndex((x) => x.id === id),
            j = i + d;
          if (i < 0 || j < 0 || j >= a.length) return p;
          [a[i], a[j]] = [a[j], a[i]];
          return a;
        });
    },
    reorderBar: (venueId, beforeVenueId, done) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) shared.reorderBar(venueId, beforeVenueId, done);
      else editPlan((items) => reorderPlannedBar(items, venueId, beforeVenueId, done));
    },
    moveBar: (venueId, delta) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) {
        movePlannedBar(plan, venueId, delta).forEach((item, rank) =>
          shared.patch(item.id, { rank }),
        );
      } else editPlan((items) => movePlannedBar(items, venueId, delta));
    },
    clearDone: () => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) plan.filter((x) => x.done).forEach((x) => shared.remove(x.id));
      else editPlan((p) => p.filter((x) => !x.done));
    },
    shared: !!shared.session,
    currentGroupProof: () => {
      const session = shared.session;
      if (!session?.memberToken || shared.readonly)
        throw Error('Open an evening you belong to first.');
      return { token: session.token, memberToken: session.memberToken };
    },
    readonly: shared.readonly,
    viewShareUrl: shared.viewShareUrl,
    createViewLink: () => shared.createViewLink(),
    setCurrentBar: (venueId) => shared.setCurrentBar(venueId),
    paymentRounds: shared.session?.snapshot.metadata?.paymentRounds,
    paymentRound: (action) => shared.paymentRound(action),
    journey: (action, venueId, etaMinutes) => shared.journey(action, venueId, etaMinutes),
    groupTravel: shared.session?.snapshot.metadata?.travel,
    onMyWay: (venueId, etaMinutes) => shared.onMyWay(venueId, etaMinutes),
    checkIn: (venueId) => shared.checkIn(venueId),
    groupNotifications: shared.session?.snapshot.metadata?.notifications || [],
    notificationGroupId: shared.session?.snapshot.metadata?.notificationGroupId,
    notificationsReadRevision: shared.session?.snapshot.metadata?.notificationsReadRevision || 0,
    pushEnabled: !!shared.session?.pushToken,
    enablePush: (token, language) => shared.enablePush(token, language),
    disablePush: () => shared.disablePush(),
    comeHere: () => shared.comeHere(),
    readNotifications: (revision) => shared.readNotifications(revision),
    openNotificationGroup: (groupId) => shared.openNotificationGroup(groupId),
    groupName: shared.session?.snapshot.metadata?.name,
    groupSaved: !!shared.session?.snapshot.metadata?.saved,
    groupClosed: !!shared.session?.snapshot.metadata?.eveningClosedAt,
    groupUnavailable: shared.unavailable,
    leftTonight: !!shared.session?.snapshot.metadata?.leftTonight,
    groupLifecycle: (action, name, operationId, nextAdminMemberId) =>
      shared.groupLifecycle(action, name, operationId, nextAdminMemberId),
    discardEndedEveningEdits: () => shared.discardEndedEveningEdits(),
    savedGroups: shared.savedGroups,
    sharedStatus: shared.status,
    shareUrl: shared.shareUrl,
    pendingChanges: shared.pending,
    sharedError: shared.error,
    createShared: (name) =>
      coordinatePrivateLocalSystem(async () => {
        if (!shared.session) await writeState('personalPlan', (await readState('plan')) ?? []);
        await shared.create(plan, name || profile.displayName);
        usage.record('group_created');
        return shared.shareUrl;
      }),
    joinShared: (invite, name) =>
      coordinatePrivateLocalSystem(async () => {
        if (!shared.session) await writeState('personalPlan', (await readState('plan')) ?? []);
        await shared.join(invite, name);
        usage.record('group_joined');
      }),
    leaveShared: () =>
      coordinatePrivateLocalSystem(async () => {
        const personal = await readState<PlannedBeer[]>('personalPlan');
        await shared.leave();
        await writeState('plan', personal ?? []);
        updatePlan((personal || []).map(publicPlannedBeer));
      }),
    deleteGroupIdentity: (invite) =>
      coordinatePrivateLocalSystem(async () => {
        const wasShared = !!shared.session;
        await shared.deleteGroupIdentity(invite);
        if (wasShared && !shared.session) {
          const personal = (await readState<PlannedBeer[]>('personalPlan')) ?? [];
          await writeState('plan', personal);
          updatePlan(personal.map(publicPlannedBeer));
        }
      }),
    deleteAllGroupData: () =>
      coordinatePrivateLocalSystem(async () => {
        await shared.deleteAllMemberships();
        await writeState('personalPlan', []);
        await writeState('plan', []);
        await writeState('installationId', null);
        await writeState(GROUP_ACCESS_RECOVERY, null);
        updatePlan([]);
      }),
    reportContent: (report) => shared.reportContent(report),
    prepareForRestart: async () => {
      if (!ready || !planReadable.current)
        throw new Error('Could not save your plan. Try again before restarting.');
      await flushPrivateLocalRecovery();
      await writes.current;
      await venueVisibility.flushVenueVisibility();
      await shared.flushForRestart();
    },
    memberSafety: (action, memberId) => shared.memberSafety(action, memberId),
    blockedMemberIds: shared.session?.snapshot.metadata?.blockedMemberIds || [],
    shareOwnPaymentDetails: () => shared.shareOwnPaymentDetails(),
    paymentsHidden: !!shared.session?.snapshot.metadata?.paymentsHidden,
    groupPrivacyProofs: () => shared.groupPrivacyProofs(),
    selectIdentityGroupAccess: (row) =>
      coordinatePrivateLocalSystem(async () => {
        if (!shared.session) await writeState('personalPlan', (await readState('plan')) ?? []);
        await shared.selectIdentityGroupAccess(row);
      }),
    resumeMergedGroupDraft: (saved, row) => shared.resumeMergedGroupDraft(saved, row),
    groupMemberId: shared.session?.memberId,
    groupVaultProofs: () => shared.groupVaultProofs(),
    importGroupAccess: (rows) => shared.importGroupAccess(rows),
    favoritePlaces: favorites.places,
    favoritesReady: favorites.ready,
    favoritesError: favorites.error,
    toggleFavorite: (id) =>
      privateLocalEditAsync(
        (value) => (value ? favorites.replace(value.favorites ?? []) : favorites.toggle(id)),
        (value) => {
          const places = value.favorites ?? [];
          const placeId = canonicalVenueId(id);
          return {
            ...value,
            favorites: places.includes(placeId)
              ? places.filter((place) => place !== placeId)
              : [...places, placeId].sort(),
          };
        },
        { favorites: favorites.places },
      ),
    replaceFavorites: favorites.replace,
    flushSettings: async () => {
      const results = await Promise.allSettled([
        favorites.flush(),
        cityWrites.current,
        venueVisibility.flushVenueVisibility(),
      ]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    },
    privatePlan: async () =>
      (await readState<PlannedBeer[]>(shared.session ? 'personalPlan' : 'plan')) ?? [],
    replacePrivatePlan: async (next) => {
      await writes.current;
      await writeState('personalPlan', next);
      if (JSON.stringify(await readState('personalPlan')) !== JSON.stringify(next))
        throw Error('Your private plan could not be saved. Retry local recovery.');
      if (!shared.session) {
        await writeState('plan', next);
        if (JSON.stringify(await readState('plan')) !== JSON.stringify(next))
          throw Error('Your private plan could not be saved. Retry local recovery.');
        updatePlan(next);
      }
    },
    archiveIdentity: async (origin, personId) => {
      // Ordinary setters acquire this same origin lock. Drain before entering it.
      await flushPrivateLocalEdits();
      await identityStorageLock(privateLocalLock(origin), async () => {
        await assertPrivateLocalOwner(personId);
        const results = await Promise.allSettled([
          favorites.flush(),
          cityWrites.current,
          venueVisibility.flushVenueVisibility(),
          appearance.flushPreference(),
          language.flushPreference(),
        ]);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
        await writes.current;
        await shared.flushForRestart();
        await archiveIdentity(
          origin,
          personId,
          (await readState<PlannedBeer[]>(shared.session ? 'personalPlan' : 'plan')) ?? plan,
          { readState, writeState },
        );
      });
    },
    restoreIdentity: async (origin, personId) => {
      await writes.current;
      const saved = await readIdentityArchive(origin, personId, { readState, writeState });
      await favorites.replace(saved.favorites);
      await writeState('personalPlan', saved.plan);
      await writeState('plan', saved.plan);
      if (
        JSON.stringify(await readState('personalPlan')) !== JSON.stringify(saved.plan) ||
        JSON.stringify(await readState('plan')) !== JSON.stringify(saved.plan)
      )
        throw Error('Restored private plan could not be verified. Retry the saved transition.');
      updatePlan(saved.plan);
      await shared.restoreIdentitySession(saved.session, saved.groups);
      bindPrivateLocalOwner(personId);
      return saved.profile;
    },
    reviewShared: () => shared.sync(true),
    clearDeletedSocialData: async () => {
      await identityStorageLock(
        privateLocalLock(process.env.EXPO_PUBLIC_CONVEX_URL || 'https://gaute.beer'),
        async () => {
          await favorites.replace([]);
          await shared.clearAfterPersonDeletion();
          await writes.current.catch(() => {});
          await writeState('plan', []);
          await writeState('personalPlan', []);
          if (
            JSON.stringify(await readState('plan')) !== '[]' ||
            JSON.stringify(await readState('personalPlan')) !== '[]'
          )
            throw Error('Your private plan could not be cleared. Retry local deletion.');
          await writeState(GROUP_ACCESS_RECOVERY, []);
          updatePlan([]);
        },
      );
    },
    syncShared: async () => {
      shared.recover();
      await shared.sync();
    },
    groupMembers: shared.session?.snapshot.metadata?.members || [],
    groupRounds: shared.session?.snapshot.metadata?.rounds || [],
    groupCurrentVenueId: shared.session?.snapshot.metadata?.currentVenueId,
    groupCurrentVenueName: shared.session?.snapshot.metadata?.currentVenueName,
    groupCurrentRoundId: shared.session?.snapshot.metadata?.currentRoundId,
    groupAdminMemberId: shared.session?.snapshot.metadata?.adminMemberId,
    currentMemberId: shared.session?.memberId,
    memberName: shared.session?.memberName || '',
    isGroupAdmin:
      !shared.readonly &&
      !!shared.session?.memberToken &&
      shared.session.memberId === shared.session.snapshot.metadata?.adminMemberId,
    renameMember: (name) => shared.renameMember(name),
    startRatingRound: (venueId, venueName) => shared.startRatingRound(venueId, venueName),
    voteRating: (roundId, score) => shared.voteRating(roundId, score),
    revealRatingRound: (roundId) => shared.revealRatingRound(roundId),
    sharedRoutes: shared.session?.snapshot.metadata?.routes || [],
    saveRoute: (name, routePlan) =>
      coordinatePrivateLocalSystem(async () => {
        assertShareableRoute(routePlan);
        if (!shared.session) {
          await writeState('personalPlan', (await readState('plan')) ?? []);
          await shared.create(plan);
          usage.record('group_created');
        }
        const result = await shared.saveRoute(name, routePlan);
        usage.record('route_saved');
        return result;
      }),
    removeRoute: (id) => shared.removeRoute(id),
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useStore() {
  const v = useContext(C);
  if (!v) throw new Error('StoreProvider missing');
  return v;
}
