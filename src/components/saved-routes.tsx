import { Card } from "@/components/ui/card";
import React, { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Footprints, Trash2 } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { isRoutePlan, savedRouteInvite } from "@/lib/route-sharing";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import RouteShareButton from "./route-share-button";

export default function SavedRoutes() {
  const { shared, sharedRoutes, shareUrl, removeRoute, readonly } = useStore();
  const [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  if (!shared && !sharedRoutes.length) return null;
  async function remove(id: string) {
    if (readonly) return;
    setBusy(id);
    setError("");
    try {
      await removeRoute(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the route.");
    } finally {
      setBusy("");
    }
  }
  return (
    <View className="mb-5 gap-3">
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-bold">Saved routes</Text>
        <Button variant="ghost" size="sm" onPress={() => router.push("/route")}>
          <Footprints size={15} color="#6A0DAD" />
          <Text>New route</Text>
        </Button>
      </View>
      {!sharedRoutes.length && (
        <Text className="text-sm text-muted-foreground">
          {readonly
            ? "No saved routes yet."
            : "Save a walking route to plan it together."}
        </Text>
      )}
      {sharedRoutes.map((route) => {
        const valid = isRoutePlan(route.plan);
        let invite = "";
        try {
          if (shareUrl) invite = savedRouteInvite(shareUrl, route.id);
        } catch {}
        return (
          <Card
            key={route.id}
            className="gap-0 rounded-2xl border border-border bg-card p-4"
          >
            <Text className="font-bold">{route.name}</Text>
            {valid ? (
              <Text className="mt-1 text-xs text-muted-foreground">
                {route.plan.start.name} → {route.plan.end.name} ·{" "}
                {route.plan.stops.length} stops ·{" "}
                {Math.ceil(route.plan.walk.duration / 60)} min walk
              </Text>
            ) : (
              <Text className="mt-1 text-xs text-muted-foreground">
                This saved route cannot be opened.
              </Text>
            )}
            <View className="mt-3 flex-row flex-wrap items-start gap-2">
              <Button
                variant="outline"
                size="sm"
                accessibilityLabel={"Open saved route " + route.name}
                disabled={!valid}
                onPress={() =>
                  router.push({
                    pathname: "/route",
                    params: { saved: route.id },
                  })
                }
              >
                <Text>Open</Text>
              </Button>
              <RouteShareButton
                invite={invite}
                name={route.name}
                label="Share"
                disabled={!valid}
              />
              {!readonly && (
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel={"Delete saved route " + route.name}
                  disabled={busy === route.id}
                  onPress={() => void remove(route.id)}
                >
                  <Trash2 size={14} color="#A34431" />
                  <Text>{busy === route.id ? "Deleting…" : "Delete"}</Text>
                </Button>
              )}
            </View>
          </Card>
        );
      })}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      )}
    </View>
  );
}
