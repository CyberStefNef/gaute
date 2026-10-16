import React, { useMemo, useState } from "react";
import { View, FlatList, Pressable } from "react-native";
import {
  Screen,
  ScreenHeader,
  contentStyle,
  EmptyState,
} from "@/components/screen";
import { router, useLocalSearchParams } from "expo-router";
import { ArrowUpRight, Search } from "lucide-react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useStore } from "@/lib/store";
import { matchesSearch } from "@/lib/venue-search";
import { cheapest, money, perHalf } from "@/lib/domain";

export default function Directory() {
  const { catalogue } = useStore();
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [query, setQuery] = useState(q || "");
  const venues = useMemo(
    () =>
      catalogue.venues
        .filter((v) =>
          matchesSearch(`${v.name} ${v.address}`, query),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [catalogue, query],
  );
  return (
    <Screen>
      <ScreenHeader title="Venue directory" />
      <View className="w-full max-w-3xl self-center px-5 py-4">
        <View className="flex-row items-center rounded-xl border border-input bg-card pl-3">
          <Search size={18} color="#75647D" />
          <Input
            className="flex-1 border-0 bg-transparent shadow-none"
            accessibilityLabel="Search venue directory"
            placeholder="Find a venue or street"
            value={query}
            onChangeText={setQuery}
          />
        </View>
        <Text
          accessibilityLiveRegion="polite"
          className="mt-3 text-sm text-muted-foreground"
        >
          {venues.length}{" "}
          {query ? "matching venues" : `venues · with and without prices`}
        </Text>
      </View>
      <FlatList
        className="flex-1"
        data={venues}
        keyExtractor={(v) => v.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ ...contentStyle, paddingTop: 0, gap: 12 }}
        initialNumToRender={12}
        renderItem={({ item: venue }) => {
          const offer = cheapest(venue, new Date());
          return (
            <Card className="gap-0 py-0">
              <CardContent className="p-0">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Details for " + venue.name}
                  onPress={() =>
                    router.push({
                      pathname: "/venue/[id]",
                      params: { id: venue.id },
                    })
                  }
                  className="flex-row items-center gap-3 rounded-xl p-4 active:bg-secondary"
                >
                  <View className="min-w-0 flex-1">
                    <Text className="font-semibold leading-6">
                      {venue.name}
                    </Text>
                    {!!venue.address && (
                      <Text className="mt-1 text-xs leading-5 text-muted-foreground">
                        {venue.address}
                      </Text>
                    )}
                  </View>
                  <View className="shrink-0 items-end">
                    {offer ? (
                      <>
                        <Text className="text-lg font-semibold text-primary">
                          {money(perHalf(offer))} kr
                        </Text>
                        <Text className="text-xs text-muted-foreground">
                          per 0.5 L
                        </Text>
                      </>
                    ) : (
                      <Text className="text-xs text-muted-foreground">
                        No price yet
                      </Text>
                    )}
                  </View>
                  <ArrowUpRight size={17} color="#75647D" />
                </Pressable>
              </CardContent>
            </Card>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            title="No venues found"
            description="Try a different name, neighbourhood or street."
          >
            <Button variant="outline" onPress={() => setQuery("")}>
              <Text>Clear search</Text>
            </Button>
          </EmptyState>
        }
      />
    </Screen>
  );
}
