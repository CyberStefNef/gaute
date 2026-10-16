import React, { useState } from "react";
import { Modal, ScrollView, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import QRCode from "react-native-qrcode-svg";
import { Eye, Link, Share2, Users, X } from "lucide-react-native";
import { CopyLink } from "./copy-link";
import { shareLink } from "@/lib/link-actions";
import { useLocalUsage } from "@/lib/local-usage";
import { Button } from "./ui/button";
import { Text } from "./ui/text";

export function InviteDialog({
  invite,
  readonly,
  busy,
  error: preparationError,
  personal,
  onChoose,
  onBack,
  onClose,
}: {
  invite?: { url: string; view: boolean };
  readonly: boolean;
  busy: boolean;
  error: string;
  personal: boolean;
  onChoose: (view: boolean) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const size = Math.max(120, Math.min(320, width - 96));
  const usage = useLocalUsage();
  const [sharing, setSharing] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [error, setError] = useState("");

  async function share() {
    if (!invite) return;
    setSharing(true);
    setError("");
    try {
      if (await shareLink(invite.url)) return;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      setError("Could not open sharing. You can copy the link below.");
    } finally {
      setSharing(false);
    }
    usage.record("share_fallback");
    setShowLink(true);
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-card">
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            padding: 16,
          }}
        >
          <View className="w-full max-w-sm self-center gap-4">
            <View className="flex-row items-center justify-between">
              <Text accessibilityRole="header" className="text-2xl font-bold">
                Invite
              </Text>
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel="Close invite"
                onPress={onClose}
              >
                <X size={22} color="#6A0DAD" />
              </Button>
            </View>
            {!invite ? (
              <>
                <Text className="text-base text-muted-foreground">
                  {readonly
                    ? "Invite friends to view this plan."
                    : "Choose what your friends can do."}
                </Text>
                {personal && (
                  <Text className="text-sm text-muted-foreground">
                    This will share your planned beers with a new group.
                  </Text>
                )}
                {!readonly && (
                  <View className="gap-2">
                    <Button disabled={busy} onPress={() => onChoose(false)}>
                      <Users size={18} color="#FFFFFF" />
                      <Text>Join & edit</Text>
                    </Button>
                    <Text className="text-sm text-muted-foreground">
                      Add beers, edit the plan and take part in ratings.
                    </Text>
                  </View>
                )}
                <View className="gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onPress={() => onChoose(true)}
                  >
                    <Eye size={18} color="#6A0DAD" />
                    <Text>View only</Text>
                  </Button>
                  <Text className="text-sm text-muted-foreground">
                    See the plan, check-ins and revealed ratings without making
                    changes.
                  </Text>
                </View>
                {busy && (
                  <Text accessibilityLiveRegion="polite">
                    Preparing invite…
                  </Text>
                )}
                {!!preparationError && (
                  <Text
                    accessibilityRole="alert"
                    className="text-sm text-destructive"
                  >
                    {preparationError}
                  </Text>
                )}
              </>
            ) : (
              <>
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-lg font-semibold">
                    {invite.view ? "View only" : "Join & edit"}
                  </Text>
                  {!readonly && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() => {
                        setShowLink(false);
                        setError("");
                        onBack();
                      }}
                    >
                      <Text>Change access</Text>
                    </Button>
                  )}
                </View>
                <View
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={`Invite QR code with Gaute logo · ${invite.view ? "View only" : "Join & edit"}`}
                  className="self-center rounded-xl bg-white p-2"
                >
                  <QRCode
                    value={invite.url}
                    size={size}
                    color="#000000"
                    backgroundColor="#FFFFFF"
                    quietZone={24}
                    ecl="H"
                    logo={require("../../assets/icon.png")}
                    logoSize={size * 0.16}
                    logoMargin={4}
                    logoBackgroundColor="#FFFFFF"
                  />
                </View>
                <Text className="text-center text-base font-medium">
                  Scan with your phone’s camera
                </Text>
                <Text className="text-center text-sm text-muted-foreground">
                  {invite.view
                    ? "See the plan, check-ins and revealed ratings without making changes."
                    : "Join the group, edit the plan and take part in ratings."}
                </Text>
                <Button disabled={sharing} onPress={() => void share()}>
                  <Share2 size={18} color="#FFFFFF" />
                  <Text>{sharing ? "Opening…" : "Share link"}</Text>
                </Button>
                <CopyLink key={invite.url} url={invite.url} />
                <Button
                  variant="outline"
                  accessibilityState={{ expanded: showLink }}
                  onPress={() => setShowLink(!showLink)}
                >
                  <Link size={18} color="#6A0DAD" />
                  <Text>{showLink ? "Hide link" : "Show link"}</Text>
                </Button>
                {showLink && (
                  <Text selectable className="text-sm leading-5">
                    {invite.url}
                  </Text>
                )}
                {!!error && (
                  <Text
                    accessibilityRole="alert"
                    className="text-sm text-destructive"
                  >
                    {error}
                  </Text>
                )}
              </>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
