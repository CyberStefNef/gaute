import React from "react";
import { View, Pressable } from "react-native";
import { router } from "expo-router";
import { Plus, ArrowUpRight, X } from "lucide-react-native";
import { Text } from "./ui/text";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Badge } from "./ui/badge";
import { useStore } from "@/lib/store";
import { conditionLabel } from "@/lib/copy";
import { publicPriceSource } from "@/lib/public-prices";
import { money, perHalf, type Venue, type Offer } from "@/lib/domain";

export function VenueCard({
  venue,
  offer,
  compact = false,
  distance,
  onDismiss,
}: {
  venue: Venue;
  offer: Offer;
  compact?: boolean;
  distance?: number;
  onDismiss?: () => void;
}) {
  const { add, plan, readonly } = useStore();
  const count = plan.filter((p) => p.venueId === venue.id).length;
  const condition = conditionLabel(offer.condition);
  if (compact)
    return (
      <Card testID={"venue-card-" + venue.id} className="gap-0 p-3">
        <View className="flex-row items-start gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Details for " + venue.name}
            className="min-h-11 min-w-0 flex-1 justify-center"
            onPress={() =>
              router.push({
                pathname: "/venue/[id]",
                params: { id: venue.id, offer: offer.id },
              })
            }
          >
            <Text
              numberOfLines={2}
              className="text-base font-semibold leading-5"
            >
              {venue.name}
            </Text>
          </Pressable>
          {onDismiss && (
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel="Close selected place"
              onPress={onDismiss}
            >
              <X size={19} color="#75647D" />
            </Button>
          )}
        </View>
        <View className="flex-row items-center gap-3">
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-sm text-muted-foreground">
              {offer.beer}
            </Text>
            {offer.ml !== 500 && (
              <Text className="text-xs text-muted-foreground">
                {money(offer.price)} kr · {offer.ml / 1000} L
              </Text>
            )}
            {distance !== undefined && (
              <Text className="text-xs text-muted-foreground">
                {distance < 1
                  ? Math.round(distance * 1000) + " m away"
                  : distance.toFixed(1) + " km away"}
              </Text>
            )}
          </View>
          <View className="items-end">
            <Text className="text-xl font-bold text-primary">
              {money(perHalf(offer))}
              <Text className="text-sm text-primary"> kr</Text>
            </Text>
            <Text className="text-xs text-muted-foreground">per 0.5 L</Text>
          </View>
          {!readonly && (
            <Button
              size="icon"
              variant={count ? "secondary" : "default"}
              accessibilityLabel={
                "Add " + offer.beer + " at " + venue.name + " to tonight"
              }
              onPress={() => add(venue, offer)}
            >
              <Plus size={20} color={count ? "#6A0DAD" : "white"} />
            </Button>
          )}
        </View>
        {!!condition && (
          <Text className="mt-1 text-xs text-muted-foreground">
            {condition}
          </Text>
        )}
        {!publicPriceSource(offer) && (
          <Text className="mt-1 text-xs text-muted-foreground">
            Imported price · source unavailable
          </Text>
        )}
      </Card>
    );
  return (
    <Card testID={"venue-card-" + venue.id} className="gap-0 py-0">
      <CardContent className="p-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"Details for " + venue.name}
          onPress={() =>
            router.push({
              pathname: "/venue/[id]",
              params: { id: venue.id, offer: offer.id },
            })
          }
          className="flex-row items-start gap-4 rounded-lg active:opacity-70"
        >
          <View className="min-w-0 flex-1">
            <Text className="text-lg font-semibold leading-6">
              {venue.name}
            </Text>
            <Text className="mt-1 text-sm text-muted-foreground">
              {offer.beer}
            </Text>
            {!!venue.address && (
              <Text className="mt-2 text-xs leading-5 text-muted-foreground">
                {venue.address}
              </Text>
            )}
          </View>
          <View className="shrink-0 items-end">
            <Text className="text-3xl font-bold tracking-tight text-primary">
              {money(perHalf(offer))}
              <Text className="text-sm font-normal text-primary"> kr</Text>
            </Text>
            <Text className="text-xs text-muted-foreground">per 0.5 L</Text>
            <ArrowUpRight size={16} color="#75647D" style={{ marginTop: 8 }} />
          </View>
        </Pressable>
        {!publicPriceSource(offer) && (
          <Text className="mt-2 text-xs leading-5 text-muted-foreground">
            Imported price · source unavailable
          </Text>
        )}
        <>
          <View className="mt-3 flex-row flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Text>
                {offer.ml === 500
                  ? "0.5 L glass"
                  : `${money(offer.price)} kr · ${offer.ml / 1000} L`}
              </Text>
            </Badge>
            {distance !== undefined && (
              <Text className="text-xs text-muted-foreground">
                {distance < 1
                  ? Math.round(distance * 1000) + " m away"
                  : distance.toFixed(1) + " km away"}
              </Text>
            )}
          </View>
          {!!condition && (
            <Text className="mt-2 text-xs leading-5 text-muted-foreground">
              {condition}
            </Text>
          )}
          {!readonly && (
            <Button
              variant={count ? "secondary" : "default"}
              className="mt-3"
              size="sm"
              accessibilityLabel={
                "Add " + offer.beer + " at " + venue.name + " to tonight"
              }
              onPress={() => add(venue, offer)}
            >
              <Plus size={17} color={count ? "#6A0DAD" : "white"} />
              <Text>
                {count ? `Add another · ${count} in Tonight` : "Add to Tonight"}
              </Text>
            </Button>
          )}
        </>
      </CardContent>
    </Card>
  );
}
