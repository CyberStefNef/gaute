import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { MapPin, ChevronRight, Check, X, Users } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import { Input } from "./ui/input";
import { matchesSearch } from "@/lib/venue-search";
import { Card } from "./ui/card";

function since(value: string | undefined, now: number) {
  const elapsed = value ? now - Date.parse(value) : NaN;
  if (!Number.isFinite(elapsed)) return "time unavailable";
  const minutes = Math.max(0, Math.floor(elapsed / 60000));
  return minutes < 1
    ? "just now"
    : minutes < 60
      ? `${minutes}m ago`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h ago`
        : `${Math.floor(minutes / 1440)}d ago`;
}
export default function CurrentBar({
  compact = false,
  onPeople,
}: {
  compact?: boolean;
  onPeople?: () => void;
}) {
  const s = useStore();
  const [choosing, setChoosing] = useState<"group" | "member">();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  if (!s.shared) return null;
  const venues = [
    ...new Map(
      [...s.plan.map((p) => [p.venueId, { id: p.venueId, name: p.venue }] as const),
       ...s.catalogue.venues.map((v) => [v.id, {id:v.id,name:v.name,address:v.address}] as const)],
    ).values(),
  ];
  const currentName =
    s.groupCurrentVenueName ||
    venues.find((v) => v.id === s.groupCurrentVenueId)?.name;
  const me = s.groupMembers.find((m) => m.id === s.currentMemberId);
  async function choose(scope: "group" | "member", id: string | null) {
    setBusy(true);
    setError("");
    try {
      await (scope === "group" ? s.setCurrentBar(id) : s.checkIn(id));
      setChoosing(undefined);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not update the location. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const showMap = (id: string) =>
    router.push({ pathname: "/", params: { venue: id } });
  if (compact)
    return (
      <Button
        variant="outline"
        className="mb-3 h-auto min-h-16 justify-start gap-3 rounded-xl bg-card px-3 py-2"
        onPress={onPeople}
        accessibilityLabel="View people and meeting point"
      >
        <MapPin size={19} color="#6A0DAD" />
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={1} className="text-left text-sm font-semibold">
            {currentName ? `Meet at ${currentName}` : "Choose a meeting point"}
          </Text>
          <Text
            numberOfLines={1}
            className="text-left text-xs text-muted-foreground"
          >
            {me?.checkedInVenueName
              ? `You: ${me.checkedInVenueName}`
              : s.readonly
                ? "View group check-ins"
                : "You haven’t checked in"}
          </Text>
        </View>
        <ChevronRight size={17} color="#75647D" />
      </Button>
    );
  return (
    <View className="gap-3">
      <Card className="gap-2 p-3">
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            <Text className="text-xs text-muted-foreground">
              Group meeting point
            </Text>
            <Text
              accessibilityLiveRegion="polite"
              className="mt-1 font-semibold"
            >
              {currentName || "Not chosen yet"}
            </Text>
          </View>
          {s.groupCurrentVenueId && (
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel="Show meeting point on map"
              onPress={() => showMap(s.groupCurrentVenueId!)}
            >
              <MapPin size={19} color="#6A0DAD" />
            </Button>
          )}
          {!s.readonly && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              accessibilityLabel="Change meeting point"
              accessibilityState={{ expanded: choosing === "group" }}
              onPress={() =>
                setChoosing(choosing === "group" ? undefined : "group")
              }
            >
              <Text>
                {choosing === "group"
                  ? "Cancel"
                  : currentName
                    ? "Change"
                    : "Choose"}
              </Text>
            </Button>
          )}
        </View>
        {choosing === "group" && (
          <VenueChoices
            venues={venues}
            current={s.groupCurrentVenueId}
            busy={busy}
            scope="meeting point"
            onChoose={(id) => void choose("group", id)}
          />
        )}
        {!s.readonly &&
          s.groupCurrentVenueId &&
          me?.checkedInVenueId !== s.groupCurrentVenueId && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onPress={() => void choose("member", s.groupCurrentVenueId!)}
            >
              <Check size={17} color="#6A0DAD" />
              <Text>I’m here</Text>
            </Button>
          )}
      </Card>
      <Card className="gap-0 p-3">
        <View className="mb-2 flex-row items-center gap-2">
          <Users size={17} color="#6A0DAD" />
          <Text className="flex-1 font-semibold">Check-ins</Text>
          {!s.readonly && (
            <Button
              size="sm"
              variant="ghost"
              accessibilityLabel="Change your check-in"
              accessibilityState={{ expanded: choosing === "member" }}
              disabled={busy}
              onPress={() =>
                setChoosing(choosing === "member" ? undefined : "member")
              }
            >
              <Text>{choosing === "member" ? "Cancel" : "Check in"}</Text>
            </Button>
          )}
        </View>
        {choosing === "member" && (
          <View className="mb-3">
            <VenueChoices
              venues={venues}
              current={me?.checkedInVenueId}
              busy={busy}
              scope="your check-in"
              onChoose={(id) => void choose("member", id)}
            />
          </View>
        )}
        {s.groupMembers.map((member) => (
          <View
            key={member.id}
            className="min-h-16 flex-row items-center gap-3 border-t border-border py-2"
          >
            <View className="h-9 w-9 items-center justify-center rounded-full bg-secondary">
              <Text className="text-sm font-semibold text-primary">
                {member.name.slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-sm font-semibold">
                {member.name}
                {member.id === s.currentMemberId ? " · You" : ""}
                {member.id === s.groupAdminMemberId ? " · Host" : ""}
              </Text>
              <Text className="text-sm text-muted-foreground">
                {member.checkedInVenueId &&
                member.checkedInVenueId === s.groupCurrentVenueId
                  ? "At meeting point"
                  : member.checkedInVenueName || "Not checked in"}
              </Text>
              {!!member.checkedInAt && (
                <Text className="text-xs text-muted-foreground">
                  Checked in {since(member.checkedInAt, now)}
                </Text>
              )}
            </View>
            {member.checkedInVenueId && (
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={`Show ${member.name}’s check-in on map`}
                onPress={() => showMap(member.checkedInVenueId!)}
              >
                <MapPin size={18} color="#6A0DAD" />
              </Button>
            )}
          </View>
        ))}
        <Text className="mt-2 text-xs leading-5 text-muted-foreground">
          Manually shared check-ins.
        </Text>
      </Card>
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      )}
    </View>
  );
}
function VenueChoices({
  venues,
  current,
  busy,
  scope,
  onChoose,
}: {
  venues: { id: string; name: string; address?: string }[];
  current?: string;
  busy: boolean;
  scope: string;
  onChoose: (id: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = venues.filter(v => matchesSearch(`${v.name} ${v.address || ""}`, query));
  return (
    <View className="gap-1 border-t border-border pt-2">
      <Input accessibilityLabel={`Search venues for ${scope}`} placeholder="Search any venue or street"
        value={query} onChangeText={setQuery} autoCorrect={false} />
      <Text className="text-xs text-muted-foreground">{query ? `${matches.length} matching venues` : "Bars in your plan first · or search the directory"}</Text>
      {matches.slice(0, 8).map((venue) => (
        <Button
          key={venue.id}
          variant={venue.id === current ? "secondary" : "ghost"}
          className="h-auto min-h-11 justify-start"
          disabled={busy}
          accessibilityLabel={`Set ${scope} to ${venue.name}`}
          onPress={() => onChoose(venue.id)}
        >
          <Text className="flex-1 text-left">{venue.name}</Text>
          {venue.id === current && <Check size={17} color="#6A0DAD" />}
        </Button>
      ))}
      {!matches.length && (
        <Text className="py-2 text-sm text-muted-foreground">
          No venues found. Try another name or street.
        </Text>
      )}
      {!!current && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onPress={() => onChoose(null)}
        >
          <X size={15} color="#75647D" />
          <Text>Clear {scope}</Text>
        </Button>
      )}
    </View>
  );
}
