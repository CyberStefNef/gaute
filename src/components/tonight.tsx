import React, { useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { router } from "expo-router";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  MapPin,
  Plus,
  Star,
  Trash2,
  Users,
} from "lucide-react-native";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import { Input } from "./ui/input";
import { Card } from "./ui/card";
import { useStore } from "@/lib/store";
import { conditionLabel } from "@/lib/copy";
import { money, type PlannedBeer } from "@/lib/domain";
import { contentStyle } from "./screen";
import CurrentBar from "./current-bar";
import { GroupRatings } from "./group-ratings";
import { SharedQueueControls } from "./shared-queue-controls";
import SavedGroups from "./saved-groups";
import SavedRoutes from "./saved-routes";
import { InviteButton } from "./invite-button";

type Panel = "plan" | "people" | "ratings";
export default function Tonight({
  onExplore,
  initialPanel = "plan",
}: {
  onExplore: () => void;
  initialPanel?: Panel;
}) {
  const s = useStore();
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [showDone, setShowDone] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const currentPanel = s.shared ? panel : "plan";
  const pending = s.plan.filter((p) => !p.done),
    completed = s.plan.filter((p) => p.done);
  const voting = s.groupRounds.filter(
    (r) =>
      r.status === "voting" &&
      !s.readonly &&
      !!s.currentMemberId &&
      r.eligibleMemberIds.includes(s.currentMemberId) &&
      r.myScore === undefined,
  );
  const currentGroup = s.savedGroups.find((g) => g.current);
  return (
    <View className="min-h-0 flex-1">
      <View className="border-b border-border bg-card px-3 pb-2">
        <View className="w-full max-w-3xl self-center">
          <View className="min-h-8 flex-row items-center gap-2">
            <Users size={13} color="#75647D" />
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-xs text-muted-foreground"
            >
              {s.shared ? currentGroup?.label || "Shared group" : "Your plan"}
            </Text>
            {s.shared && (
              <Text
                numberOfLines={1}
                style={{ maxWidth: "45%" }}
                className="text-xs text-muted-foreground"
              >
                {s.readonly ? "View only" : `You: ${s.memberName}`}
              </Text>
            )}
            <InviteButton />
          </View>
          {s.shared && (
            <>
              <View
                accessibilityRole="tablist"
                accessibilityLabel="Tonight sections"
                className="flex-row rounded-xl bg-background p-1"
              >
                {(
                  [
                    { key: "plan", label: "Plan" },
                    { key: "people", label: "People" },
                    { key: "ratings", label: "Ratings" },
                  ] as const
                ).map(({ key, label }) => (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={
                      label +
                      (key === "ratings" && voting.length
                        ? ", your rating needed"
                        : "")
                    }
                    accessibilityState={{ selected: currentPanel === key }}
                    aria-selected={currentPanel === key}
                    onPress={() => setPanel(key)}
                    className={
                      "min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg " +
                      (currentPanel === key ? "bg-secondary" : "")
                    }
                  >
                    <Text
                      className={
                        "text-sm " +
                        (currentPanel === key
                          ? "font-semibold text-primary"
                          : "text-muted-foreground")
                      }
                    >
                      {label}
                    </Text>
                    {key === "ratings" && voting.length > 0 && (
                      <View className="h-2 w-2 rounded-full bg-primary" />
                    )}
                  </Pressable>
                ))}
              </View>
              {(s.sharedStatus === "offline" || !!s.sharedError) && (
                <View className="mt-2 gap-1">
                  <Text accessibilityRole="alert" className="text-xs text-destructive">
                    {s.sharedError || (s.pendingChanges ? "Offline · edits saved on this device" : "Offline · showing last saved group update")}
                  </Text>
                  <Button variant="outline" size="sm" className="self-start" disabled={retrying}
                    onPress={() => { setRetrying(true); void s.syncShared().finally(() => setRetrying(false)); }}>
                    <Text>{retrying ? "Connecting…" : "Retry connection"}</Text>
                  </Button>
                </View>
              )}
            </>
          )}
        </View>
      </View>
      <ScrollView
        key={currentPanel}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerStyle={{
          ...contentStyle,
          padding: 12,
          paddingBottom: 24,
        }}
      >
        {currentPanel === "plan" ? (
          <>
            {s.plan.length > 0 && (
              <View className="mb-2 flex-row items-center justify-between gap-2">
                <Text className="text-sm font-semibold">
                  {s.plan.length} {s.plan.length === 1 ? "beer" : "beers"} ·{" "}
                  {money(s.plan.reduce((sum, p) => sum + p.price, 0))} kr
                </Text>
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel="View queue map"
                  onPress={() => router.push("/queue-map")}
                >
                  <MapPin size={17} color="#6A0DAD" />
                  <Text>Map</Text>
                </Button>
              </View>
            )}
            {s.shared && (
              <CurrentBar compact onPeople={() => setPanel("people")} />
            )}
            {voting.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                className="mb-3 justify-start"
                onPress={() => setPanel("ratings")}
              >
                <Star size={16} color="#6A0DAD" />
                <Text>Your rating is needed</Text>
              </Button>
            )}
            {!s.plan.length && (
              <View className="gap-3 py-5">
                <Text className="font-semibold">No beers planned</Text>
                <Button className="self-start" onPress={onExplore}>
                  <Plus size={18} color="white" />
                  <Text>{s.readonly ? "Explore bars" : "Add a beer"}</Text>
                </Button>
              </View>
            )}
            {pending.map((p) => (
              <BeerRow key={p.id} beer={p} />
            ))}
            {!!completed.length && (
              <View className="mt-2">
                <Button
                  variant="ghost"
                  className="justify-between"
                  accessibilityState={{ expanded: showDone }}
                  onPress={() => setShowDone(!showDone)}
                >
                  <Text>Finished · {completed.length}</Text>
                  {showDone ? (
                    <ChevronUp size={17} color="#75647D" />
                  ) : (
                    <ChevronDown size={17} color="#75647D" />
                  )}
                </Button>
                {showDone && (
                  <>
                    {completed.map((p) => (
                      <BeerRow key={p.id} beer={p} />
                    ))}
                    {!s.readonly && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="self-start"
                        onPress={() => {
                          if (confirmClear) { s.clearDone(); setConfirmClear(false); }
                          else setConfirmClear(true);
                        }}
                      >
                        <Text>{confirmClear ? `Remove ${completed.length} finished beers? Tap to confirm` : "Clear finished beers"}</Text>
                      </Button>
                    )}
                    {confirmClear && <Button variant="ghost" size="sm" onPress={() => setConfirmClear(false)}><Text>Keep finished beers</Text></Button>}
                  </>
                )}
              </View>
            )}
            {!!s.plan.length && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 self-start"
                onPress={onExplore}
              >
                <Plus size={17} color="#6A0DAD" />
                <Text>{s.readonly ? "Explore bars" : "Add a beer"}</Text>
              </Button>
            )}
            {!s.shared && (
              <View className="mt-4">
                <SharedQueueControls />
                <SavedGroups />
              </View>
            )}
            <SavedRoutes />
          </>
        ) : currentPanel === "people" ? (
          <>
            <CurrentBar />
            <View className="mt-4">
              <SharedQueueControls />
              <SavedGroups />
            </View>
          </>
        ) : (
          <GroupRatings />
        )}
      </ScrollView>
    </View>
  );
}
function BeerRow({ beer: p }: { beer: PlannedBeer }) {
  const s = useStore();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const index = s.plan.findIndex((b) => b.id === p.id);
  const peers = s.plan.filter((b) => b.done === p.done);
  const peerIndex = peers.findIndex((b) => b.id === p.id);
  function move(delta: number) {
    const neighbor = peers[peerIndex + delta];
    if (neighbor)
      s.move(p.id, s.plan.findIndex((b) => b.id === neighbor.id) - index);
  }
  return (
    <Card className="mb-2 gap-0 p-3">
      <View className="flex-row items-start gap-2">
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={`${p.beer} at ${p.venue}`}
          accessibilityState={{ checked: p.done, disabled: s.readonly }}
          disabled={s.readonly}
          onPress={() => s.toggle(p.id)}
          className="h-11 w-11 items-center justify-center"
        >
          <View
            className={
              "h-6 w-6 items-center justify-center rounded-md border " +
              (p.done
                ? "border-primary bg-primary"
                : "border-input bg-background")
            }
          >
            {p.done && <Check size={17} color="white" />}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"Details for " + p.venue}
          className="min-h-11 min-w-0 flex-1 justify-center"
          onPress={() =>
            router.push({ pathname: "/venue/[id]", params: { id: p.venueId } })
          }
        >
          <Text
            className={
              "text-sm font-semibold " + (p.done ? "text-muted-foreground" : "")
            }
          >
            {p.venue}
          </Text>
          <Text className="mt-1 text-xs leading-5 text-muted-foreground">
            {p.beer} · {p.ml / 1000} L · {money(p.price)} kr
          </Text>
        </Pressable>
        {!s.readonly && (
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2"
            accessibilityLabel={"Edit " + p.beer + " at " + p.venue}
            accessibilityState={{ expanded: editing }}
            onPress={() => setEditing(!editing)}
          >
            <Ellipsis size={19} color="#75647D" />
          </Button>
        )}
      </View>
      {!!conditionLabel(p.condition) && (
        <Text className="ml-10 mt-1 text-xs text-muted-foreground">
          {conditionLabel(p.condition)}
        </Text>
      )}
      {!!p.note && !editing && (
        <Text className="ml-10 mt-1 text-xs leading-5 text-muted-foreground">
          {p.note}
        </Text>
      )}
      {editing && !s.readonly && (
        <View className="mt-3 gap-2 border-t border-border pt-3">
          <Input
            maxLength={2000}
            accessibilityLabel={"Note for " + p.beer + " at " + p.venue}
            placeholder="Add a note…"
            value={p.note}
            onChangeText={(t) => s.note(p.id, t)}
            className="text-sm"
          />
          {confirmRemove && <View className="gap-2 rounded-xl bg-secondary p-3">
            <Text className="text-sm">Remove {p.beer} from the plan?</Text>
            <View className="flex-row gap-2">
              <Button variant="destructive" size="sm" onPress={() => s.remove(p.id)}><Text>Remove beer</Text></Button>
              <Button variant="outline" size="sm" onPress={() => setConfirmRemove(false)}><Text>Keep beer</Text></Button>
            </View>
          </View>}
          <View className="flex-row items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={"Move " + p.beer + " earlier"}
              disabled={peerIndex === 0}
              onPress={() => move(-1)}
            >
              <ChevronUp size={19} color="#75647D" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={"Move " + p.beer + " later"}
              disabled={peerIndex === peers.length - 1}
              onPress={() => move(1)}
            >
              <ChevronDown size={19} color="#75647D" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={"Remove " + p.beer + " from tonight"}
              onPress={() => setConfirmRemove(true)}
            >
              <Trash2 size={18} color="#A34431" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onPress={() => { setEditing(false); setConfirmRemove(false); }}
            >
              <Text>Done</Text>
            </Button>
          </View>
        </View>
      )}
    </Card>
  );
}
