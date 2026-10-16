import React, { useState } from "react";
import { View } from "react-native";
import { ChevronDown, ChevronUp, Users } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import { Card } from "./ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";

export default function SavedGroups() {
  const { savedGroups, shared, pendingChanges, joinShared } = useStore();
  const [expanded, setExpanded] = useState(false),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const otherGroups = savedGroups.filter((group) => !shared || !group.current);
  if (!otherGroups.length) return null;
  async function open(invite: string) {
    setBusy(invite);
    setError("");
    try {
      await joinShared(invite);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open this group.");
    } finally {
      setBusy("");
    }
  }
  return (
    <Card className="mb-3 gap-0 p-3">
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start px-0"
            accessibilityState={{ expanded }}
          >
            <Users size={17} color="#6A0DAD" />
            <Text className="flex-1 text-left">Your groups</Text>
            {expanded ? (
              <ChevronUp size={15} color="#75647D" />
            ) : (
              <ChevronDown size={15} color="#75647D" />
            )}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <View className="mt-2 gap-2">
            {otherGroups.map((group) => (
              <Button
                key={group.invite}
                variant="outline"
                className="h-auto min-h-12 items-start justify-start py-3"
                accessibilityLabel={"Open saved group " + group.label}
                disabled={group.current || !!busy || !!pendingChanges}
                onPress={() => void open(group.invite)}
              >
                <View className="flex-1 gap-1">
                  <Text className="font-semibold">{group.label}</Text>
                  <Text className="text-xs text-muted-foreground">
                    {group.current
                      ? "Current group"
                      : busy === group.invite
                        ? "Opening…"
                        : group.memberName}
                  </Text>
                </View>
              </Button>
            ))}
            {!!pendingChanges && (
              <Text className="text-xs text-muted-foreground">
                Sync pending edits before switching groups.
              </Text>
            )}
          </View>
        </CollapsibleContent>
        {!!error && (
          <Text
            accessibilityRole="alert"
            className="mt-2 text-sm text-destructive"
          >
            {error}
          </Text>
        )}
      </Collapsible>
    </Card>
  );
}
