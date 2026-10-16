import { Card } from "@/components/ui/card";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, View } from "react-native";
import { Screen, ScreenHeader, ScreenScroll } from "@/components/screen";
import { router } from "expo-router";
import { Check, MapPin, RefreshCw } from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import QueueRouteMap from "@/components/queue-route-map";
import CurrentBar from "@/components/current-bar";
import { useStore } from "@/lib/store";
import {
  queueVisits,
  queueRouteKey,
  queueRoutePoints,
  walkQueue,
  type QueueVisit,
} from "@/lib/queue-route";
import {
  walkingClient,
  type RoutePlace,
  type WalkingRoute,
} from "@/lib/routes";

export default function QueueMapScreen() {
  const { plan, catalogue, ready, groupCurrentVenueId } = useStore();
  const visits = useMemo(
    () => queueVisits(plan, catalogue.venues),
    [plan, catalogue.venues],
  );
  const signature = queueRouteKey(visits),
    points = useMemo(() => queueRoutePoints(signature), [signature]);
  const [retry, setRetry] = useState(0);
  const open = (visit: QueueVisit) =>
    router.push({ pathname: "/venue/[id]", params: { id: visit.venueId } });
  return (
    <Screen>
      <ScreenHeader
        title="Queue map"
        fallback="/?view=tonight"
        backLabel="Back to Tonight"
      />
      {!ready ? (
        <ActivityIndicator accessibilityLabel="Loading queue" color="#6A0DAD" />
      ) : (
        <ScreenScroll>
          <CurrentBar
            compact
            onPeople={() =>
              router.push({
                pathname: "/",
                params: { view: "tonight", section: "people" },
              })
            }
          />
          {!visits.length ? (
            <View className="items-center rounded-2xl border border-dashed border-border p-8">
              <MapPin size={32} color="#75647D" />
              <Text className="mt-3 font-semibold">No beers in Tonight</Text>
              <Button
                className="mt-4"
                onPress={() => router.replace("/?view=tonight")}
              >
                <Text>Back to Tonight</Text>
              </Button>
            </View>
          ) : (
            <>
              <Text className="mb-4 text-sm text-muted-foreground">
                {visits.length} bar {visits.length === 1 ? "visit" : "visits"} ·
                queue order
              </Text>
              {points.length ? (
                <QueueWalk
                  key={signature + "-" + retry}
                  points={points}
                  visits={visits}
                  currentVenueId={groupCurrentVenueId}
                  onVisit={open}
                  onRetry={() => setRetry((n) => n + 1)}
                />
              ) : (
                <Text className="mb-4 text-sm text-muted-foreground">
                  No locations are available for these bars.
                </Text>
              )}
              {visits.some((v) => v.latitude === null) && (
                <Text className="my-4 text-sm leading-6 text-muted-foreground">
                  {visits.filter((v) => v.latitude === null).length} bar{" "}
                  {visits.filter((v) => v.latitude === null).length === 1
                    ? "visit has"
                    : "visits have"}{" "}
                  no location. Walking directions connect mapped bars only.
                </Text>
              )}
              {visits.map((visit) => {
                const done = visit.beers.filter((b) => b.done).length;
                return (
                  <Card
                    key={visit.key}
                    className={
                      "gap-0 " +
                      ("mt-3 rounded-2xl border bg-white p-4 " +
                        (visit.venueId === groupCurrentVenueId
                          ? "border-amber-500"
                          : "border-border"))
                    }
                  >
                    <View className="flex-row items-start gap-3">
                      <View
                        className={
                          "h-9 w-9 items-center justify-center rounded-full " +
                          (done === visit.beers.length
                            ? "bg-muted"
                            : "bg-primary")
                        }
                      >
                        <Text
                          className={
                            done === visit.beers.length
                              ? "font-bold"
                              : "font-bold text-white"
                          }
                        >
                          {visit.number}
                        </Text>
                      </View>
                      <View className="flex-1">
                        <Button
                          variant="ghost"
                          className="h-auto min-h-11 items-start justify-start px-0 py-2"
                          onPress={() => open(visit)}
                        >
                          <Text className="font-semibold">{visit.name}</Text>
                        </Button>
                        {visit.venueId === groupCurrentVenueId && (
                          <View className="mt-2 self-start rounded-full bg-accent px-2 py-1">
                            <Text className="text-xs font-semibold text-primary">
                              Meeting point
                            </Text>
                          </View>
                        )}
                        {!!visit.address && (
                          <Text className="mt-1 text-xs text-muted-foreground">
                            {visit.address}
                          </Text>
                        )}
                        <Text className="mt-2 text-xs text-muted-foreground">
                          {done === visit.beers.length
                            ? "Done"
                            : done + " / " + visit.beers.length + " beers done"}
                          {visit.latitude === null ? " · No location" : ""}
                        </Text>
                        {visit.beers.map((beer) => (
                          <View
                            key={beer.id}
                            className="mt-2 flex-row items-center gap-2"
                          >
                            {beer.done && <Check size={14} color="#75647D" />}
                            <Text
                              className={
                                "min-w-0 flex-1 text-sm " +
                                (beer.done
                                  ? "text-muted-foreground line-through"
                                  : "")
                              }
                            >
                              {beer.beer}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  </Card>
                );
              })}
              <Text className="mt-5 text-xs text-muted-foreground">
                Walking time excludes bar stops.
              </Text>
            </>
          )}
        </ScreenScroll>
      )}
    </Screen>
  );
}
function QueueWalk({
  points,
  visits,
  currentVenueId,
  onVisit,
  onRetry,
}: {
  points: RoutePlace[];
  visits: QueueVisit[];
  currentVenueId?: string;
  onVisit: (visit: QueueVisit) => void;
  onRetry: () => void;
}) {
  const [result, setResult] = useState<{
    walk?: WalkingRoute;
    error?: string;
    loading: boolean;
  }>({ loading: points.length > 1 });
  useEffect(() => {
    const controller = new AbortController();
    void walkQueue(points, walkingClient, controller.signal)
      .then((walk) => {
        if (!controller.signal.aborted) setResult({ walk, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({
            error:
              error instanceof Error
                ? error.message
                : "Walking directions are unavailable.",
            loading: false,
          });
      });
    return () => controller.abort();
  }, [points]);
  return (
    <>
      <View className="h-80 overflow-hidden rounded-2xl border border-border bg-white">
        <QueueRouteMap
          visits={visits}
          currentVenueId={currentVenueId}
          walk={result.walk}
          onVisit={onVisit}
        />
      </View>
      {result.loading && (
        <View className="mt-3 flex-row items-center gap-2">
          <ActivityIndicator size="small" color="#6A0DAD" />
          <Text className="text-sm text-muted-foreground">
            Finding the walk in queue order…
          </Text>
        </View>
      )}
      {result.walk && (
        <Text className="mt-3 font-semibold">
          {(result.walk.distance / 1000).toFixed(1)} km ·{" "}
          {Math.ceil(result.walk.duration / 60)} min walking
        </Text>
      )}
      {points.length === 1 && (
        <Text className="mt-3 text-sm text-muted-foreground">
          One mapped bar. Add another bar for walking directions.
        </Text>
      )}
      {!!result.error && (
        <View className="mt-3">
          <Text className="text-sm text-muted-foreground">
            Walking directions unavailable. Bar locations are shown without a
            route.
          </Text>
          <Button
            variant="outline"
            className="mt-3 self-start"
            onPress={onRetry}
          >
            <RefreshCw size={16} color="#6A0DAD" />
            <Text>Retry walking directions</Text>
          </Button>
        </View>
      )}
      <Text
        className="mt-3 text-xs text-muted-foreground"
        onPress={() =>
          void Linking.openURL("https://www.openstreetmap.org/copyright")
        }
      >
        © OpenStreetMap contributors
        {result.walk ? " · Routing: FOSSGIS / OSRM" : ""}
      </Text>
    </>
  );
}
