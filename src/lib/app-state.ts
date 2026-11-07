import { uniqueId } from './unique-id';
import { createStore } from 'zustand/vanilla';
import type { Venue, Offer, PlannedBeer } from './domain';
import { cityForVenue, isCityId, type CityId } from './cities';
import { PERSONAL_COUNTER, movePlannedBar, reorderPlannedBar } from './tonight';
import { publicPlannedBeer } from './public-prices';
import { validSavedPlan } from './restore-state';
import { GROUP_ACCESS_RECOVERY } from './credential-storage';
import type { SharedConnection, SharedQueueSync, SharedStatus, SavedGroup } from './shared-queue';
import type {
  GroupMember,
  GroupNotification,
  GroupRatingRound,
  SavedGroupRoute,
} from './shared-protocol';
import { parseInvite } from './shared-protocol';
import type { RoundPayments } from './round-payments';
import type { RoutePlan } from './routes';
import { assertShareableRoute } from './route-privacy';
import type { readState, writeState } from './storage';
import type { IdentityGroupAccess } from './identity-group-access';
import type { PrivateLocalProjection } from './private-local-edits';
import type { PrivateLocalBasis } from './private-local-coordination';

/** Device-owned state and identity transitions supplied by the React provider. */
export type LocalActions = {
  favoritePlaces: string[];
  favoritesReady: boolean;
  favoritesError: string;
  toggleFavorite: (id: string) => Promise<void>;
  replaceFavorites: (places: string[]) => Promise<void>;
  flushSettings: () => Promise<void>;
  privatePlan: () => Promise<PlannedBeer[]>;
  replacePrivatePlan: (plan: PlannedBeer[]) => Promise<void>;
  archiveIdentity: (origin: string, personId: string) => Promise<void>;
  restoreIdentity: (
    origin: string,
    personId: string,
  ) => Promise<{ version: 1; displayName: string } | null>;
  clearDeletedSocialData: () => Promise<void>;
};

export type AppState = LocalActions & {
  cityChosen: boolean;
  /** The saved city has been read and applied, or there is none to wait for. */
  cityResolved: boolean;
  city: CityId;
  setCity: (city: CityId, synchronized?: boolean) => void;
  flushCity: () => Promise<void>;
  showRestrictedVenues: boolean;
  setShowRestrictedVenues: (value: boolean, synchronized?: boolean) => void;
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
  paymentsHidden: boolean;
  ownPaymentsHidden: boolean;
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
  currentGroupProof: () => { token: string; memberToken: string };
  reviewShared: () => Promise<void>;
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
  pendingPushRegistration: boolean;
  pushConsentId?: string;
  enablePush: (token: string, language: string, expectedConsentId?: string | null) => Promise<void>;
  disablePush: () => Promise<void>;
  comeHere: () => Promise<void>;
  readNotifications: (revision: number) => Promise<void>;
  openNotificationGroup: (groupId: string) => Promise<void>;
  groupName?: string;
  groupSaved: boolean;
  groupClosed: boolean;
  groupUnavailable: boolean;
  removedFromGroup: boolean;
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
  sharedConnection: SharedConnection;
  shareUrl: string;
  pendingChanges: number;
  pendingOnlineActions: number;
  retryOnlineActions: () => Promise<void>;
  rejectedChanges: number;
  discardRejectedChanges: () => Promise<void>;
  sharedError: string;
  createShared: (name?: string) => Promise<string>;
  joinShared: (invite: string, name?: string) => Promise<void>;
  leaveShared: () => Promise<void>;
  deleteGroupIdentity: (invite: string) => Promise<void>;
  deleteAllGroupData: (afterErase?: () => Promise<void>) => Promise<void>;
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
  flushPlan: (plan?: PlannedBeer[]) => Promise<unknown>;
  flushVisibility: () => Promise<unknown>;
  setShowRestrictedVenues: (value: boolean, synchronized?: boolean) => void;
  /** Serializes transitions between the personal plan and a group. */
  coordinate?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Persists a personal edit with its private-sync projection. */
  editPlan?: (next: PlannedBeer[] | ((plan: PlannedBeer[]) => PlannedBeer[])) => void;
  savedPlan?: (displayed: PlannedBeer[]) => Promise<PlannedBeer[]>;
  privateEdit?: (
    work: () => void | Promise<void>,
    project: PrivateLocalProjection,
    basis: PrivateLocalBasis,
  ) => void;
  local?: Partial<LocalActions>;
};
const localUnavailable = async () => {
  throw new Error('Local data is unavailable.');
};
const NO_LOCAL_ACTIONS: LocalActions = {
  favoritePlaces: [],
  favoritesReady: false,
  favoritesError: '',
  toggleFavorite: localUnavailable,
  replaceFavorites: localUnavailable,
  flushSettings: localUnavailable,
  privatePlan: localUnavailable,
  replacePrivatePlan: localUnavailable,
  archiveIdentity: localUnavailable,
  restoreIdentity: localUnavailable,
  clearDeletedSocialData: localUnavailable,
};
const EMPTY_ROWS: never[] = [];
export function sharedState(shared: SharedQueueSync) {
  return {
    remainingSlots: shared.session ? shared.remainingSlots : Infinity,
    shared: !!shared.session,
    readonly: shared.readonly,
    viewShareUrl: shared.viewShareUrl,
    paymentRounds: shared.session?.snapshot.metadata?.paymentRounds,
    paymentsHidden: !!shared.session?.snapshot.metadata?.paymentsHidden,
    ownPaymentsHidden: !!shared.session?.snapshot.metadata?.ownPaymentsHidden,
    groupMemberId: shared.session?.memberId,
    groupName: shared.session?.snapshot.metadata?.name,
    groupSaved: !!shared.session?.snapshot.metadata?.saved,
    groupClosed: !!shared.session?.snapshot.metadata?.eveningClosedAt,
    groupUnavailable: shared.unavailable,
    removedFromGroup: shared.removedFromGroup,
    leftTonight: !!shared.session?.snapshot.metadata?.leftTonight,
    groupTravel: shared.session?.snapshot.metadata?.travel,
    groupNotifications: shared.session?.snapshot.metadata?.notifications ?? EMPTY_ROWS,
    notificationGroupId: shared.session?.snapshot.metadata?.notificationGroupId,
    notificationsReadRevision: shared.session?.snapshot.metadata?.notificationsReadRevision || 0,
    pushEnabled: !!shared.session?.pushToken,
    pushConsentId: shared.session?.pushConsent?.id,
    pendingPushRegistration: shared.pendingPushRegistration,
    sharedRoutes: shared.session?.snapshot.metadata?.routes ?? EMPTY_ROWS,
    savedGroups: shared.savedGroups,
    sharedStatus: shared.status,
    sharedConnection: shared.connection,
    shareUrl: shared.shareUrl,
    pendingChanges: shared.pending,
    pendingOnlineActions: shared.pendingOnlineActions,
    rejectedChanges: shared.rejectedChanges,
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
  const coordinate = options.coordinate ?? (<T>(work: () => Promise<T>) => work());
  let cityWrites = Promise.resolve();
  return createStore<AppState>()((set, get) => {
    let deletingAll = false;
    let deletionEpoch = 0;
    let planWrites = Promise.resolve();
    const assertDataMutable = (epoch = deletionEpoch) => {
      if (deletingAll) throw new Error('Group data deletion is in progress. Try again.');
      if (epoch !== deletionEpoch) throw new Error('Group data was deleted. Try the action again.');
    };
    const savePlanRecord = async (
      key: 'plan' | 'personalPlan',
      plan: PlannedBeer[],
      epoch: number,
    ) => {
      const write = planWrites.then(() => {
        assertDataMutable(epoch);
        return writeState(key, plan);
      });
      planWrites = write.then(
        () => {},
        () => {},
      );
      await write;
      assertDataMutable(epoch);
    };
    // Another tab may have saved newer edits; disk is the source of the private plan.
    const savePersonalPlan = async (plan: PlannedBeer[], epoch: number) =>
      savePlanRecord(
        'personalPlan',
        options.savedPlan ? await options.savedPlan(plan) : plan,
        epoch,
      );
    const setPlan = (next: PlannedBeer[] | ((plan: PlannedBeer[]) => PlannedBeer[])) => {
      assertDataMutable();
      if (options.editPlan) options.editPlan(next);
      else set({ plan: typeof next === 'function' ? next(get().plan) : next });
    };
    // A restored plan is not a user edit: it must never enter private recovery.
    const restorePlan = async (plan: PlannedBeer[]) => {
      await writeState('plan', plan);
      set({ plan });
    };
    const personalPlan = async () => {
      const saved = await readState<unknown>('personalPlan');
      if (saved === null) return [];
      if (!validSavedPlan(saved))
        throw new Error('Your personal plan could not be read. Your stored data is preserved.');
      return saved.map(publicPlannedBeer);
    };
    const add = (v: Venue, o?: Offer) => {
      if (!get().ready) throw new Error('Your saved plan is still loading.');
      if (shared.readonly) throw new Error('This group is view-only.');
      const item: PlannedBeer = publicPlannedBeer({
        id: uniqueId(),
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
      cityResolved: false,
      plan: [],
      ready: false,
      message: '',
      showRestrictedVenues: false,
      venueVisibilityError: '',
      ...NO_LOCAL_ACTIONS,
      ...options.local,
      setShowRestrictedVenues: (value, synchronized) => {
        set({ showRestrictedVenues: value });
        options.setShowRestrictedVenues(value, synchronized);
      },
      flushCity: () => cityWrites,
      setCity: (city, synchronized = false) => {
        const apply = () => {
          if (!isCityId(city)) return;
          set({ city, cityChosen: true });
          cityWrites = cityWrites
            .catch(() => {})
            .then(async () => {
              await writeState('city', city);
              if ((await readState('city')) !== city)
                throw new Error('Your selected city could not be saved.');
            });
          void cityWrites.catch(() => {});
          return cityWrites;
        };
        if (synchronized || !options.privateEdit) void apply();
        else
          options.privateEdit(
            apply,
            (value) => ({
              ...value,
              settings: { ...value.settings, city: isCityId(city) ? city : value.settings.city },
            }),
            { settings: { city: get().city } },
          );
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
      currentGroupProof: () => {
        const session = shared.session;
        if (!session?.memberToken || shared.readonly)
          throw new Error('Open an evening you belong to first.');
        return { token: session.token, memberToken: session.memberToken };
      },
      shareOwnPaymentDetails: () => shared.shareOwnPaymentDetails(),
      groupPrivacyProofs: () => shared.groupPrivacyProofs(),
      groupVaultProofs: () => shared.groupVaultProofs(),
      importGroupAccess: (rows) => shared.importGroupAccess(rows),
      selectIdentityGroupAccess: (row) =>
        coordinate(async () => {
          assertDataMutable();
          const epoch = deletionEpoch;
          if (!shared.session) await savePersonalPlan(get().plan, epoch);
          await shared.selectIdentityGroupAccess(row);
        }),
      resumeMergedGroupDraft: (saved, row) => shared.resumeMergedGroupDraft(saved, row),
      groupLifecycle: (action, name, operationId, nextAdminMemberId) =>
        shared.groupLifecycle(action, name, operationId, nextAdminMemberId),
      discardEndedEveningEdits: () => shared.discardEndedEveningEdits(),
      reviewShared: () => shared.sync(false, true),
      setCurrentBar: (venueId) => shared.setCurrentBar(venueId),
      paymentRound: (action) => shared.paymentRound(action),
      journey: (action, venueId, etaMinutes) => shared.journey(action, venueId, etaMinutes),
      onMyWay: (venueId, etaMinutes) => shared.onMyWay(venueId, etaMinutes),
      checkIn: (venueId) => shared.checkIn(venueId),
      enablePush: (token, language, expectedConsentId) =>
        shared.enablePush(token, language, expectedConsentId),
      disablePush: () => shared.disablePush(),
      comeHere: () => shared.comeHere(),
      readNotifications: (revision) => shared.readNotifications(revision),
      openNotificationGroup: (groupId) =>
        coordinate(async () => {
          assertDataMutable();
          const epoch = deletionEpoch;
          const plan = get().plan,
            personal = !shared.session;
          if (personal) await savePersonalPlan(plan, epoch);
          assertDataMutable(epoch);
          await shared.openNotificationGroup(
            groupId,
            personal ? () => get().plan === plan : undefined,
          );
        }),
      createShared: (name) =>
        coordinate(async () => {
          assertDataMutable();
          const epoch = deletionEpoch;
          const plan = get().plan;
          if (!shared.session) await savePersonalPlan(plan, epoch);
          assertDataMutable(epoch);
          await shared.create(plan, name || options.profileName(), () => get().plan === plan);
          options.record('group_created');
          return shared.shareUrl;
        }),
      joinShared: (invite, name) =>
        coordinate(async () => {
          assertDataMutable();
          const epoch = deletionEpoch;
          const plan = get().plan,
            personal = !shared.session;
          if (personal) await savePersonalPlan(plan, epoch);
          assertDataMutable(epoch);
          await shared.join(invite, name, personal ? () => get().plan === plan : undefined);
          options.record('group_joined');
        }),
      leaveShared: () =>
        coordinate(async () => {
          const previous = shared.session;
          if (!previous) return;
          const personal = await personalPlan();
          if (shared.session !== previous)
            throw new Error('Active plan changed. Open the invite again.');
          await shared.leave();
          assertDataMutable();
          await restorePlan(personal);
        }),
      deleteGroupIdentity: (invite) =>
        coordinate(async () => {
          const { baseUrl, token } = parseInvite(invite);
          const previous = shared.session;
          const restoring = previous?.baseUrl === baseUrl && previous.token === token;
          const personal = restoring ? await personalPlan() : undefined;
          if (restoring && shared.session !== previous)
            throw new Error('Active plan changed. Open the invite again.');
          await shared.deleteGroupIdentity(invite);
          if (personal && !shared.session) {
            assertDataMutable();
            await restorePlan(personal);
          }
        }),
      deleteAllGroupData: (afterErase) =>
        coordinate(async () => {
          assertDataMutable();
          deletingAll = true;
          deletionEpoch++;
          try {
            await shared.deleteAllMemberships(async () => {
              await planWrites;
              await writeState('personalPlan', []);
              await writeState('installationId', null);
              await writeState(GROUP_ACCESS_RECOVERY, null);
              set({ plan: [] });
              // Explicit deletion must clear disk even if restoration could not read it.
              await options.flushPlan([]);
              await afterErase?.();
            });
          } finally {
            deletingAll = false;
          }
        }),
      reportContent: (report) => shared.reportContent(report),
      prepareForRestart: async () => {
        assertDataMutable();
        const epoch = deletionEpoch;
        if (!get().ready || !options.planReadable())
          throw new Error('Could not save your plan. Try again before restarting.');
        await options.flushPlan();
        await options.flushVisibility();
        // Provider edits are already durable; rewriting here could undo another tab's save.
        if (!options.editPlan) await savePlanRecord('plan', get().plan, epoch);
        await shared.flushForRestart();
      },
      memberSafety: (action, memberId) => shared.memberSafety(action, memberId),
      syncShared: async () => {
        shared.recover();
        await shared.sync();
      },
      discardRejectedChanges: () => shared.discardRejectedChanges(),
      retryOnlineActions: () => shared.retryOnlineActions(),
      renameMember: (name) => shared.renameMember(name),
      startRatingRound: (venueId, venueName) => shared.startRatingRound(venueId, venueName),
      voteRating: (roundId, score) => shared.voteRating(roundId, score),
      revealRatingRound: (roundId) => shared.revealRatingRound(roundId),
      saveRoute: (name, routePlan) =>
        coordinate(async () => {
          assertDataMutable();
          const epoch = deletionEpoch;
          assertShareableRoute(routePlan);
          if (!shared.session) {
            const plan = get().plan;
            await savePersonalPlan(plan, epoch);
            assertDataMutable(epoch);
            await shared.create(plan, options.profileName(), () => get().plan === plan);
            options.record('group_created');
          }
          assertDataMutable(epoch);
          const result = await shared.saveRoute(name, routePlan);
          options.record('route_saved');
          return result;
        }),
      removeRoute: (id) => shared.removeRoute(id),
    };
  });
}
