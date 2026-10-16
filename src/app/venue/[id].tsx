import React, { useState } from "react";
import { View, Linking } from "react-native";
import {
  Screen,
  ScreenHeader,
  ScreenScroll,
  EmptyState,
} from "@/components/screen";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { router, useLocalSearchParams } from "expo-router";
import {
  Navigation,
  MapPin,
  ExternalLink,
  Plus,
  Check,
  ChevronDown,
  ChevronUp,
} from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import {
  money,
  perHalf,
  cheapest,
  authoritativeOffers,
  eligible,
} from "@/lib/domain";
import { conditionLabel } from "@/lib/copy";
import { publicPriceSource } from "@/lib/public-prices";

function publicSnapshot(value?: string) {
  try {
    const url = new URL(value || "");
    return /^https?:$/.test(url.protocol) && !url.hostname.endsWith(".ts.net")
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export default function VenueDetail() {
  const { id, offer: offerId } = useLocalSearchParams<{
    id: string;
    offer?: string;
  }>();
  const { catalogue, add, plan, readonly, sharedError } = useStore();
  const venue = catalogue.venues.find((v) => v.id === id);
  const [added, setAdded] = useState(false),
    [sourceDetails, setSourceDetails] = useState(false);
  if (!venue)
    return (
      <Screen>
        <ScreenHeader title="Venue details" />
        <ScreenScroll>
          <EmptyState
            title="Venue unavailable"
            description="This place may have moved or is no longer in the directory."
          >
            <Button onPress={() => router.replace("/directory")}>
              <Text>Browse venues</Text>
            </Button>
          </EmptyState>
        </ScreenScroll>
      </Screen>
    );

  const now = new Date();
  const offer =
    authoritativeOffers(venue).find((o) => o.id === offerId) ??
    cheapest(venue, now) ??
    [...authoritativeOffers(venue)].sort(
      (a, b) => perHalf(a) - perHalf(b) || a.price - b.price,
    )[0];
  const appliesNow = !!offer && eligible(offer, now);
  const condition = offer ? conditionLabel(offer.condition) : "";
  const hasLocation = venue.latitude !== null && venue.longitude !== null;
  const destination = venue.address || `${venue.latitude},${venue.longitude}`;
  const evidenceUrl = publicSnapshot(venue.evidenceUrl);
  const priceSource = offer ? publicPriceSource(offer) : undefined;

  return (
    <Screen>
      <ScreenHeader title="Venue details" backLabel="Back to bars" />
      <ScreenScroll>
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold tracking-tight"
        >
          {venue.name}
        </Text>
        {!!venue.address && (
          <Text className="mt-2 text-muted-foreground">{venue.address}</Text>
        )}
        {!!venue.notices?.length && (
          <View className="mt-4 gap-3 rounded-xl border border-border bg-accent p-4">
            {venue.notices.map((notice) => (
              <View key={notice.source}>
                <Text className="text-sm">{notice.text}</Text>
                <Button
                  variant="link"
                  className="mt-1 self-start"
                  onPress={() => void Linking.openURL(notice.source)}
                >
                  <Text>Check source</Text>
                  <ExternalLink size={14} color="#6A0DAD" />
                </Button>
              </View>
            ))}
          </View>
        )}
        <View className="mb-6 mt-4 flex-row flex-wrap gap-2">
          {hasLocation && (
            <Button
              variant="outline"
              accessibilityLabel={"Show " + venue.name + " on map"}
              onPress={() =>
                router.push({
                  pathname: "/",
                  params: { venue: venue.id, view: "map" },
                })
              }
            >
              <MapPin size={16} color="#6A0DAD" />
              <Text>Show on map</Text>
            </Button>
          )}
          {(!!venue.address || hasLocation) && (
            <Button
              variant="outline"
              accessibilityLabel={"Walking directions to " + venue.name}
              onPress={() =>
                void Linking.openURL(
                  "https://www.google.com/maps/dir/?api=1&destination=" +
                    encodeURIComponent(destination) +
                    "&travelmode=walking",
                )
              }
            >
              <Navigation size={16} color="#6A0DAD" />
              <Text>Directions</Text>
            </Button>
          )}
        </View>
        {offer ? (
          <Card className="mb-4 gap-0 p-5">
            <View className="flex-row items-start justify-between gap-3">
              <Text className="flex-1 text-lg font-bold">{offer.beer}</Text>
              <View className="items-end">
                <Text className="text-3xl font-bold">
                  {money(perHalf(offer))}
                  <Text className="text-sm font-normal"> kr</Text>
                </Text>
                <Text className="text-xs text-muted-foreground">per 0.5 L</Text>
              </View>
            </View>
            <Text className="mt-4 font-medium">
              {offer.ml === 500
                ? "0.5 L"
                : `${money(offer.price)} kr · ${offer.ml / 1000} L`}
            </Text>
            {!!condition && (
              <Text className="mt-2 text-sm text-muted-foreground">
                {condition}
              </Text>
            )}
            {!appliesNow && (
              <Text className="mt-2 text-sm text-muted-foreground">
                This offer does not apply right now.
              </Text>
            )}
            {!priceSource && (
              <Text className="mt-3 text-sm leading-6 text-muted-foreground">
                Imported price · source unavailable. Check with the venue before
                ordering.
              </Text>
            )}
            {!readonly && (
              <Button
                className="mt-4"
                onPress={() => {
                  setAdded(add(venue, offer));
                }}
              >
                <Plus size={16} color="white" />
                <Text>
                  {added ? "Add another to Tonight" : "Add to Tonight"}
                </Text>
              </Button>
            )}
          </Card>
        ) : (
          <EmptyState
            className="mb-5"
            title="No price yet"
            description="We haven’t confirmed a beer price for this venue. Check the menu or website below."
          />
        )}
        {!!sharedError && <Text accessibilityRole="alert" className="mb-4 text-sm text-destructive">{sharedError}</Text>}
        {added && !readonly && (
          <View className="mb-5 flex-row items-center gap-2 rounded-xl bg-accent p-3">
            <Check size={16} color="#6A0DAD" />
            <Text className="text-sm">
              {plan.filter((p) => p.venueId === venue.id).length} in tonight’s
              list
            </Text>
          </View>
        )}
        <Card className="mb-5 gap-0 p-5">
          <Text className="text-lg font-bold">Opening hours</Text>
          <Text className="mt-2 text-sm leading-6">
            {venue.openingHours?.text || "Opening hours not confirmed."}
          </Text>
          {!!venue.openingHours && (
            <>
              <Text className="mt-3 text-xs text-muted-foreground">
                {venue.openingHours.sourceKind === "official"
                  ? "Published by the venue"
                  : venue.openingHours.sourceKind === "osm"
                    ? "OpenStreetMap listing · not confirmed by the venue"
                    : "Business listing · not confirmed by the venue"}{" "}
                · checked{" "}
                {new Date(venue.openingHours.checkedAt).toLocaleDateString(
                  "en-GB",
                  { day: "numeric", month: "short", year: "numeric" },
                )}
              </Text>
              {!!venue.openingHours.notes && (
                <Text className="mt-2 text-xs text-muted-foreground">
                  {venue.openingHours.notes}
                </Text>
              )}
              <Button
                variant="link"
                className="mt-2 self-start"
                accessibilityLabel={"Opening hours source for " + venue.name}
                onPress={() => void Linking.openURL(venue.openingHours!.source)}
              >
                <Text>Hours source</Text>
                <ExternalLink size={15} color="#6A0DAD" />
              </Button>
            </>
          )}
        </Card>
        <Collapsible open={sourceDetails} onOpenChange={setSourceDetails}>
          <CollapsibleTrigger asChild>
            <Button
              variant="outline"
              className="w-full justify-between"
              accessibilityState={{ expanded: sourceDetails }}
            >
              <Text>Source details</Text>
              {sourceDetails ? (
                <ChevronUp size={16} color="#6A0DAD" />
              ) : (
                <ChevronDown size={16} color="#6A0DAD" />
              )}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <View className="mt-3 gap-3">
              {!!venue.website && (
                <Button
                  variant="outline"
                  onPress={() => void Linking.openURL(venue.website!)}
                >
                  <Text>Venue website</Text>
                  <ExternalLink size={15} color="#6A0DAD" />
                </Button>
              )}
              {!!offer && (
                <Text className="text-xs text-muted-foreground">
                  {priceSource ? "Price dated" : "Record dated"}{" "}
                  {new Date(offer.checkedAt).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </Text>
              )}
              {!!priceSource && (
                <Button
                  variant="outline"
                  accessibilityLabel={"Open price source for " + venue.name}
                  onPress={() => {
                    if (priceSource) void Linking.openURL(priceSource);
                  }}
                >
                  <Text>Price source</Text>
                  <ExternalLink size={15} color="#6A0DAD" />
                </Button>
              )}
              {!!venue.menuUrl && venue.menuUrl !== offer?.source && (
                <Button
                  variant="outline"
                  onPress={() => void Linking.openURL(venue.menuUrl!)}
                >
                  <Text>Venue menu</Text>
                  <ExternalLink size={15} color="#6A0DAD" />
                </Button>
              )}
              {!!evidenceUrl && (
                <Button
                  variant="outline"
                  onPress={() => void Linking.openURL(evidenceUrl)}
                >
                  <Text>Dated menu snapshot</Text>
                  <ExternalLink size={15} color="#6A0DAD" />
                </Button>
              )}
              {!!venue.discoveryWebsite &&
                venue.discoveryWebsite !== venue.menuUrl &&
                venue.discoveryWebsite !== offer?.source && (
                  <Button
                    variant="outline"
                    onPress={() =>
                      void Linking.openURL(venue.discoveryWebsite!)
                    }
                  >
                    <Text>Website</Text>
                    <ExternalLink size={15} color="#6A0DAD" />
                  </Button>
                )}
              {!!venue.discoveryUrl && (
                <Button
                  variant="link"
                  onPress={() => void Linking.openURL(venue.discoveryUrl!)}
                >
                  <Text>OpenStreetMap · ODbL</Text>
                </Button>
              )}
            </View>
          </CollapsibleContent>
        </Collapsible>
      </ScreenScroll>
    </Screen>
  );
}
