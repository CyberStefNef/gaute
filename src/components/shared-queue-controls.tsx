import React, { useState } from "react";
import { View, Platform } from "react-native";
import { Users, ChevronDown, Smartphone, Link } from "lucide-react-native";
import { Text } from "./ui/text";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import { useStore } from "@/lib/store";
import { Card } from "./ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { openQueueInApp } from "@/lib/link-actions";

export function SharedQueueControls() {
  const s = useStore();
  const [invite, setInvite] = useState(""),
    [expanded, setExpanded] = useState(false),
    [joining, setJoining] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [nameDraft, setNameDraft] = useState<{
    member?: string;
    value: string;
  }>({ value: "" });
  const name =
    nameDraft.member === s.currentMemberId ? nameDraft.value : s.memberName;
  const setName = (value: string) =>
    setNameDraft({ member: s.currentMemberId, value });
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "Sharing unavailable. Check your connection and try again."
          : e instanceof Error
            ? e.message
            : "Could not connect",
      );
    } finally {
      setBusy(false);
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
            <Users size={18} color="#6A0DAD" />
            <Text className="flex-1 text-left">
              {s.shared ? "Group settings" : "Plan with friends"}
            </Text>
            <ChevronDown size={16} color="#75647D" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <View className="gap-3 border-t border-border pt-3">
            {s.shared && (
              <>
                <Text className="text-xs text-muted-foreground">
                  {s.readonly
                    ? "View only · you can’t edit this plan"
                    : s.isGroupAdmin
                      ? `${s.memberName} · Group host`
                      : `${s.memberName} · Group member`}
                </Text>
                {s.sharedStatus === "offline" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onPress={() => void run(s.syncShared)}
                  >
                    <Text>Retry connection</Text>
                  </Button>
                )}
              </>
            )}
            {!s.readonly && (
              <>
                <Text className="text-xs text-muted-foreground">
                  {s.shared ? "Your name in this group" : "Your name"}
                </Text>
                <Input
                  accessibilityLabel="Your name in this group"
                  value={name}
                  onChangeText={setName}
                  placeholder={s.shared ? "Your name" : "Your name (optional)"}
                  maxLength={40}
                  autoCorrect={false}
                />
                {s.shared ? (
                  name.trim() !== s.memberName && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !name.trim()}
                      onPress={() => void run(() => s.renameMember(name))}
                    >
                      <Text>Save name</Text>
                    </Button>
                  )
                ) : (
                  <Button
                    disabled={busy || !s.ready}
                    onPress={() =>
                      void run(async () => {
                        await s.createShared(name.trim() || "Host");
                        setExpanded(false);
                      })
                    }
                  >
                    <Text>{busy ? "Creating…" : "Create shared plan"}</Text>
                  </Button>
                )}
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="justify-start px-0"
              accessibilityState={{ expanded: joining }}
              onPress={() => setJoining(!joining)}
            >
              <Link size={15} color="#6A0DAD" />
              <Text>Join with an invite</Text>
            </Button>
            {joining && (
              <>
                <Input
                  accessibilityLabel="Friend invite link"
                  value={invite}
                  onChangeText={setInvite}
                  placeholder="Paste an invite link"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
                <Button
                  variant="outline"
                  disabled={
                    busy || !s.ready || !!s.pendingChanges || !invite.trim()
                  }
                  onPress={() =>
                    void run(async () => {
                      await s.joinShared(invite, name.trim() || undefined);
                      setInvite("");
                      setJoining(false);
                      setExpanded(false);
                    })
                  }
                >
                  <Text>{busy ? "Opening…" : "Open shared plan"}</Text>
                </Button>
              </>
            )}
            {s.shared && (
              <View className="gap-1 border-t border-border pt-2">
                {Platform.OS === "web" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start"
                    disabled={busy}
                    onPress={() => void run(() => openQueueInApp(s.shareUrl))}
                  >
                    <Smartphone size={15} color="#6A0DAD" />
                    <Text>Open in app</Text>
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start"
                  disabled={!!s.pendingChanges || busy}
                  onPress={() => void run(s.leaveShared)}
                >
                  <Text>Back to personal plan</Text>
                </Button>
                {!!s.pendingChanges && (
                  <Text className="text-xs text-muted-foreground">
                    Waiting for edits to sync before switching plans.
                  </Text>
                )}
              </View>
            )}
          </View>
        </CollapsibleContent>
        {!!error && (
          <Text
            accessibilityRole="alert"
            className="mt-3 text-sm text-destructive"
          >
            {error}
          </Text>
        )}
      </Collapsible>
    </Card>
  );
}
