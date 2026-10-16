import { Card } from "@/components/ui/card";
import React, { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Footprints, Trash2, ChevronDown } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { isRoutePlan, savedRouteInvite } from "@/lib/route-sharing";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import RouteShareButton from "./route-share-button";

export default function SavedRoutes() {
  const { sharedRoutes, shareUrl, removeRoute, readonly } = useStore();
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState("");
  const [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  if (!sharedRoutes.length) return null;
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
    <Collapsible
      open={expanded}
      onOpenChange={setExpanded}
      className="mt-3 gap-2"
    >
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="justify-start">
          <Footprints size={16} color="#6A0DAD" />
          <Text className="flex-1 text-left">Saved routes</Text>
          <ChevronDown size={16} color="#75647D" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <View className="gap-2">
          <Button
            variant="outline"
            size="sm"
            onPress={() => router.push("/route")}
          >
            <Text>New route</Text>
          </Button>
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
                      onPress={() => setConfirmDelete(route.id)}
                    >
                      <Trash2 size={14} color="#A34431" />
                      <Text>{busy === route.id ? "Deleting…" : "Delete"}</Text>
                    </Button>
                  )}
                </View>
                {confirmDelete === route.id && <View className="mt-3 gap-2">
                  <Text className="text-sm">Delete this route for everyone in the group?</Text>
                  <View className="flex-row gap-2">
                    <Button size="sm" variant="destructive" disabled={!!busy} onPress={() => void remove(route.id)}><Text>Delete route</Text></Button>
                    <Button size="sm" variant="outline" onPress={() => setConfirmDelete("")}><Text>Keep route</Text></Button>
                  </View>
                </View>}
              </Card>
            );
          })}
          {!!error && (
            <Text
              accessibilityRole="alert"
              className="text-sm text-destructive"
            >
              {error}
            </Text>
          )}
        </View>
      </CollapsibleContent>
    </Collapsible>
  );
}
