import { Card } from "@/components/ui/card";
import { useLocalUsage } from "@/lib/local-usage";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, View } from "react-native";
import {
  Screen,
  ScreenHeader,
  ScreenScroll,
  EmptyState,
} from "@/components/screen";
import { router, useLocalSearchParams } from "expo-router";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  ArrowUpDown,
  Check,
  Footprints,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import RouteMap from "@/components/route-map";
import RouteShareButton from "@/components/route-share-button";
import type { SavedGroupRoute } from "@/lib/shared-protocol";
import { isRoutePlan, savedRouteInvite } from "@/lib/route-sharing";
import { useStore } from "@/lib/store";
import { getPosition } from "@/lib/location";
import { conditionLabel } from "@/lib/copy";
import { money, perHalf, type Venue } from "@/lib/domain";
import {
  localPlaces,
  OSLO_PLACES,
  planBeerRoute,
  searchOsloPlaces,
  walkingDirectionsUrl,
  withinOslo,
  type RoutePlace,
  type RoutePlan,
} from "@/lib/routes";

export default function RoutePlannerScreen() {
  const { saved } = useLocalSearchParams<{ saved?: string }>(),
    store = useStore();
  const savedId = Array.isArray(saved) ? saved[0] : saved;
  const route = savedId
    ? store.sharedRoutes.find((r) => r.id === savedId)
    : undefined;
  if (savedId && (!route || !isRoutePlan(route.plan)))
    return (
      <Screen>
        <ScreenHeader title="Saved route" />
        <ScreenScroll>
          <EmptyState
            title="Route unavailable"
            description={
              !store.ready || store.sharedStatus === "syncing"
                ? "Loading your queue…"
                : "This route is not available in the current queue."
            }
          />
          <Button variant="outline" onPress={() => void store.syncShared()}>
            <Text>Refresh queue</Text>
          </Button>
          <Button variant="ghost" onPress={() => router.replace("/route")}>
            <Text>Plan a new route</Text>
          </Button>
        </ScreenScroll>
      </Screen>
    );
  return <RoutePlanner key={route?.id || "new"} initialSaved={route} />;
}
function RoutePlanner({ initialSaved }: { initialSaved?: SavedGroupRoute }) {
  const usage = useLocalUsage();
  const { catalogue, add, shared, shareUrl, saveRoute, readonly, remainingSlots, sharedError } = useStore();
  const initialPlan = initialSaved?.plan;
  const [start, setStart] = useState<RoutePlace>(
      initialPlan?.start || OSLO_PLACES[0],
    ),
    [end, setEnd] = useState<RoutePlace>(initialPlan?.end || OSLO_PLACES[1]);
  const [spacing, setSpacing] = useState(
    initialPlan
      ? (initialPlan.minSpacingMeters ??
          (initialPlan.mode === "spread" ? 500 : 0))
      : 500,
  );
  const [stops, setStops] = useState(initialPlan?.requestedStops || 3),
    [extra, setExtra] = useState(
      initialPlan ? initialPlan.maxExtraSeconds / 60 : 10,
    ),
    [exact, setExact] = useState(false),
    [plan, setPlan] = useState<RoutePlan | undefined>(initialPlan),
    [busy, setBusy] = useState(false),
    [gpsBusy, setGpsBusy] = useState(false),
    [error, setError] = useState(""),
    [added, setAdded] = useState(false),
    [startValid, setStartValid] = useState(true),
    [endValid, setEndValid] = useState(true);
  const [routeName, setRouteName] = useState(initialSaved?.name || ""),
    [saving, setSaving] = useState(false),
    [savedId, setSavedId] = useState(initialSaved?.id || ""),
    [savedInvite, setSavedInvite] = useState("");
  const version = useRef(0);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  function invalidate() {
    version.current++;
    request.current?.abort();
    setBusy(false);
    setPlan(undefined);
    setAdded(false);
    setError("");
    setSavedId("");
    setSavedInvite("");
    setRouteName("");
  }
  async function locate() {
    setGpsBusy(true);
    setError("");
    try {
      const p = await getPosition();
      if (!withinOslo(p))
        throw new Error(
          "Your position is outside the Oslo area. Choose a place to start.",
        );
      invalidate();
      setStartValid(true);
      setStart({
        id: "gps",
        name: "My position",
        detail: "Current GPS location",
        ...p,
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not find your location.",
      );
    } finally {
      setGpsBusy(false);
    }
  }
  async function findRoute() {
    usage.record("route_started");
    version.current++;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setAdded(false);
    setPlan(undefined);
    setSavedId("");
    setSavedInvite("");
    try {
      const result = await planBeerRoute({
        start,
        end,
        venues: catalogue.venues,
        stopCount: stops,
        maxExtraMinutes: extra,
        exactHalf: exact,
        minSpacingMeters: spacing,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setPlan(result);
        usage.record("route_completed");
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          e instanceof Error
            ? e.message
            : "Could not plan that walk. Try again.",
        );
        usage.record("route_failed");
      }
    } finally {
      if (request.current === controller) setBusy(false);
    }
  }
  async function save() {
    if (!plan || readonly) return;
    const savingVersion = version.current;
    setSaving(true);
    setError("");
    try {
      const result = await saveRoute(
        routeName.trim() || plan.start.name + " → " + plan.end.name,
        plan,
      );
      if (savingVersion === version.current) {
        setSavedId(result.route.id);
        setSavedInvite(savedRouteInvite(result.invite, result.route.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the route.");
    } finally {
      setSaving(false);
    }
  }
  let invite = savedInvite;
  try {
    if (!invite && savedId && shareUrl)
      invite = savedRouteInvite(shareUrl, savedId);
  } catch {}
  const total = plan?.stops.reduce((n, s) => n + s.offer.price, 0) || 0;
  return (
    <Screen>
      <ScreenHeader title="Route planner" />
      <ScreenScroll>
        <Text className="text-sm leading-6 text-muted-foreground">
          Choose your walk. We’ll find beer stops along the way.
        </Text>
        <Card className="gap-0 mt-5 gap-3 rounded-2xl border border-border bg-white p-4">
          <PlacePicker
            key={"start-" + start.id + start.latitude + start.longitude}
            label="Start"
            value={start}
            venues={catalogue.venues}
            onValidityChange={setStartValid}
            onEdit={invalidate}
            onChange={(p) => {
              invalidate();
              setStart(p);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={gpsBusy || busy}
            accessibilityLabel="Use my position as route start"
            onPress={() => void locate()}
          >
            {gpsBusy ? (
              <ActivityIndicator color="#6A0DAD" />
            ) : (
              <LocateFixed size={16} color="#6A0DAD" />
            )}
            <Text>{gpsBusy ? "Locating…" : "Start from my position"}</Text>
          </Button>
          <View className="items-end">
            <Button
              variant="ghost"
              size="sm"
              accessibilityLabel="Swap start and finish"
              onPress={() => {
                invalidate();
                setStartValid(true);
                setEndValid(true);
                setStart(end);
                setEnd(start);
              }}
            >
              <ArrowUpDown size={16} color="#75647D" />
              <Text>Swap</Text>
            </Button>
          </View>
          <PlacePicker
            key={"end-" + end.id + end.latitude + end.longitude}
            label="Finish"
            value={end}
            venues={catalogue.venues}
            onValidityChange={setEndValid}
            onEdit={invalidate}
            onChange={(p) => {
              invalidate();
              setEnd(p);
            }}
          />
        </Card>
        <Card className="gap-0 mt-4 rounded-2xl border border-border bg-white p-4">
          <View className="flex-row flex-wrap items-center justify-between gap-4">
            <View>
              <Text className="font-semibold">Beer stops</Text>
              <Text className="mt-1 text-xs text-muted-foreground">
                Up to {stops}, one beer at each
              </Text>
            </View>
            <View className="flex-row items-center gap-3">
              <Button
                size="icon"
                variant="outline"
                disabled={stops <= 1}
                accessibilityLabel="Fewer beer stops"
                onPress={() => {
                  invalidate();
                  setStops(stops - 1);
                }}
              >
                <Minus size={17} color="#6A0DAD" />
              </Button>
              <Text className="text-xl font-bold">{stops}</Text>
              <Button
                size="icon"
                variant="outline"
                disabled={stops >= 5}
                accessibilityLabel="More beer stops"
                onPress={() => {
                  invalidate();
                  setStops(stops + 1);
                }}
              >
                <Plus size={17} color="#6A0DAD" />
              </Button>
            </View>
          </View>
          <Text className="mt-5 font-semibold">Stops along the way</Text>
          <ToggleGroup
            type="single"
            value={String(spacing)}
            accessibilityLabel="Stop selection"
            onValueChange={(v) => {
              if (v) {
                invalidate();
                setSpacing(Number(v));
              }
            }}
            variant="outline"
            className="mt-3 w-full"
          >
            {[
              { label: "Spread out", value: 500 },
              { label: "Cheapest", value: 0 },
            ].map((option, i) => (
              <ToggleGroupItem
                key={option.value}
                value={String(option.value)}
                isFirst={i === 0}
                isLast={i === 1}
                className="min-h-11 flex-1"
              >
                <Text>{option.label}</Text>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {spacing > 0 && (
            <Text className="mt-2 text-xs text-muted-foreground">
              At least {spacing} m walking between bars
            </Text>
          )}
          <Text className="mt-5 font-semibold">Extra walking</Text>
          <Text className="mt-1 text-xs text-muted-foreground">
            Compared with walking straight to your finish
          </Text>
          <ToggleGroup
            type="single"
            value={String(extra)}
            accessibilityLabel="Extra walking time"
            onValueChange={(v) => {
              if (v) {
                invalidate();
                setExtra(Number(v));
              }
            }}
            variant="outline"
            className="mt-3 w-full"
          >
            {[5, 10, 20, 30].map((n, i) => (
              <ToggleGroupItem
                key={n}
                value={String(n)}
                isFirst={i === 0}
                isLast={i === 3}
                accessibilityLabel={n + " minutes extra walking"}
                className="min-h-11 flex-1 px-2"
              >
                <Text>+{n} min</Text>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <View className="mt-5 flex-row items-center gap-3">
            <Checkbox
              nativeID="route-half"
              accessibilityLabel="Only actual 0.5 L glasses"
              checked={exact}
              onCheckedChange={(v) => {
                invalidate();
                setExact(v);
              }}
            />
            <Label
              nativeID="route-half-label"
              htmlFor="route-half"
              className="flex-1"
              onPress={() => {
                invalidate();
                setExact(!exact);
              }}
            >
              Only actual 0.5 L glasses
            </Label>
          </View>
        </Card>
        {!!sharedError && <Text accessibilityRole="alert" className="mt-4 text-sm text-destructive">{sharedError}</Text>}
        {error ? (
          <Text
            accessibilityRole="alert"
            className="mt-4 rounded-xl bg-white p-4 text-sm text-destructive"
          >
            {error}
          </Text>
        ) : null}
        <Button
          className="mt-4"
          disabled={busy || gpsBusy || !startValid || !endValid}
          onPress={() => void findRoute()}
        >
          {busy ? (
            <ActivityIndicator color="white" />
          ) : (
            <Footprints size={19} color="white" />
          )}
          <Text>
            {busy ? "Finding your walking route…" : "Find my beer walk"}
          </Text>
        </Button>
        {busy && (
          <Button
            variant="ghost"
            className="mt-2"
            onPress={() => {
              request.current?.abort();
              setBusy(false);
            }}
          >
            <X size={15} color="#75647D" />
            <Text>Cancel</Text>
          </Button>
        )}
        {plan && (
          <>
            <View className="mt-6 rounded-2xl bg-primary p-5">
              <Text className="mt-2 text-2xl font-bold text-white">
                {(plan.walk.distance / 1000).toFixed(1)} km ·{" "}
                {Math.ceil(plan.walk.duration / 60)} min
              </Text>
              <Text className="mt-2 text-sm text-white/80">
                {plan.stops.length} beer{" "}
                {plan.stops.length === 1 ? "stop" : "stops"} ·{" "}
                {Math.ceil(
                  Math.max(0, plan.walk.duration - plan.direct.duration) / 60,
                )}{" "}
                min extra walking
              </Text>
              <Text className="mt-3 text-lg font-semibold text-accent">
                {money(total)} kr for the beers
              </Text>
              <Text className="mt-1 text-xs text-white/70">
                Actual serving prices · walking time excludes stops
              </Text>
            </View>
            <View className="mt-4 h-80 overflow-hidden rounded-2xl border border-border">
              <RouteMap
                start={plan.start}
                end={plan.end}
                plan={plan}
                onStop={(id) => {
                  const stop = plan.stops.find((s) => s.venue.id === id);
                  router.push({
                    pathname: "/venue/[id]",
                    params: { id, ...(stop ? { offer: stop.offer.id } : {}) },
                  });
                }}
              />
            </View>
            {plan.stops.length < plan.requestedStops && (
              <Text className="mt-4 text-sm leading-6 text-muted-foreground">
                {(plan.minSpacingMeters || 0) > 0
                  ? plan.stops.length
                    ? "Only " +
                      plan.stops.length +
                      " spaced " +
                      (plan.stops.length === 1 ? "stop fits" : "stops fit") +
                      ". Try Cheapest or more extra walking."
                    : "No spaced stops fit. Try Cheapest, more extra walking or a different finish."
                  : plan.stops.length
                    ? "Fewer stops fit than requested. Try more extra walking."
                    : "No priced stops fit. Try more extra walking or a different finish."}
              </Text>
            )}
            <View className="mt-4 gap-3">
              <Endpoint label="A" place={plan.start} />
              {plan.stops.map((s, i) => (
                <Card
                  key={s.venue.id}
                  className="gap-0 rounded-2xl border border-border bg-white p-4"
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      "Route stop " + (i + 1) + ": " + s.venue.name
                    }
                    onPress={() =>
                      router.push({
                        pathname: "/venue/[id]",
                        params: { id: s.venue.id, offer: s.offer.id },
                      })
                    }
                  >
                    <View className="flex-row gap-3">
                      <View className="h-8 w-8 items-center justify-center rounded-full bg-primary">
                        <Text className="font-bold text-white">{i + 1}</Text>
                      </View>
                      <View className="flex-1">
                        <Text className="font-bold">{s.venue.name}</Text>
                        <Text className="mt-1 text-sm text-muted-foreground">
                          {s.offer.beer}
                        </Text>
                        <Text className="mt-2 text-sm font-semibold">
                          {money(perHalf(s.offer))} kr / 0.5 L
                        </Text>
                        {s.offer.ml !== 500 && (
                          <Text className="mt-1 text-xs text-muted-foreground">
                            Pay {money(s.offer.price)} kr for{" "}
                            {s.offer.ml / 1000} L
                          </Text>
                        )}
                        {!!conditionLabel(s.offer.condition) && (
                          <Text className="mt-2 text-xs text-muted-foreground">
                            {conditionLabel(s.offer.condition)}
                          </Text>
                        )}
                        <Text className="mt-2 text-xs text-muted-foreground">
                          {s.venue.address}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                </Card>
              ))}
              <Endpoint label="B" place={plan.end} />
            </View>
            <Button
              variant="outline"
              className="mt-4"
              onPress={() => void Linking.openURL(walkingDirectionsUrl(plan))}
            >
              <Footprints size={17} color="#6A0DAD" />
              <Text>Open walking directions</Text>
            </Button>
            {!readonly && plan.stops.length > 0 && (
              <Button
                className="mt-3"
                disabled={added}
                onPress={() => {
                  if (plan.stops.length > remainingSlots) {
                    setError(`This group has room for ${remainingSlots} more beers. Start a new group to add this route.`);
                    return;
                  }
                  setAdded(plan.stops.every((s) => add(s.venue, s.offer)));
                }}
              >
                {added ? (
                  <Check size={17} color="white" />
                ) : (
                  <Plus size={17} color="white" />
                )}
                <Text>
                  {added ? "Added to Tonight" : "Add these beers to Tonight"}
                </Text>
              </Button>
            )}
            {!readonly && (
              <Card className="gap-0 mt-5 gap-3 rounded-2xl border border-border bg-white p-4">
                <Text className="font-semibold">Save this route</Text>
                <Input
                  accessibilityLabel="Saved route name"
                  maxLength={100}
                  editable={!savedId && !saving}
                  value={routeName}
                  onChangeText={setRouteName}
                  placeholder={plan.start.name + " → " + plan.end.name}
                />
                <Button
                  disabled={saving || !!savedId}
                  onPress={() => void save()}
                >
                  {saving ? (
                    <ActivityIndicator color="white" />
                  ) : savedId ? (
                    <Check size={16} color="white" />
                  ) : (
                    <Plus size={16} color="white" />
                  )}
                  <Text>
                    {saving
                      ? "Saving…"
                      : savedId
                        ? "Saved to queue"
                        : shared
                          ? "Save to queue"
                          : "Save with friends"}
                  </Text>
                </Button>
                {!shared && !savedId && (
                  <Text className="text-xs text-muted-foreground">
                    Creates a shared queue from Tonight. Friends with the link
                    can join.
                  </Text>
                )}
                {!!savedId && (
                  <RouteShareButton
                    invite={invite}
                    name={routeName || plan.start.name + " → " + plan.end.name}
                  />
                )}
              </Card>
            )}
            {readonly && !!savedId && (
              <View className="mt-5">
                <RouteShareButton
                  invite={invite}
                  name={routeName || plan.start.name + " → " + plan.end.name}
                />
              </View>
            )}
            <Text className="mt-4 text-xs leading-5 text-muted-foreground">
              Prices use conditions valid when you plan. Recheck timed offers
              before ordering; bar opening times are not checked.
            </Text>
          </>
        )}
        <Text className="mt-6 text-xs leading-5 text-muted-foreground">
          Routing: FOSSGIS / OSRM · Places: Photon · © OpenStreetMap
        </Text>
        <View className="mt-2 flex-row gap-4">
          <Pressable
            onPress={() =>
              void Linking.openURL("https://www.openstreetmap.org/copyright")
            }
          >
            <Text className="text-xs underline">Map attribution</Text>
          </Pressable>
          <Pressable
            onPress={() =>
              void Linking.openURL("https://www.openstreetmap.org/fixthemap")
            }
          >
            <Text className="text-xs underline">Fix the map</Text>
          </Pressable>
        </View>
      </ScreenScroll>
    </Screen>
  );
}
function Endpoint({ label, place }: { label: string; place: RoutePlace }) {
  return (
    <View className="flex-row items-center gap-3 px-2 py-2">
      <View className="h-8 w-8 items-center justify-center rounded-full bg-accent">
        <Text className="font-bold text-primary">{label}</Text>
      </View>
      <Text className="flex-1 text-sm font-semibold">{place.name}</Text>
    </View>
  );
}
function PlacePicker({
  label,
  value,
  onChange,
  venues,
  onValidityChange,
  onEdit,
}: {
  label: string;
  value: RoutePlace;
  onChange: (p: RoutePlace) => void;
  venues: Venue[];
  onValidityChange: (valid: boolean) => void;
  onEdit: () => void;
}) {
  const [text, setText] = useState(value.name),
    [editing, setEditing] = useState(false),
    [remote, setRemote] = useState<RoutePlace[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const choices = useMemo(() => {
    const all = [...remote, ...localPlaces(text, venues)],
      seen = new Set<string>();
    return all
      .filter((p) => {
        const key =
          p.name + "|" + p.latitude.toFixed(4) + "|" + p.longitude.toFixed(4);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);
  }, [remote, text, venues]);
  async function search() {
    if (text.trim().length < 2) return;
    pending.current?.abort();
    const c = new AbortController();
    pending.current = c;
    setBusy(true);
    setError("");
    setEditing(true);
    try {
      const places = await searchOsloPlaces(text, c.signal);
      if (!c.signal.aborted) {
        setRemote(places);
        if (!places.length)
          setError("No Oslo places found. Try a street, station or bar.");
      }
    } catch (e) {
      if (!c.signal.aborted)
        setError(e instanceof Error ? e.message : "Place search unavailable.");
    } finally {
      if (pending.current === c) setBusy(false);
    }
  }
  function select(p: RoutePlace) {
    onValidityChange(true);
    pending.current?.abort();
    setBusy(false);
    onChange(p);
    setText(p.name);
    setEditing(false);
    setRemote([]);
    setError("");
  }
  return (
    <View>
      <Text className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </Text>
      <View className="flex-row items-center gap-2">
        <Input
          className="flex-1"
          accessibilityLabel={label + " place"}
          placeholder="Address, station or bar"
          value={text}
          onFocus={() => setEditing(true)}
          onChangeText={(v) => {
            onEdit();
            onValidityChange(v === value.name);
            pending.current?.abort();
            setBusy(false);
            setText(v);
            setRemote([]);
            setError("");
            setEditing(true);
          }}
          returnKeyType="search"
          onSubmitEditing={() => void search()}
        />
        <Button
          variant="outline"
          size="icon"
          accessibilityLabel={"Search Oslo places for " + label.toLowerCase()}
          disabled={busy || text.trim().length < 2}
          onPress={() => void search()}
        >
          {busy ? (
            <ActivityIndicator color="#6A0DAD" />
          ) : (
            <Search size={18} color="#6A0DAD" />
          )}
        </Button>
      </View>
      {!editing && !!value.detail && (
        <Text className="mt-1 text-xs text-muted-foreground">
          {value.detail}
        </Text>
      )}
      {editing && (
        <View className="mt-2 overflow-hidden rounded-xl border border-border">
          {choices.map((p) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                "Choose " + p.name + " as " + label.toLowerCase()
              }
              key={p.id}
              className="flex-row items-center gap-2 border-b border-border bg-background px-3 py-3"
              onPress={() => select(p)}
            >
              <MapPin size={14} color="#75647D" />
              <View className="flex-1">
                <Text className="text-sm font-semibold">{p.name}</Text>
                {!!p.detail && (
                  <Text className="mt-1 text-xs text-muted-foreground">
                    {p.detail}
                  </Text>
                )}
              </View>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            className="min-h-11 justify-center px-3 py-3"
            onPress={() => {
              pending.current?.abort();
              setBusy(false);
              setText(value.name);
              setEditing(false);
              setRemote([]);
              onValidityChange(true);
            }}
          >
            <Text className="text-xs text-muted-foreground">
              Keep {value.name}
            </Text>
          </Pressable>
        </View>
      )}
      {error ? (
        <Text className="mt-2 text-xs text-destructive">{error}</Text>
      ) : null}
    </View>
  );
}
