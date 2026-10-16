import React, { useState, useMemo, useEffect } from "react";
import {
  View,
  ScrollView,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  Image,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { contentStyle, EmptyState } from "@/components/screen";
import { getPosition, type Position } from "@/lib/location";
import {
  MapPin,
  List,
  CheckCheck,
  Beer,
  RefreshCw,
  Search,
  LocateFixed,
  Info,
  Trash2,
  ChevronUp,
  ChevronDown,
  Route,
  SlidersHorizontal,
  BookOpen,
  X,
  Ellipsis,
} from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import BeerMap from "@/components/beer-map";
import { VenueCard } from "@/components/venue-card";
import { useStore } from "@/lib/store";
import { cheapest, perHalf, money, distanceKm, type Venue } from "@/lib/domain";
import SavedRoutes from "@/components/saved-routes";
import SavedGroups from "@/components/saved-groups";
import CurrentBar from "@/components/current-bar";
import { queueVisits, queueRouteKey } from "@/lib/queue-route";
import { GroupRatings } from "@/components/group-ratings";
import { SharedQueueControls } from "@/components/shared-queue-controls";
import { conditionLabel, needsSyncNotice } from "@/lib/copy";
type Tab = "map" | "list" | "tonight";
export default function Home() {
  const {
    catalogue,
    plan,
    ready,
    refreshing,
    refresh,
    message,
    toggle,
    remove,
    note,
    move,
    clearDone,
    readonly,
  } = useStore();
  const params = useLocalSearchParams<{ venue?: string; view?: string }>();
  const [nearby, setNearby] = useState(false),
    [radius, setRadius] = useState(2),
    [locating, setLocating] = useState(false),
    [focus, setFocus] = useState<Position>(),
    [mapTarget, setMapTarget] = useState<Venue>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("map"),
    [query, setQuery] = useState(""),
    [regular, setRegular] = useState(false),
    [exact, setExact] = useState(false),
    [time, setTime] = useState("now"),
    [max, setMax] = useState(150),
    [selected, setSelected] = useState<string>(),
    [position, setPosition] = useState<{
      latitude: number;
      longitude: number;
    }>(),
    [locationMessage, setLocationMessage] = useState(""),
    [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const date = useMemo(() => {
    const now = new Date(clock);
    if (time === "now") return now;
    const oslo = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Oslo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const day = new Date(oslo + "T12:00:00Z");
    const parts = new Intl.DateTimeFormat("en", {
      timeZone: "Europe/Oslo",
      timeZoneName: "longOffset",
    }).formatToParts(day);
    const offset = parts
      .find((x) => x.type === "timeZoneName")!
      .value.replace("GMT", "");
    return new Date(oslo + "T" + time + ":00:00" + offset);
  }, [clock, time]);
  const points = useMemo(
    () =>
      catalogue.venues
        .map((venue) => ({
          venue,
          offer: cheapest(venue, date, regular, exact),
        }))
        .filter(
          (
            p,
          ): p is {
            venue: typeof p.venue;
            offer: NonNullable<typeof p.offer>;
          } => !!p.offer,
        )
        .filter(
          (p) =>
            perHalf(p.offer) <= max &&
            [p.venue.name, p.venue.address, p.offer.beer]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase()),
        )
        .map((p) => ({
          ...p,
          distance:
            position && p.venue.latitude != null && p.venue.longitude != null
              ? distanceKm(position, {
                  latitude: p.venue.latitude,
                  longitude: p.venue.longitude,
                })
              : undefined,
        }))
        .filter(
          (p) => !nearby || (p.distance !== undefined && p.distance <= radius),
        )
        .sort(
          (a, b) =>
            perHalf(a.offer) - perHalf(b.offer) ||
            (a.distance ?? 0) - (b.distance ?? 0),
        ),
    [catalogue, date, regular, exact, max, query, position, nearby, radius],
  );
  const unpricedTarget =
    mapTarget && !query.trim() && !cheapest(mapTarget, date, regular, exact)
      ? mapTarget
      : undefined;
  const active = points.find((p) => p.venue.id === selected);
  useEffect(() => {
    if (!params.view && !params.venue) return;
    const timer = setTimeout(() => {
      if (
        params.view === "tonight" ||
        params.view === "map" ||
        params.view === "list"
      )
        setTab(params.view);
      if (params.venue) {
        const venue = catalogue.venues.find((v) => v.id === params.venue);
        setSelected(params.venue);
        setMapTarget(venue);
        setTab("map");
        setQuery("");
        setMax(999);
        setRegular(false);
        setExact(false);
        setNearby(false);
        setTime("now");
        if (venue?.latitude != null && venue.longitude != null)
          setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      }
      router.setParams({ venue: undefined, view: undefined });
    }, 0);
    return () => clearTimeout(timer);
  }, [params.venue, params.view, catalogue]);
  async function locate(enableNearby = false) {
    setLocating(true);
    setLocationMessage("");
    try {
      const p = await getPosition();
      setPosition(p);
      setFocus(p);
      if (enableNearby) setNearby(true);
    } catch (error) {
      setLocationMessage(
        error instanceof Error
          ? error.message
          : "Could not locate you. Try again.",
      );
    } finally {
      setLocating(false);
    }
  }
  const hasQueueMap =
    queueRouteKey(queueVisits(plan, catalogue.venues)) !== "[]";
  const total = plan.reduce((n, p) => n + p.price, 0),
    done = plan.filter((p) => p.done).length;
  if (!ready)
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <Image
          source={require("../../assets/icon.png")}
          accessibilityLabel="Gaute’s Beer Corner"
          style={{ width: 80, height: 80, borderRadius: 20 }}
        />
        <ActivityIndicator
          accessibilityLabel="Loading prices"
          style={{ marginTop: 20 }}
          color="#6A0DAD"
        />
      </SafeAreaView>
    );
  const filterCount =
    Number(regular) +
    Number(exact) +
    Number(time !== "now") +
    Number(max !== 150) +
    Number(nearby);
  function dismissSelection() {
    setSelected(undefined);
    setMapTarget(undefined);
    setMenuOpen(false);
  }
  function resetFilters() {
    setQuery("");
    setRegular(false);
    setExact(false);
    setTime("now");
    setMax(150);
    setNearby(false);
    dismissSelection();
  }
  const noMatches = (
    <EmptyState
      title="No matching beers"
      description="Try another search or loosen your filters to see more places."
      className="px-5 py-5"
    >
      <Button variant="outline" onPress={resetFilters}>
        <Text>Reset search & filters</Text>
      </Button>
    </EmptyState>
  );
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="z-10 border-b border-border bg-card">
        <View className="w-full max-w-6xl self-center px-2 py-2">
          <View className="flex-row items-center gap-1">
            <Image
              source={require("../../assets/icon.png")}
              accessibilityLabel="Gaute’s Beer Corner"
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                marginHorizontal: 4,
              }}
            />
            {tab === "tonight" ? (
              <Text className="flex-1 px-2 text-lg font-bold">Gaute</Text>
            ) : (
              <View className="min-w-0 flex-1 flex-row items-center rounded-xl border border-input bg-background pl-2">
                <Search size={17} color="#75647D" />
                <Input
                  accessibilityLabel="Search bars, areas or beers"
                  placeholder="Bar, area or beer"
                  value={query}
                  onChangeText={(value) => {
                    setQuery(value);
                    dismissSelection();
                  }}
                  returnKeyType="search"
                  className="h-11 min-w-0 flex-1 border-0 bg-transparent px-2 py-2 shadow-none"
                />
                {!!query && (
                  <Button
                    variant="ghost"
                    size="icon"
                    accessibilityLabel="Clear search"
                    onPress={() => setQuery("")}
                  >
                    <X size={17} color="#75647D" />
                  </Button>
                )}
              </View>
            )}
            {tab !== "tonight" && (
              <Button
                variant={filtersOpen || filterCount ? "secondary" : "ghost"}
                size="icon"
                accessibilityLabel={`Filters${filterCount ? ", active" : ""}`}
                accessibilityState={{ expanded: filtersOpen }}
                onPress={() => {
                  setFiltersOpen(!filtersOpen);
                  setMenuOpen(false);
                }}
              >
                <SlidersHorizontal size={20} color="#6A0DAD" />
                {filterCount > 0 && (
                  <View className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" />
                )}
              </Button>
            )}
            <Button
              variant={menuOpen ? "secondary" : "ghost"}
              size="icon"
              accessibilityLabel="More options"
              accessibilityState={{ expanded: menuOpen }}
              onPress={() => {
                setMenuOpen(!menuOpen);
                setFiltersOpen(false);
              }}
            >
              {menuOpen ? (
                <X size={20} color="#6A0DAD" />
              ) : (
                <Ellipsis size={21} color="#6A0DAD" />
              )}
            </Button>
          </View>
          {menuOpen && (
            <View className="absolute right-2 top-14 z-20 w-64 gap-1 rounded-xl border border-border bg-card p-2 shadow-lg">
              <Button
                variant="ghost"
                className="justify-start"
                onPress={() => {
                  setMenuOpen(false);
                  router.push("/route");
                }}
              >
                <Route size={19} color="#6A0DAD" />
                <Text>Plan a bar route</Text>
              </Button>
              <Button
                variant="ghost"
                className="justify-start"
                onPress={() => {
                  setMenuOpen(false);
                  router.push("/directory");
                }}
              >
                <BookOpen size={19} color="#6A0DAD" />
                <Text>All venues</Text>
              </Button>
              <Button
                variant="ghost"
                className="justify-start"
                accessibilityLabel="Refresh beer prices"
                disabled={refreshing}
                onPress={() => {
                  setMenuOpen(false);
                  void refresh();
                }}
              >
                {refreshing ? (
                  <ActivityIndicator color="#6A0DAD" />
                ) : (
                  <RefreshCw size={19} color="#6A0DAD" />
                )}
                <Text>Refresh prices</Text>
              </Button>
              <Button
                variant="ghost"
                className="justify-start"
                accessibilityLabel="Sources and app updates"
                onPress={() => {
                  setMenuOpen(false);
                  router.push("/about");
                }}
              >
                <Info size={19} color="#6A0DAD" />
                <Text>Sources & settings</Text>
              </Button>
            </View>
          )}
          {needsSyncNotice(message) && (
            <Text
              accessibilityLiveRegion="polite"
              className="mt-2 px-2 text-xs leading-5 text-muted-foreground"
            >
              {message}
            </Text>
          )}
        </View>
      </View>
      {tab !== "tonight" ? (
        <>
          <Collapsible
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            className="z-10 bg-card"
          >
            <CollapsibleContent>
              <ScrollView
                style={{ maxHeight: 300 }}
                keyboardShouldPersistTaps="handled"
              >
                <View className="w-full max-w-6xl self-center gap-4 border-b border-border px-4 py-3">
                  <Button
                    variant={nearby ? "secondary" : "outline"}
                    size="sm"
                    disabled={locating}
                    accessibilityState={{ selected: nearby }}
                    onPress={() => {
                      if (nearby) setNearby(false);
                      else void locate(true);
                    }}
                  >
                    <LocateFixed size={16} color="#6A0DAD" />
                    <Text>
                      {locating
                        ? "Locating…"
                        : nearby
                          ? `Within ${radius} km`
                          : "Near me"}
                    </Text>
                  </Button>
                  {nearby && (
                    <ToggleGroup
                      type="single"
                      value={String(radius)}
                      accessibilityLabel="Nearby radius"
                      onValueChange={(v) => {
                        if (v) setRadius(Number(v));
                      }}
                      variant="outline"
                      className="w-full"
                    >
                      {[0.5, 1, 2, 5].map((km, i) => (
                        <ToggleGroupItem
                          key={km}
                          value={String(km)}
                          isFirst={i === 0}
                          isLast={i === 3}
                          className="min-h-11 flex-1"
                        >
                          <Text>{km} km</Text>
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  )}
                  <View>
                    <Text className="mb-2 text-sm font-semibold">
                      Offer time · Oslo
                    </Text>
                    <ToggleGroup
                      type="single"
                      value={time}
                      accessibilityLabel="Offer time in Oslo"
                      onValueChange={(v) => {
                        if (v) setTime(v);
                      }}
                      variant="outline"
                      className="w-full"
                    >
                      {["now", "20", "22"].map((v, i) => (
                        <ToggleGroupItem
                          key={v}
                          value={v}
                          isFirst={i === 0}
                          isLast={i === 2}
                          className="min-h-11 flex-1"
                        >
                          <Text>{v === "now" ? "Now" : v + ":00"}</Text>
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </View>
                  <View>
                    <Text className="mb-2 text-sm font-semibold">
                      Maximum price · per 0.5 L
                    </Text>
                    <ToggleGroup
                      type="single"
                      value={String(max)}
                      accessibilityLabel="Maximum price per half litre"
                      onValueChange={(v) => {
                        if (v) setMax(Number(v));
                      }}
                      variant="outline"
                      className="w-full"
                    >
                      {[75, 100, 150, 999].map((v, i) => (
                        <ToggleGroupItem
                          key={v}
                          value={String(v)}
                          isFirst={i === 0}
                          isLast={i === 3}
                          className="min-h-11 flex-1 px-2"
                        >
                          <Text>{v === 999 ? "Any" : v + " kr"}</Text>
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </View>
                  <View className="flex-row items-center gap-3">
                    <Checkbox
                      nativeID="regular-prices"
                      accessibilityLabel="Regular prices only"
                      checked={regular}
                      onCheckedChange={setRegular}
                    />
                    <Label
                      htmlFor="regular-prices"
                      className="flex-1"
                      onPress={() => setRegular(!regular)}
                    >
                      Regular prices only
                    </Label>
                  </View>
                  <View className="flex-row items-center gap-3">
                    <Checkbox
                      nativeID="half-litre"
                      accessibilityLabel="Only actual 0.5 L glasses"
                      checked={exact}
                      onCheckedChange={setExact}
                    />
                    <Label
                      htmlFor="half-litre"
                      className="flex-1"
                      onPress={() => setExact(!exact)}
                    >
                      Only actual 0.5 L glasses
                    </Label>
                  </View>
                  <View className="flex-row gap-2">
                    <Button
                      variant="outline"
                      className="flex-1"
                      onPress={resetFilters}
                    >
                      <Text>Reset</Text>
                    </Button>
                    <Button
                      className="flex-1"
                      onPress={() => setFiltersOpen(false)}
                    >
                      <Text>Done</Text>
                    </Button>
                  </View>
                </View>
              </ScrollView>
            </CollapsibleContent>
          </Collapsible>
          {!!locationMessage && (
            <Text
              accessibilityRole="alert"
              className="bg-card px-4 py-2 text-sm text-destructive"
            >
              {locationMessage}
            </Text>
          )}
          {tab === "map" ? (
            <View className="min-h-0 flex-1 overflow-hidden">
              <BeerMap
                points={points}
                onSelect={(id) => {
                  setSelected((current) => (current === id ? undefined : id));
                  setMapTarget(undefined);
                }}
                target={unpricedTarget}
                focus={focus}
                location={position}
                selected={active?.venue.id}
                onDismiss={dismissSelection}
              />
              <View className="absolute right-4 top-3">
                <Button
                  variant="outline"
                  size="icon"
                  className="bg-card"
                  accessibilityLabel="Locate me on map"
                  disabled={locating}
                  onPress={() => void locate()}
                >
                  <LocateFixed size={21} color="#6A0DAD" />
                </Button>
              </View>
              {(unpricedTarget || active || points.length === 0) && (
                <ScrollView
                  className="absolute bottom-6 left-3 right-3 max-w-sm"
                  style={{ maxHeight: "75%" }}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {unpricedTarget ? (
                    <Card className="gap-0 p-3">
                      <View className="flex-row items-start">
                        <View className="min-w-0 flex-1">
                          <Button
                            variant="outline"
                            className="h-auto flex-col items-start border-0 bg-card p-0 shadow-none"
                            onPress={() =>
                              router.push({
                                pathname: "/venue/[id]",
                                params: { id: unpricedTarget.id },
                              })
                            }
                          >
                            <Text className="text-lg font-bold">
                              {unpricedTarget.name}
                            </Text>
                            <Text className="text-sm text-muted-foreground">
                              No matching beer price · View details
                            </Text>
                          </Button>
                        </View>
                        <Button
                          variant="ghost"
                          size="icon"
                          accessibilityLabel="Close selected place"
                          onPress={dismissSelection}
                        >
                          <X size={19} color="#75647D" />
                        </Button>
                      </View>
                    </Card>
                  ) : active ? (
                    <VenueCard
                      venue={active.venue}
                      offer={active.offer}
                      distance={active.distance}
                      compact
                      onDismiss={dismissSelection}
                    />
                  ) : (
                    noMatches
                  )}
                </ScrollView>
              )}
            </View>
          ) : (
            <FlatList
              className="flex-1"
              data={points}
              keyExtractor={(p) => p.venue.id}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={{ ...contentStyle, gap: 12 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void refresh()}
                  tintColor="#6A0DAD"
                />
              }
              ListHeaderComponent={
                <View className="mb-1 flex-row items-center justify-between">
                  <Text className="text-xl font-semibold">Beer prices</Text>
                  <Text className="text-xs text-muted-foreground">
                    Lowest per 0.5 L first
                  </Text>
                </View>
              }
              renderItem={({ item: p }) => (
                <VenueCard
                  venue={p.venue}
                  offer={p.offer}
                  distance={p.distance}
                />
              )}
              ListEmptyComponent={noMatches}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
            />
          )}
        </>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          contentContainerStyle={contentStyle}
        >
          <View className="mb-5 flex-row items-center justify-between gap-3">
            <View className="flex-1">
              <Text className="text-2xl font-bold">Tonight</Text>
            </View>
            {hasQueueMap && (
              <Button
                variant="outline"
                size="icon"
                accessibilityLabel="View queue map"
                onPress={() => router.push("/queue-map")}
              >
                <MapPin size={20} color="#6A0DAD" />
              </Button>
            )}
          </View>
          {plan.length > 0 && (
            <Card className="mb-5 flex-row justify-between gap-4 border-primary bg-primary p-5">
              <View className="flex-1">
                <Text className="text-xs font-medium text-white/80">
                  BEER TOTAL
                </Text>
                <Text className="mt-2 text-3xl font-bold text-white">
                  {money(total)} kr
                </Text>
              </View>
              <View className="items-end">
                <Text className="text-xs font-medium text-white/80">
                  CHECKED OFF
                </Text>
                <Text className="mt-2 text-3xl font-bold text-accent">
                  {done}
                  <Text className="text-base text-white/80">
                    {" "}
                    / {plan.length}
                  </Text>
                </Text>
              </View>
            </Card>
          )}
          <CurrentBar />
          <GroupRatings />
          {plan.length === 0 ? (
            <EmptyState
              title="Your evening is open"
              description="Find a beer on the map or compare prices, then add your favourites here."
              icon={<Beer size={28} color="#6A0DAD" />}
            >
              <Button onPress={() => setTab("map")}>
                <PlusIcon />
                <Text>Find your first beer</Text>
              </Button>
            </EmptyState>
          ) : (
            plan.map((p, i) => (
              <Card key={p.id} className="mb-3 gap-0 p-4">
                <View className="flex-row items-start gap-3">
                  <Checkbox
                    disabled={readonly}
                    checked={p.done}
                    accessibilityLabel={
                      readonly
                        ? p.beer +
                          " at " +
                          p.venue +
                          (p.done ? ", done" : ", pending")
                        : "Mark " +
                          p.beer +
                          " at " +
                          p.venue +
                          (p.done ? " as pending" : " as done")
                    }
                    onCheckedChange={() => {
                      if (!readonly) toggle(p.id);
                    }}
                    className="mt-1"
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={"Details for " + p.venue}
                    className="min-w-0 flex-1"
                    onPress={() =>
                      router.push({
                        pathname: "/venue/[id]",
                        params: { id: p.venueId },
                      })
                    }
                  >
                    <Text
                      className={
                        "font-semibold " +
                        (p.done ? "text-muted-foreground line-through" : "")
                      }
                    >
                      {p.beer}
                    </Text>
                    <Text className="mt-1 text-sm text-muted-foreground">
                      {p.venue}
                    </Text>
                    <Text className="mt-1 text-xs leading-5 text-muted-foreground">
                      {[`${p.ml / 1000} L`, conditionLabel(p.condition)]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </Pressable>
                  <Text className="shrink-0 font-semibold">
                    {money(p.price)} kr
                  </Text>
                </View>
                {readonly ? (
                  !!p.note && (
                    <Text className="mt-3 text-sm text-muted-foreground">
                      {p.note}
                    </Text>
                  )
                ) : (
                  <Input
                    maxLength={2000}
                    accessibilityLabel={"Note for " + p.beer + " at " + p.venue}
                    placeholder="Add a note…"
                    value={p.note}
                    onChangeText={(t) => note(p.id, t)}
                    className="mt-3 bg-background text-sm"
                  />
                )}
                {!readonly && (
                  <View className="mt-2 flex-row items-center justify-between">
                    <Text className="text-xs text-muted-foreground">
                      Stop {i + 1}
                    </Text>
                    <View className="flex-row gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        accessibilityLabel={"Move " + p.beer + " earlier"}
                        disabled={i === 0}
                        onPress={() => move(p.id, -1)}
                      >
                        <ChevronUp size={19} color="#75647D" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        accessibilityLabel={"Move " + p.beer + " later"}
                        disabled={i === plan.length - 1}
                        onPress={() => move(p.id, 1)}
                      >
                        <ChevronDown size={19} color="#75647D" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        accessibilityLabel={
                          "Remove " + p.beer + " from tonight"
                        }
                        onPress={() => remove(p.id)}
                      >
                        <Trash2 size={18} color="#A34431" />
                      </Button>
                    </View>
                  </View>
                )}
              </Card>
            ))
          )}
          {!readonly && done > 0 && (
            <Button variant="outline" className="mb-4" onPress={clearDone}>
              <Text>Clear checked beers</Text>
            </Button>
          )}
          <View className="mt-6">
            <SharedQueueControls />
            <SavedGroups />
            <SavedRoutes />
          </View>
        </ScrollView>
      )}
      <View className="border-t border-border bg-card">
        <View
          accessibilityRole="tablist"
          className="w-full max-w-xl flex-row self-center px-2 py-1"
        >
          {(
            [
              { key: "map", label: "Explore", Icon: MapPin },
              { key: "list", label: "Prices", Icon: List },
              { key: "tonight", label: "Tonight", Icon: CheckCheck },
            ] as const
          ).map(({ key, label, Icon }) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              aria-selected={tab === key}
              accessibilityState={{ selected: tab === key }}
              accessibilityLabel={
                label + (key === "tonight" ? " " + plan.length + " beers" : "")
              }
              onPress={() => {
                setTab(key);
                setFiltersOpen(false);
                setMenuOpen(false);
              }}
              className={
                "min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-xl " +
                (tab === key ? "bg-secondary" : "")
              }
            >
              <Icon size={20} color={tab === key ? "#6A0DAD" : "#75647D"} />
              <Text
                className={
                  "text-xs " +
                  (tab === key
                    ? "font-semibold text-primary"
                    : "text-muted-foreground")
                }
              >
                {label}
                {key === "tonight" && plan.length ? " · " + plan.length : ""}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </SafeAreaView>
  );
}
function PlusIcon() {
  return <Beer size={18} color="white" />;
}
