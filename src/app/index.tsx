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
import Tonight from "@/components/tonight";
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
  RefreshCw,
  Search,
  LocateFixed,
  Info,
  Route,
  SlidersHorizontal,
  X,
  Ellipsis,
} from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import BeerMap from "@/components/beer-map";
import { VenueCard } from "@/components/venue-card";
import { useStore } from "@/lib/store";
import { cheapest, money, perHalf, type Offer, type Venue } from "@/lib/domain";
import { searchVenues, type VenueResult } from "@/lib/venue-search";
import { needsSyncNotice } from "@/lib/copy";
type Tab = "map" | "list" | "tonight";
export default function Home() {
  const { catalogue, plan, ready, refreshing, refresh, message, sharedError, readonly } = useStore();
  const params = useLocalSearchParams<{
    venue?: string;
    view?: string;
    section?: string;
  }>();
  const [locating, setLocating] = useState(false),
    [focus, setFocus] = useState<Position>(),
    [mapTarget, setMapTarget] = useState<Venue>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tonightRequest, setTonightRequest] = useState<{
    panel: "plan" | "people" | "ratings";
    key: number;
  }>({ panel: "plan", key: 0 });
  const [tab, setTab] = useState<Tab>("map"),
    [query, setQuery] = useState(""),
    [regular, setRegular] = useState(false),
    [exact, setExact] = useState(false),
    [time, setTime] = useState("now"),
    [max, setMax] = useState(999),
    [sort, setSort] = useState<"price" | "nearby">("price"),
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
  const results = useMemo(
    () => searchVenues(catalogue.venues, { query, date, regular, exact, max, position, sort }),
    [catalogue, date, regular, exact, max, query, position, sort],
  );
  const points = useMemo(() => results.filter((p): p is VenueResult & { offer: Offer } => !!p.offer), [results]);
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
      if (
        params.section === "people" ||
        params.section === "ratings" ||
        params.section === "plan"
      ) {
        const panel = params.section;
        setTonightRequest((previous) => ({ panel, key: previous.key + 1 }));
      }
      if (params.venue) {
        const venue = catalogue.venues.find((v) => v.id === params.venue);
        setSelected(params.venue);
        setMapTarget(venue);
        setTab("map");
        setQuery("");
        setMax(999);
        setRegular(false);
        setExact(false);
        setTime("now");
        if (venue?.latitude != null && venue.longitude != null)
          setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      }
      if (params.venue || params.section) router.setParams({
        venue: undefined,
        section: undefined,
        view: params.venue ? "map" : params.view,
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [params.venue, params.view, params.section, catalogue]);
  async function locate() {
    setLocating(true);
    setLocationMessage("");
    try {
      const p = await getPosition();
      setPosition(p);
      setSort("nearby");
      setFocus({ latitude: p.latitude, longitude: p.longitude });
      dismissSelection();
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
  function selectTab(next: Tab) {
    setTab(next);
    router.setParams({ view: next });
  }
  const filterCount =
    Number(regular) +
    Number(exact) +
    Number(time !== "now") +
    Number(max !== 999);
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
    setMax(999);
    dismissSelection();
  }
  const noMatches = (
    <EmptyState
      title="No matching beers"
      description="Try another search or loosen your filters to see more places."
      className="px-5 py-5"
    >
      <View className="gap-2">
        <Button variant="outline" onPress={resetFilters}>
          <Text>Reset search & filters</Text>
        </Button>
        <Button variant="ghost" onPress={() => router.push({ pathname: "/directory", params: { q: query } })}>
          <Text>Browse all venues</Text>
        </Button>
      </View>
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
              <Text className="flex-1 px-2 text-lg font-bold">Tonight</Text>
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
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                  onSubmitEditing={() => selectTab("list")}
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
              <Button variant="ghost" className="justify-start" onPress={() => {
                setMenuOpen(false);
                router.push({ pathname: "/directory", params: { q: query } });
              }}>
                <List size={19} color="#6A0DAD" />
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
          {tab !== "tonight" && (
            <View className="mt-1 flex-row items-center justify-between px-2">
              <Text accessibilityLiveRegion="polite" className="min-w-0 flex-1 text-xs text-muted-foreground">
                Oslo · {results.length} {query.trim() ? "matches" : "beer prices"} · kr / 0.5 L
              </Text>
              <Button variant="ghost" size="sm" onPress={() => router.push("/route")}>
                <Route size={15} color="#6A0DAD" />
                <Text>Plan a route</Text>
              </Button>
            </View>
          )}
          {tab !== "tonight" && readonly && <Button variant="ghost" size="sm" onPress={() => { router.setParams({view:"tonight",section:"people"}); }}><Text>Viewing a shared plan · Switch to your plan in People</Text></Button>}
          {tab !== "tonight" && !!sharedError && <Text accessibilityRole="alert" className="px-2 text-xs text-destructive">{sharedError}</Text>}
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
              {!!query.trim() && results.length > 0 && !active && !unpricedTarget && (
                <View className="absolute left-3 right-16 top-3 max-w-sm rounded-xl border border-border bg-card p-2 shadow-sm">
                  {results.slice(0, 3).map((result) => (
                    <Pressable key={result.venue.id} accessibilityRole="button"
                      accessibilityLabel={"Show " + result.venue.name}
                      className="min-h-11 justify-center border-b border-border px-2 py-2"
                      onPress={() => {
                        if (result.offer && result.venue.latitude != null && result.venue.longitude != null) {
                          setSelected(result.venue.id);
                          setFocus({latitude:result.venue.latitude,longitude:result.venue.longitude});
                        } else router.push({pathname:"/venue/[id]",params:{id:result.venue.id,offer:result.offer?.id}});
                      }}>
                      <Text numberOfLines={1} className="text-sm font-semibold">{result.venue.name}</Text>
                      <Text numberOfLines={1} className="text-xs text-muted-foreground">{result.offer ? `${result.offer.beer} · ${money(perHalf(result.offer))} kr / 0.5 L` : "No matching price · View venue"}</Text>
                    </Pressable>
                  ))}
                  <Button variant="ghost" size="sm" onPress={() => selectTab("list")}><Text>See all {results.length} results</Text></Button>
                </View>
              )}
              <View className="absolute right-4 top-3">
                <Button
                  variant="outline"
                  size="icon"
                  className="bg-card"
                  accessibilityLabel="Locate me on map"
                  disabled={locating}
                  onPress={() => void locate()}
                >
                  {locating ? (
                    <ActivityIndicator
                      color="#6A0DAD"
                      accessibilityLabel="Finding your position"
                    />
                  ) : (
                    <LocateFixed size={21} color="#6A0DAD" />
                  )}
                </Button>
              </View>
              {(unpricedTarget || active || results.length === 0) && (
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
              data={results}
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
                <View className="gap-3">
                  <Text className="text-xl font-semibold">{query.trim() ? "Search results" : "Beer prices"}</Text>
                  <View className="flex-row gap-2">
                    <Button variant={sort === "price" ? "secondary" : "outline"} size="sm"
                      accessibilityState={{selected:sort === "price"}} onPress={() => setSort("price")}><Text>Cheapest</Text></Button>
                    <Button variant={sort === "nearby" ? "secondary" : "outline"} size="sm" disabled={locating}
                      accessibilityState={{selected:sort === "nearby"}} onPress={() => position ? setSort("nearby") : void locate()}>
                      <LocateFixed size={16} color="#6A0DAD" /><Text>{locating ? "Locating…" : "Near me"}</Text>
                    </Button>
                  </View>
                </View>
              }
              renderItem={({ item: p }) => p.offer ? (
                <VenueCard venue={p.venue} offer={p.offer} distance={p.distance} />
              ) : (
                <Card className="gap-0 p-4">
                  <Pressable accessibilityRole="button" accessibilityLabel={"Details for " + p.venue.name}
                    className="min-h-11 gap-1" onPress={() => router.push({pathname:"/venue/[id]",params:{id:p.venue.id}})}>
                    <Text className="text-lg font-semibold">{p.venue.name}</Text>
                    <Text className="text-sm text-muted-foreground">{p.venue.address}</Text>
                    <Text className="text-xs text-muted-foreground">{p.venue.offers.length ? "No price matches these filters · View venue" : "No price yet · View venue"}</Text>
                  </Pressable>
                </Card>
              )}
              ListEmptyComponent={noMatches}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
            />
          )}
        </>
      ) : (
        <Tonight
          key={tonightRequest.key}
          initialPanel={tonightRequest.panel}
          onExplore={() => selectTab("map")}
        />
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
                selectTab(key);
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
