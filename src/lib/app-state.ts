import { createStore } from 'zustand/vanilla';
import type { Venue, Offer, PlannedBeer } from './domain';
import { cityForVenue, isCityId, type CityId } from './cities';
import { PERSONAL_COUNTER, movePlannedBar, reorderPlannedBar } from './tonight';
import { publicPlannedBeer } from './public-prices';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import type { SharedQueueSync, SharedStatus, SavedGroup } from './shared-queue';
import type {
  GroupMember,
  GroupNotification,
  GroupRatingRound,
  SavedGroupRoute,
} from './shared-protocol';
import type { RoundPayments } from './round-payments';
import type { RoutePlan } from './routes';
import { assertShareableRoute } from './route-privacy';
import type { readState, writeState } from './storage';

export type AppState = {
  cityChosen: boolean;
  city: CityId;
  setCity: (city: CityId) => void;
  showRestrictedVenues: boolean;
  setShowRestrictedVenues: (value: boolean) => void;
  venueVisibilityError: string;
  plan: PlannedBeer[];
  ready: boolean;
  message: string;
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

type Options = {
  shared: SharedQueueSync;
  readState: typeof readState;
  writeState: typeof writeState;
  record: (event: 'beer_added' | 'group_created' | 'group_joined' | 'route_saved') => void;
  profileName: () => string;
  onAdd: () => void;
  planReadable: () => boolean;
  flushPlan: () => Promise<unknown>;
  flushVisibility: () => Promise<unknown>;
  setShowRestrictedVenues: (value: boolean) => void;
};
const EMPTY_ROWS: never[] = [];
export function sharedState(shared: SharedQueueSync) {
  return {
    remainingSlots: shared.session ? shared.remainingSlots : Infinity,
    shared: !!shared.session,
    readonly: shared.readonly,
    viewShareUrl: shared.viewShareUrl,
    paymentRounds: shared.session?.snapshot.metadata?.paymentRounds,
    groupTravel: shared.session?.snapshot.metadata?.travel,
    groupNotifications: shared.session?.snapshot.metadata?.notifications ?? EMPTY_ROWS,
    notificationGroupId: shared.session?.snapshot.metadata?.notificationGroupId,
    notificationsReadRevision: shared.session?.snapshot.metadata?.notificationsReadRevision || 0,
    pushEnabled: !!shared.session?.pushToken,
    sharedRoutes: shared.session?.snapshot.metadata?.routes ?? EMPTY_ROWS,
    savedGroups: shared.savedGroups,
    sharedStatus: shared.status,
    shareUrl: shared.shareUrl,
    pendingChanges: shared.pending,
    sharedError: shared.error,
    blockedMemberIds: shared.session?.snapshot.metadata?.blockedMemberIds ?? EMPTY_ROWS,
    groupMembers: shared.session?.snapshot.metadata?.members ?? EMPTY_ROWS,
    groupRounds: shared.session?.snapshot.metadata?.rounds ?? EMPTY_ROWS,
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
  };
}
export function createAppStore(options: Options) {
  const { shared, readState, writeState } = options;
  let cityWrites = Promise.resolve();
  return createStore<AppState>()((set, get) => {
    const setPlan = (next: PlannedBeer[] | ((plan: PlannedBeer[]) => PlannedBeer[])) =>
      set({ plan: typeof next === 'function' ? next(get().plan) : next });
    const add = (v: Venue, o?: Offer) => {
      if (!get().ready) throw new Error('Your saved plan is still loading.');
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
      options.record('beer_added');
      options.onAdd();
      return true;
    };
    return {
      city: 'oslo',
      cityChosen: false,
      plan: [],
      ready: false,
      message: '',
      showRestrictedVenues: false,
      venueVisibilityError: '',
      setShowRestrictedVenues: (value) => {
        set({ showRestrictedVenues: value });
        options.setShowRestrictedVenues(value);
      },
      setCity: (city) => {
        if (!isCityId(city)) return;
        set({ city, cityChosen: true });
        cityWrites = cityWrites
          .catch(() => {})
          .then(() => writeState('city', city))
          .catch(() => {});
      },
      ...sharedState(shared),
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
      toggle: (id) => {
        if (shared.readonly) throw new Error('This group is view-only.');
        const item = get().plan.find((x) => x.id === id);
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
          movePlannedBar(get().plan, venueId, delta).forEach((item, rank) =>
            shared.patch(item.id, { rank }),
          );
        } else setPlan((items) => movePlannedBar(items, venueId, delta));
      },
      clearDone: () => {
        if (shared.readonly) throw new Error('This group is view-only.');
        if (shared.session)
          get()
            .plan.filter((x) => x.done)
            .forEach((x) => shared.remove(x.id));
        else setPlan((p) => p.filter((x) => !x.done));
      },
      createViewLink: () => shared.createViewLink(),
      setCurrentBar: (venueId) => shared.setCurrentBar(venueId),
      paymentRound: (action) => shared.paymentRound(action),
      journey: (action, venueId, etaMinutes) => shared.journey(action, venueId, etaMinutes),
      onMyWay: (venueId, etaMinutes) => shared.onMyWay(venueId, etaMinutes),
      checkIn: (venueId) => shared.checkIn(venueId),
      enablePush: (token, language) => shared.enablePush(token, language),
      disablePush: () => shared.disablePush(),
      comeHere: () => shared.comeHere(),
      readNotifications: (revision) => shared.readNotifications(revision),
      openNotificationGroup: (groupId) => shared.openNotificationGroup(groupId),
      createShared: async (name) => {
        if (!shared.session) await writeState('personalPlan', get().plan);
        await shared.create(get().plan, name || options.profileName());
        options.record('group_created');
        return shared.shareUrl;
      },
      joinShared: async (invite, name) => {
        if (!shared.session) await writeState('personalPlan', get().plan);
        await shared.join(invite, name);
        options.record('group_joined');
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
        if (!get().ready || !options.planReadable())
          throw new Error('Could not save your plan. Try again before restarting.');
        await options.flushPlan();
        await options.flushVisibility();
        await writeState('plan', get().plan);
        await shared.flushForRestart();
      },
      memberSafety: (action, memberId) => shared.memberSafety(action, memberId),
      syncShared: async () => {
        shared.recover();
        await shared.sync();
      },
      renameMember: (name) => shared.renameMember(name),
      startRatingRound: (venueId, venueName) => shared.startRatingRound(venueId, venueName),
      voteRating: (roundId, score) => shared.voteRating(roundId, score),
      revealRatingRound: (roundId) => shared.revealRatingRound(roundId),
      saveRoute: async (name, routePlan) => {
        assertShareableRoute(routePlan);
        if (!shared.session) {
          await writeState('personalPlan', get().plan);
          await shared.create(get().plan);
          options.record('group_created');
        }
        const result = await shared.saveRoute(name, routePlan);
        options.record('route_saved');
        return result;
      },
      removeRoute: (id) => shared.removeRoute(id),
    };
  });
}
