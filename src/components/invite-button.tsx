import React, { useState } from "react";
import { UserPlus } from "lucide-react-native";
import { useStore } from "@/lib/store";
import { useLocalUsage } from "@/lib/local-usage";
import { Button } from "./ui/button";
import { Text } from "./ui/text";
import { InviteDialog } from "./invite-dialog";

export function InviteButton() {
  const s = useStore();
  const usage = useLocalUsage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState<{ url: string; view: boolean }>();

  async function prepare(view: boolean) {
    setBusy(true);
    setError("");
    try {
      usage.record("share_started");
      const editUrl = s.shared ? s.shareUrl : await s.createShared();
      const url = view && !s.readonly ? await s.createViewLink() : editUrl;
      setInvite({ url, view });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not create an invite. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        disabled={!s.ready || busy}
        onPress={() => {
          setInvite(undefined);
          setError("");
          setOpen(true);
        }}
      >
        <UserPlus size={17} color="#FFFFFF" />
        <Text>Invite</Text>
      </Button>
      {open && (
        <InviteDialog
          invite={invite}
          readonly={s.readonly}
          busy={busy}
          error={error}
          personal={!s.shared}
          onChoose={(view) => void prepare(view)}
          onBack={() => {
            setInvite(undefined);
            setError("");
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
