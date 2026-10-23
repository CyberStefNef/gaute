import { useProfile } from './profile';
import type { RoundPayments } from './round-payments';
import { useLocalUsage } from './local-usage';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CatalogueWriter, catalogueOptions, catalogueQueryKey } from './catalogue-query';
import type { Catalogue, Venue, Offer, PlannedBeer } from './domain';
import { restoreState } from './restore-state';
import { readState, writeState } from './storage';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import { clientCatalogueInBackground, emptyCatalogue } from './client-catalogue';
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

type Store = {
  city: CityId;
  setCity: (city: CityId) => void;
  cityVenues: Venue[];
  visibleVenues: Venue[];
  showRestrictedVenues: boolean;
  setShowRestrictedVenues: (value: boolean) => void;
  venueVisibilityError: string;
  catalogue: Catalogue;
  plan: PlannedBeer[];
  ready: boolean;
  refreshing: boolean;
  cataloguePaused: boolean;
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
  const citiesRevision = useCitiesRevision();
  const usage = useLocalUsage();
  const { profile } = useProfile();
  const venueVisibility = useVenueVisibility();
  const [plan, setPlan] = useState<PlannedBeer[]>([]),
    [ready, setReady] = useState(false),
    [storageMessage, setStorageMessage] = useState('');
  const queryClient = useQueryClient();
  const [catalogueWriter] = useState(
    () =>
      new CatalogueWriter(async (catalogue) => {
        try {
          await writeState('catalogue', catalogue);
        } catch (error) {
          setStorageMessage(
            'Latest prices loaded, but could not be saved for offline use. Check available storage.',
          );
          throw error;
        }
      }),
  );
  const base =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (process.env.EXPO_PUBLIC_PREVIEW === '1' ||
      !['localhost', '127.0.0.1'].includes(window.location.hostname))
      ? window.location.origin
      : Constants.expoConfig?.extra?.apiUrl;
  const catalogueQuery = React.useMemo(
    () => catalogueOptions(base, catalogueWriter.save),
    [base, catalogueWriter],
  );
  // App-wide prefetch starts immediately, independently of local/group restore.
  const query = useQuery(catalogueQuery);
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
    const result = await refetch({ cancelRefetch: false });
    return result.isSuccess ? result.data : undefined;
  }, [refetch]);
  const planReadable = useRef(false);
  const [selectedCity, updateCity] = useState<CityId>('oslo');
  const city = isCityId(selectedCity) ? selectedCity : CITY_IDS[0];
  const cityChosen = useRef(false);
  const savedCity = useRef<unknown>(null);
  const cityWrites = useRef(Promise.resolve());
  const setCity = useCallback((next: CityId) => {
    if (!isCityId(next)) return;
    cityChosen.current = true;
    updateCity(next);
    cityWrites.current = cityWrites.current
      .catch(() => {})
      .then(() => writeState('city', next))
      .catch(() => {});
  }, []);
  const [, sharedTick] = useState(0);
  const [shared] = useState(() => new SharedQueueSync(() => {}));
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    const controller = new AbortController();
    void readState('catalogue')
      .then(async (value) => {
        if (!value || controller.signal.aborted || queryClient.getQueryData(catalogueQueryKey))
          return;
        const restored = await clientCatalogueInBackground(value, controller.signal);
        if (controller.signal.aborted || queryClient.getQueryData(catalogueQueryKey)) return;
        installCatalogueCities(restored);
        queryClient.setQueryData(catalogueQueryKey, restored, { updatedAt: 0 });
      })
      .catch(() => {
        /* Prices and personal plans recover independently. */
      });
    void readState('city')
      .then((value) => {
        if (controller.signal.aborted) return;
        savedCity.current = value;
        if (!cityChosen.current && isCityId(value)) updateCity(value);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [queryClient]);
  useEffect(() => {
    if (!cityChosen.current && isCityId(savedCity.current)) updateCity(savedCity.current);
  }, [citiesRevision]);
  useEffect(() => {
    shared.setListener((p) => {
      if (p) setPlan(p.map(publicPlannedBeer));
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
      const local = await restoreState(readState, false);
      if (!live) return;
      planReadable.current = local.planReadable;
      if (!local.planReadable)
        setStorageMessage(
          'Saved plan could not be read. This session’s personal edits cannot be saved; your stored plan is preserved.',
        );
      if (local.plan) setPlan(local.plan.map(publicPlannedBeer));
      try {
        await shared.hydrate();
        void readState<unknown[]>(GROUP_ACCESS_RECOVERY)
          .then((recovery) => {
            if (live && recovery?.length)
              setStorageMessage(
                'Some saved group access could not be restored. Your saved plan is kept on this device. Reopen an invite to join again.',
              );
          })
          .catch(() => {});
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
  }, [shared]);
  useEffect(() => {
    if (ready && planReadable.current)
      writes.current = writes.current
        .catch(() => {})
        .then(() => writeState('plan', plan))
        .catch(() =>
          setStorageMessage(
            'Could not save Tonight on this device. Keep the app open and check available storage.',
          ),
        );
  }, [plan, ready]);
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
      if (!ready) throw new Error('Your saved plan is still loading.');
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
        setPlan((p) => (p.some((bar) => bar.venueId === v.id) ? p : [...p, item]));
      usage.record('beer_added');
      if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
      return true;
    },
    [shared, usage, ready],
  );
  const cityVenues = React.useMemo(
    () => visibleVenues.filter((venue) => cityForVenue(venue).id === city),
    [visibleVenues, city],
  );
  const value: Store = {
    city,
    setCity,
    cityVenues,
    visibleVenues,
    ...venueVisibility,
    catalogue,
    plan,
    ready,
    refreshing: query.isFetching,
    cataloguePaused: query.fetchStatus === 'paused',
    message: storageMessage || message,
    refresh,
    add,
    countBeer: (id, delta) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) shared.countBeer(id, delta);
      else
        setPlan((items) =>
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
      else setPlan((p) => p.map((x) => (x.id === id ? { ...x, done: !x.done } : x)));
    },
    remove: (id) => {
      if (shared.session) shared.remove(id);
      else setPlan((p) => p.filter((x) => x.id !== id));
    },
    move: (id, d) => {
      if (shared.session) shared.move(id, d);
      else
        setPlan((p) => {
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
      else setPlan((items) => reorderPlannedBar(items, venueId, beforeVenueId, done));
    },
    moveBar: (venueId, delta) => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) {
        movePlannedBar(plan, venueId, delta).forEach((item, rank) =>
          shared.patch(item.id, { rank }),
        );
      } else setPlan((items) => movePlannedBar(items, venueId, delta));
    },
    clearDone: () => {
      if (shared.readonly) throw new Error('This group is view-only.');
      if (shared.session) plan.filter((x) => x.done).forEach((x) => shared.remove(x.id));
      else setPlan((p) => p.filter((x) => !x.done));
    },
    shared: !!shared.session,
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
    savedGroups: shared.savedGroups,
    sharedStatus: shared.status,
    shareUrl: shared.shareUrl,
    pendingChanges: shared.pending,
    sharedError: shared.error,
    createShared: async (name) => {
      if (!shared.session) await writeState('personalPlan', plan);
      await shared.create(plan, name || profile.displayName);
      usage.record('group_created');
      return shared.shareUrl;
    },
    joinShared: async (invite, name) => {
      if (!shared.session) await writeState('personalPlan', plan);
      await shared.join(invite, name);
      usage.record('group_joined');
    },
    leaveShared: async () => {
      const personal = await readState<PlannedBeer[]>('personalPlan');
      await shared.leave();
      setPlan((personal || []).map(publicPlannedBeer));
    },
    deleteGroupIdentity: async (invite) => {
      const wasShared = !!shared.session;
      await shared.deleteGroupIdentity(invite);
      if (wasShared && !shared.session)
        setPlan(((await readState<PlannedBeer[]>('personalPlan')) || []).map(publicPlannedBeer));
    },
    deleteAllGroupData: async () => {
      await shared.deleteAllMemberships();
      await writeState('personalPlan', []);
      await writeState('installationId', null);
      await writeState(GROUP_ACCESS_RECOVERY, null);
      setPlan([]);
    },
    reportContent: (report) => shared.reportContent(report),
    prepareForRestart: async () => {
      if (!ready || !planReadable.current)
        throw new Error('Could not save your plan. Try again before restarting.');
      await writes.current;
      await venueVisibility.flushVenueVisibility();
      await writeState('plan', plan);
      await shared.flushForRestart();
    },
    memberSafety: (action, memberId) => shared.memberSafety(action, memberId),
    blockedMemberIds: shared.session?.snapshot.metadata?.blockedMemberIds || [],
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
    saveRoute: async (name, routePlan) => {
      assertShareableRoute(routePlan);
      if (!shared.session) {
        await writeState('personalPlan', plan);
        await shared.create(plan);
        usage.record('group_created');
      }
      const result = await shared.saveRoute(name, routePlan);
      usage.record('route_saved');
      return result;
    },
    removeRoute: (id) => shared.removeRoute(id),
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useStore() {
  const v = useContext(C);
  if (!v) throw new Error('StoreProvider missing');
  return v;
}
