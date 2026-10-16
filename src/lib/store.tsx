import { useLocalUsage } from "./local-usage";
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { AppState, Platform } from "react-native";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import type { Catalogue, Venue, Offer, PlannedBeer } from "./domain";
import { restoreState } from "./restore-state";
import { readState, writeState } from "./storage";
import seed from "../data/catalogue.json";
import { publicOffer, publicPlannedBeer } from "./public-prices";
import {
  SharedQueueSync,
  type SharedStatus,
  type SavedGroup,
} from "./shared-queue";
import type {
  GroupMember,
  GroupRatingRound,
  SavedGroupRoute,
} from "./shared-protocol";
import type { RoutePlan } from "./routes";
function publicCatalogue(catalogue: Catalogue): Catalogue {
  return {
    ...catalogue,
    venues: catalogue.venues.map((venue) => ({
      ...venue,
      offers: venue.offers.map(publicOffer),
    })),
  };
}

type Store = {
  catalogue: Catalogue;
  plan: PlannedBeer[];
  ready: boolean;
  refreshing: boolean;
  message: string;
  refresh: () => Promise<void>;
  add: (v: Venue, o: Offer) => boolean;
  remainingSlots: number;
  toggle: (id: string) => void;
  remove: (id: string) => void;
  note: (id: string, note: string) => void;
  move: (id: string, delta: number) => void;
  clearDone: () => void;
  shared: boolean;
  readonly: boolean;
  viewShareUrl: string;
  createViewLink: () => Promise<string>;
  setCurrentBar: (venueId: string | null) => Promise<void>;
  checkIn: (venueId: string | null) => Promise<void>;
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
  saveRoute: (
    name: string,
    plan: RoutePlan,
  ) => Promise<{ route: SavedGroupRoute; invite: string }>;
  removeRoute: (id: string) => Promise<void>;
};
const C = createContext<Store | null>(null);
export function StoreProvider({ children }: { children: React.ReactNode }) {
  const usage = useLocalUsage();
  const [catalogue, setCatalogue] = useState<Catalogue>(() =>
      publicCatalogue(seed as unknown as Catalogue),
    ),
    [plan, setPlan] = useState<PlannedBeer[]>([]),
    [ready, setReady] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [message, setMessage] = useState("Saved prices"),
    [storageMessage, setStorageMessage] = useState("");
  const planReadable = useRef(false);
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
      if (!local.planReadable) setStorageMessage("Saved plan could not be read. This session’s personal edits cannot be saved; your stored plan is preserved.");
      try {
        if (local.catalogue?.venues?.length) setCatalogue(publicCatalogue(local.catalogue));
      } catch { /* A damaged price cache must not discard the saved plan. */ }
      if (local.plan) setPlan(local.plan.map(publicPlannedBeer));
      try {
        const personal = await shared.hydrate();
        if (live && personal) setPlan(personal.map(publicPlannedBeer));
      } catch {
        if (live) setStorageMessage("Could not restore saved groups. Check this browser’s storage settings before joining again.");
      }
    };
    void restore().catch(() => {
      planReadable.current = false;
      if (live) setStorageMessage("Could not restore Tonight. Your stored plan is preserved; this session’s personal edits cannot be saved.");
    }).finally(() => { if (live) setReady(true); });
    return () => {
      live = false;
    };
  }, [shared]);
  useEffect(() => {
    if (ready && planReadable.current)
      writes.current = writes.current
        .catch(() => {})
        .then(() => writeState("plan", plan))
        .catch(() => setStorageMessage("Could not save Tonight on this device. Keep the app open and check available storage."));
  }, [plan, ready]);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const base =
        Platform.OS === "web" &&
        typeof window !== "undefined" &&
        !["localhost", "127.0.0.1"].includes(window.location.hostname)
          ? window.location.origin
          : Constants.expoConfig?.extra?.apiUrl;
      const r = await fetch(base + "/api/catalogue?full=1", {
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) throw new Error("Unavailable");
      const c = (await r.json()) as Catalogue;
      if (
        !Array.isArray(c.venues) ||
        !c.venues.length ||
        !c.venues.every(
          (v) =>
            v.id &&
            v.name &&
            Array.isArray(v.offers) &&
            v.offers.every((o) => o.price > 0 && o.ml > 0),
        )
      )
        throw new Error("Invalid data");
      const cleaned = publicCatalogue(c);
      setCatalogue(cleaned);
      setMessage("Prices synced");
      try { await writeState("catalogue", cleaned); }
      catch { setStorageMessage("Latest prices loaded, but could not be saved for offline use. Check available storage."); }
    } catch {
      setMessage("Offline · saved prices");
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    if (!ready) return;
    const initial = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 5 * 60000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh();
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
      Platform.OS === "web" &&
      typeof document !== "undefined" &&
      typeof window !== "undefined";
    const foreground = () =>
      browser
        ? document.visibilityState !== "hidden" && navigator.onLine !== false
        : AppState.currentState == null || AppState.currentState === "active";
    const update = () => shared.setActive(foreground());
    const online = () => {
      if (foreground()) shared.recover();
      update();
    };
    update();
    const sub = AppState.addEventListener("change", update);
    if (browser) {
      document.addEventListener("visibilitychange", update);
      window.addEventListener("online", online);
      window.addEventListener("offline", update);
    }
    return () => {
      sub.remove();
      if (browser) {
        document.removeEventListener("visibilitychange", update);
        window.removeEventListener("online", online);
        window.removeEventListener("offline", update);
      }
      shared.setActive(false);
    };
  }, [ready, shared]);
  const add = useCallback(
    (v: Venue, o: Offer) => {
      if (shared.readonly) throw new Error("This group is view-only.");
      const item: PlannedBeer = publicPlannedBeer({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        venueId: v.id,
        venue: v.name,
        beer: o.beer,
        price: o.price,
        ml: o.ml,
        done: false,
        note: "",
        condition: o.condition,
        source: o.source,
        sourceKind: o.sourceKind,
        addedAt: new Date().toISOString(),
      });
      if (shared.session && !shared.add(item)) return false;
      if (!shared.session) setPlan((p) => [...p, item]);
      usage.record("beer_added");
      if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
      return true;
    },
    [shared, usage],
  );
  const value: Store = {
    catalogue,
    plan,
    ready,
    refreshing,
    message: storageMessage || message,
    refresh,
    add,
    remainingSlots: shared.session ? shared.remainingSlots : Infinity,
    toggle: (id) => {
      if (shared.readonly) throw new Error("This group is view-only.");
      const item = plan.find((x) => x.id === id);
      if (shared.session && item) shared.patch(id, { done: !item.done });
      else
        setPlan((p) =>
          p.map((x) => (x.id === id ? { ...x, done: !x.done } : x)),
        );
    },
    remove: (id) => {
      if (shared.session) shared.remove(id);
      else setPlan((p) => p.filter((x) => x.id !== id));
    },
    note: (id, note) => {
      if (shared.session) shared.patch(id, { note });
      else setPlan((p) => p.map((x) => (x.id === id ? { ...x, note } : x)));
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
    clearDone: () => {
      if (shared.readonly) throw new Error("This group is view-only.");
      if (shared.session)
        plan.filter((x) => x.done).forEach((x) => shared.remove(x.id));
      else setPlan((p) => p.filter((x) => !x.done));
    },
    shared: !!shared.session,
    readonly: shared.readonly,
    viewShareUrl: shared.viewShareUrl,
    createViewLink: () => shared.createViewLink(),
    setCurrentBar: (venueId) => shared.setCurrentBar(venueId),
    checkIn: (venueId) => shared.checkIn(venueId),
    savedGroups: shared.savedGroups,
    sharedStatus: shared.status,
    shareUrl: shared.shareUrl,
    pendingChanges: shared.pending,
    sharedError: shared.error,
    createShared: async (name) => {
      if (!shared.session) await writeState("personalPlan", plan);
      await shared.create(plan, name);
      usage.record("group_created");
      return shared.shareUrl;
    },
    joinShared: async (invite, name) => {
      if (!shared.session) await writeState("personalPlan", plan);
      await shared.join(invite, name);
      usage.record("group_joined");
    },
    leaveShared: async () => {
      const personal = await readState<PlannedBeer[]>("personalPlan");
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
    memberName: shared.session?.memberName || "",
    isGroupAdmin:
      !shared.readonly &&
      !!shared.session?.adminToken &&
      shared.session.memberId ===
        shared.session.snapshot.metadata?.adminMemberId,
    renameMember: (name) => shared.renameMember(name),
    startRatingRound: (venueId, venueName) =>
      shared.startRatingRound(venueId, venueName),
    voteRating: (roundId, score) => shared.voteRating(roundId, score),
    revealRatingRound: (roundId) => shared.revealRatingRound(roundId),
    sharedRoutes: shared.session?.snapshot.metadata?.routes || [],
    saveRoute: async (name, routePlan) => {
      if (!shared.session) {
        await writeState("personalPlan", plan);
        await shared.create(plan);
        usage.record("group_created");
      }
      const result = await shared.saveRoute(name, routePlan);
      usage.record("route_saved");
      return result;
    },
    removeRoute: (id) => shared.removeRoute(id),
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useStore() {
  const v = useContext(C);
  if (!v) throw new Error("StoreProvider missing");
  return v;
}
