import { useProfile } from './profile';
import type { RoundPayments } from './round-payments';
import { useLocalUsage } from './local-usage';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import type { Catalogue, Venue, Offer, PlannedBeer } from './domain';
import { restoreState } from './restore-state';
import { readState, writeState } from './storage';
import { clientCatalogue, emptyCatalogue } from './client-catalogue';
import { PRICE_REFRESH_FAILED } from './copy';
import { cityForVenue, isCityId, type CityId } from './cities';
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

type Store = {
  city: CityId;
  setCity: (city: CityId) => void;
  cityVenues: Venue[];
  catalogue: Catalogue;
  plan: PlannedBeer[];
  ready: boolean;
  refreshing: boolean;
  message: string;
  refresh: () => Promise<void>;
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
  const usage = useLocalUsage();
  const { profile } = useProfile();
  const [catalogue, setCatalogue] = useState<Catalogue>(emptyCatalogue),
    [plan, setPlan] = useState<PlannedBeer[]>([]),
    [ready, setReady] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [message, setMessage] = useState('Loading prices…'),
    [storageMessage, setStorageMessage] = useState('');
  const planReadable = useRef(false);
  const [city, updateCity] = useState<CityId>('oslo');
  const cityChosen = useRef(false);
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
  const inFlight = useRef(false),
    writes = useRef(Promise.resolve());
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
      const local = await restoreState(readState);
      if (!live) return;
      planReadable.current = local.planReadable;
      try {
        const savedCity = await readState<CityId>('city');
        if (live && !cityChosen.current && isCityId(savedCity)) updateCity(savedCity);
      } catch {
        /* City preference is optional. */
      }
      if (!local.planReadable)
        setStorageMessage(
          'Saved plan could not be read. This session’s personal edits cannot be saved; your stored plan is preserved.',
        );
      try {
        if (local.catalogue) {
          setCatalogue(clientCatalogue(local.catalogue));
          setMessage('Saved prices');
        }
      } catch {
        /* A damaged price cache must not discard the saved plan. */
      }
      if (local.plan) setPlan(local.plan.map(publicPlannedBeer));
      try {
        const personal = await shared.hydrate();
        if (live && personal) setPlan(personal.map(publicPlannedBeer));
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
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const base =
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        (process.env.EXPO_PUBLIC_PREVIEW === '1' ||
          !['localhost', '127.0.0.1'].includes(window.location.hostname))
          ? window.location.origin
          : Constants.expoConfig?.extra?.apiUrl;
      const r = await fetch(base + '/api/catalogue?full=1', {
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) throw new Error('Unavailable');
      const observations = clientCatalogue(await r.json());
      setCatalogue(observations);
      setMessage('Prices synced');
      try {
        await writeState('catalogue', observations);
      } catch {
        setStorageMessage(
          'Latest prices loaded, but could not be saved for offline use. Check available storage.',
        );
      }
    } catch {
      setMessage(PRICE_REFRESH_FAILED);
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    if (!ready) return;
    const initial = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 5 * 60000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      sub.remove();
    };
  }, [ready, refresh]);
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
        currency: cityForVenue(v).currency,
        beer: o?.beer ?? '',
        price: o?.price ?? 0,
        ml: o?.ml ?? 0,
        done: false,
        note: '',
        condition: o?.condition ?? '',
        source: o?.source,
        sourceKind: o?.sourceKind,
        ...(o?.sourcePublishedAt ? { sourcePublishedAt: o.sourcePublishedAt } : {}),
        ...(o?.sourceObservedAt ? { sourceObservedAt: o.sourceObservedAt } : {}),
        addedAt: new Date().toISOString(),
      });
      if (shared.session && !shared.add(item)) return false;
      if (!shared.session)
        setPlan((p) => (p.some((bar) => bar.venueId === v.id) ? p : [...p, item]));
      usage.record('beer_added');
      if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
      return true;
    },
    [shared, usage],
  );
  const value: Store = {
    city,
    setCity,
    cityVenues: catalogue.venues.filter((venue) => cityForVenue(venue).id === city),
    catalogue,
    plan,
    ready,
    refreshing,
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
      !!shared.session?.adminToken &&
      shared.session.memberId === shared.session.snapshot.metadata?.adminMemberId,
    renameMember: (name) => shared.renameMember(name),
    startRatingRound: (venueId, venueName) => shared.startRatingRound(venueId, venueName),
    voteRating: (roundId, score) => shared.voteRating(roundId, score),
    revealRatingRound: (roundId) => shared.revealRatingRound(roundId),
    sharedRoutes: shared.session?.snapshot.metadata?.routes || [],
    saveRoute: async (name, routePlan) => {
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
