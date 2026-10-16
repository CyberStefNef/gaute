import React, { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { MapPin, ChevronDown, ChevronUp } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import { Card } from "./ui/card";

export default function CurrentBar() {
  const s = useStore(),
    [choosing, setChoosing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!s.shared) return null;
  const venues = [
    ...new Map(
      s.plan.map((p) => [p.venueId, { id: p.venueId, name: p.venue }]),
    ).values(),
  ];
  const currentName =
    s.groupCurrentVenueName ||
    venues.find((v) => v.id === s.groupCurrentVenueId)?.name ||
    s.catalogue.venues.find((v) => v.id === s.groupCurrentVenueId)?.name;
  async function choose(id: string | null) {
    setBusy(true);
    setError("");
    try {
      await s.setCurrentBar(id);
      setChoosing(false);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not update the current bar.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-4 gap-3 p-4">
      <View className="flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-full bg-accent">
          <MapPin size={20} color="#6A0DAD" />
        </View>
        <View className="flex-1">
          <Text className="text-xs text-muted-foreground">Current bar</Text>
          <Text accessibilityLiveRegion="polite" className="mt-1 font-semibold">
            {currentName || "Not set"}
          </Text>
        </View>
        {!s.readonly && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onPress={() => setChoosing(!choosing)}
          >
            <Text>{currentName ? "Change" : "Set bar"}</Text>
            {choosing ? (
              <ChevronUp size={14} color="#6A0DAD" />
            ) : (
              <ChevronDown size={14} color="#6A0DAD" />
            )}
          </Button>
        )}
      </View>
      {!!s.groupCurrentVenueId && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          accessibilityLabel="Show current bar on map"
          onPress={() =>
            router.push({
              pathname: "/",
              params: { venue: s.groupCurrentVenueId },
            })
          }
        >
          <MapPin size={14} color="#6A0DAD" />
          <Text>Show on map</Text>
        </Button>
      )}
      {choosing && !s.readonly && (
        <View className="gap-2">
          {venues.map((venue) => (
            <Button
              key={venue.id}
              variant={
                venue.id === s.groupCurrentVenueId ? "default" : "outline"
              }
              className="h-auto min-h-11 justify-start py-3"
              disabled={busy}
              accessibilityLabel={"Set current bar to " + venue.name}
              onPress={() => void choose(venue.id)}
            >
              <Text className="flex-1">{venue.name}</Text>
            </Button>
          ))}
          {!venues.length && (
            <Text className="text-sm text-muted-foreground">
              Add a bar to the queue first.
            </Text>
          )}
          {!!s.groupCurrentVenueId && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onPress={() => void choose(null)}
            >
              <Text>Clear current bar</Text>
            </Button>
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      )}
    </Card>
  );
}
