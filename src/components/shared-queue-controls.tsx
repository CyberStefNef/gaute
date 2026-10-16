import { useLocalUsage } from "@/lib/local-usage";
import React, { useState } from "react";
import { View, Platform } from "react-native";
import {
  Users,
  Share2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Eye,
  Smartphone,
} from "lucide-react-native";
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
import { openQueueInApp, shareLink } from "@/lib/link-actions";

export function SharedQueueControls() {
  const usage = useLocalUsage();
  const s = useStore(),
    [invite, setInvite] = useState(""),
    [expanded, setExpanded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [shownLink, setShownLink] = useState<{
      url: string;
      view: boolean;
      owner: string;
    }>(),
    [nameDraft, setNameDraft] = useState<{ member?: string; value: string }>({
      value: "",
    });
  const name =
    nameDraft.member === s.currentMemberId ? nameDraft.value : s.memberName;
  const setName = (value: string) =>
    setNameDraft({ member: s.currentMemberId, value });
  const run = async (fn: () => Promise<void>) => {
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
  };
  async function share(view: boolean) {
    usage.record("share_started");
    const url = view
      ? s.readonly
        ? s.shareUrl
        : await s.createViewLink()
      : s.shareUrl;
    try {
      if (await shareLink(url)) return;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
    }
    usage.record("share_fallback");
    setShownLink({ url, view, owner: s.shareUrl });
  }
  return (
    <Card className="mb-4 gap-0 p-4">
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            className="w-full justify-start px-0"
            accessibilityState={{ expanded }}
          >
            <Users size={18} color="#6A0DAD" />
            <Text>
              {s.shared
                ? s.readonly
                  ? "Viewing queue"
                  : "Shared queue"
                : "Plan with friends"}
            </Text>
            {expanded ? (
              <ChevronUp size={16} color="#75647D" />
            ) : (
              <ChevronDown size={16} color="#75647D" />
            )}
          </Button>
        </CollapsibleTrigger>
        {s.shared && (
          <>
            <Text className="mt-2 text-xs text-muted-foreground">
              {s.groupMembers.map((m) => m.name).join(" · ") || "Shared group"}
              {s.readonly
                ? " · View only"
                : s.isGroupAdmin
                  ? " · You are the creator"
                  : ""}
            </Text>
            <View className="mt-3 flex-row flex-wrap gap-2">
              {Platform.OS === "web" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onPress={() => void run(() => openQueueInApp(s.shareUrl))}
                >
                  <Smartphone size={15} color="#6A0DAD" />
                  <Text>Open in app</Text>
                </Button>
              )}
              {!s.readonly && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  accessibilityLabel="Share an edit invite"
                  onPress={() => void run(() => share(false))}
                >
                  <Share2 size={15} color="#6A0DAD" />
                  <Text>Edit invite</Text>
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                accessibilityLabel="Share a view-only link"
                onPress={() => void run(() => share(true))}
              >
                <Eye size={15} color="#6A0DAD" />
                <Text>View link</Text>
              </Button>
            </View>
          </>
        )}
        {s.shared && s.sharedStatus !== "synced" && (
          <Text className="mt-2 text-xs text-muted-foreground">
            {s.sharedStatus === "syncing"
              ? "Syncing…"
              : s.sharedError || "Offline · saved here"}
            {s.pendingChanges ? " · " + s.pendingChanges + " pending" : ""}
          </Text>
        )}
        {shownLink && shownLink.owner === s.shareUrl && s.shared && (
          <View className="mt-3 rounded-xl bg-background p-3">
            <Text className="mb-2 text-xs font-semibold">
              {shownLink.view ? "View-only link" : "Edit invite"}
            </Text>
            <Text
              selectable
              className="text-xs leading-5"
              style={{ flexShrink: 1 }}
            >
              {shownLink.url}
            </Text>
            <Text className="mt-2 text-xs text-muted-foreground">
              {shownLink.view
                ? "Anyone with this link can watch the queue and current bar."
                : "Anyone with this link can edit."}
            </Text>
          </View>
        )}
        <CollapsibleContent>
          <View className="mt-3 gap-3">
            {!s.readonly && (
              <>
                <Input
                  accessibilityLabel="Your name in this group"
                  value={name}
                  onChangeText={setName}
                  placeholder={s.shared ? "Your name" : "Your name (optional)"}
                  maxLength={40}
                  autoCorrect={false}
                />
                {s.shared && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      busy || !name.trim() || name.trim() === s.memberName
                    }
                    onPress={() => void run(() => s.renameMember(name))}
                  >
                    <Text>Save name</Text>
                  </Button>
                )}
              </>
            )}
            {s.shared ? (
              <View className="flex-row flex-wrap gap-2">
                {s.sharedStatus === "offline" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onPress={() => void run(s.syncShared)}
                  >
                    <RefreshCw size={14} color="#6A0DAD" />
                    <Text>Retry connection</Text>
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!s.pendingChanges || busy}
                  onPress={() => void run(s.leaveShared)}
                >
                  <Text>Personal queue</Text>
                </Button>
              </View>
            ) : (
              <Button
                disabled={busy || !s.ready}
                onPress={() =>
                  void run(() => s.createShared(name.trim() || "Host"))
                }
              >
                <Text>{busy ? "Connecting…" : "Share Tonight’s queue"}</Text>
              </Button>
            )}
            <Input
              accessibilityLabel="Friend invite link"
              value={invite}
              onChangeText={setInvite}
              placeholder="Paste an invite link"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            {!!invite && (
              <Button
                variant="outline"
                disabled={busy || !s.ready || !!s.pendingChanges}
                onPress={() =>
                  void run(async () => {
                    await s.joinShared(invite, name.trim() || undefined);
                    setInvite("");
                    setShownLink(undefined);
                  })
                }
              >
                <Text>{busy ? "Opening…" : "Open queue"}</Text>
              </Button>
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
