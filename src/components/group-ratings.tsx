import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { Star, MapPin, Eye } from "lucide-react-native";
import { Text } from "./ui/text";
import { Button } from "./ui/button";
import { useStore } from "@/lib/store";
import { Card } from "./ui/card";
import type { GroupRatingRound } from "@/lib/shared-protocol";

export function GroupRatings() {
  const s = useStore(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [choosing, setChoosing] = useState(false),
    [history, setHistory] = useState(false);
  if (!s.shared) return null;
  const venues = [
    ...new Map(
      s.plan.map((p) => [p.venueId, { id: p.venueId, name: p.venue }]),
    ).values(),
  ];
  const rounds = s.groupRounds;
  const current =
    rounds.find((r) => r.id === s.groupCurrentRoundId) ||
    rounds.find(
      (r) => r.status === "voting" && r.venueId === s.groupCurrentVenueId,
    ) ||
    [...rounds].reverse().find((r) => r.venueId === s.groupCurrentVenueId) ||
    rounds[rounds.length - 1];
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      setChoosing(false);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not save your rating. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-4 gap-3 p-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-base font-semibold">Group ratings</Text>
        {s.isGroupAdmin && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onPress={() => setChoosing(!choosing)}
          >
            <MapPin size={14} color="#6A0DAD" />
            <Text>{current ? "New vote" : "Start vote"}</Text>
          </Button>
        )}
      </View>
      <Text className="text-xs text-muted-foreground">
        Private to this group.
      </Text>
      {choosing && !s.readonly && s.isGroupAdmin && (
        <View className="gap-2">
          <Text className="text-xs text-muted-foreground">
            Choose a bar to rate.
          </Text>
          {venues.map((v) => (
            <Button
              key={v.id}
              variant="outline"
              disabled={busy}
              className="h-auto justify-start py-3"
              accessibilityLabel={"Start voting at " + v.name}
              onPress={() => void run(() => s.startRatingRound(v.id, v.name))}
            >
              <Text className="flex-1">{v.name}</Text>
            </Button>
          ))}
          {!venues.length && (
            <Text className="text-sm text-muted-foreground">
              Add a beer to Tonight to choose its bar.
            </Text>
          )}
        </View>
      )}
      {current ? (
        <RatingRound
          key={current.id}
          round={current}
          busy={busy}
          onVote={(score) => void run(() => s.voteRating(current.id, score))}
          onReveal={() => void run(() => s.revealRatingRound(current.id))}
        />
      ) : (
        <Text className="text-sm text-muted-foreground">
          {s.isGroupAdmin
            ? "Start a private vote for a bar."
            : "The group creator can start a vote."}
        </Text>
      )}
      {rounds.some((r) => r.id !== current?.id && r.status === "revealed") && (
        <Button variant="ghost" size="sm" onPress={() => setHistory(!history)}>
          <Text>{history ? "Hide earlier ratings" : "Earlier ratings"}</Text>
        </Button>
      )}
      {history &&
        [...rounds]
          .reverse()
          .filter((r) => r.id !== current?.id && r.status === "revealed")
          .map((r) => (
            <View key={r.id} className="border-t border-border pt-3">
              <RatingRound
                round={r}
                busy={busy}
                onVote={() => {}}
                onReveal={() => {}}
              />
            </View>
          ))}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      )}
    </Card>
  );
}
function RatingRound({
  round,
  busy,
  onVote,
  onReveal,
}: {
  round: GroupRatingRound;
  busy: boolean;
  onVote: (score: number) => void;
  onReveal: () => void;
}) {
  const s = useStore(),
    [forceReveal, setForceReveal] = useState(false),
    eligible =
      !s.readonly &&
      !!s.currentMemberId &&
      round.eligibleMemberIds.includes(s.currentMemberId),
    submitted = round.submittedMemberIds.length,
    total = round.eligibleMemberIds.length,
    complete = total > 0 && submitted >= total;
  return (
    <View className="gap-3">
      <Text className="font-semibold">{round.venueName}</Text>
      {round.status === "voting" ? (
        <>
          <Text className="text-xs text-muted-foreground">
            {submitted} of {total} voted · scores stay hidden until revealed
          </Text>
          {eligible ? (
            <>
              <Text className="text-sm">
                {round.myScore
                  ? "Your rating: " + round.myScore + " / 5"
                  : "How was this bar?"}
              </Text>
              <View className="flex-row gap-2">
                {[1, 2, 3, 4, 5].map((score) => (
                  <Pressable
                    key={score}
                    accessibilityRole="button"
                    accessibilityLabel={
                      "Rate " +
                      round.venueName +
                      " " +
                      score +
                      " out of 5 stars"
                    }
                    accessibilityState={{
                      selected: round.myScore === score,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => onVote(score)}
                    className={
                      "h-11 flex-1 items-center justify-center rounded-xl border " +
                      (round.myScore === score
                        ? "border-primary bg-accent"
                        : "border-border bg-white")
                    }
                  >
                    <Star
                      size={21}
                      color="#6A0DAD"
                      fill={
                        (round.myScore || 0) >= score
                          ? "#FFD700"
                          : "transparent"
                      }
                    />
                    <Text className="text-xs">{score}</Text>
                  </Pressable>
                ))}
              </View>
              <Text className="text-xs text-muted-foreground">
                You can change your vote before the reveal.
              </Text>
            </>
          ) : (
            <Text className="text-sm text-muted-foreground">
              {s.readonly
                ? "View only · ratings appear after reveal."
                : s.currentMemberId
                  ? "You joined after this vote started. You can join the next one."
                  : "Set your name in the group settings to join the next vote."}
            </Text>
          )}
          {s.isGroupAdmin &&
            (complete ? (
              <Button variant="outline" disabled={busy} onPress={onReveal}>
                <Eye size={16} color="#6A0DAD" />
                <Text>Reveal ratings</Text>
              </Button>
            ) : forceReveal ? (
              <View className="gap-2">
                <Text className="text-xs text-muted-foreground">
                  This ends voting for everyone.
                </Text>
                <Button
                  variant="outline"
                  disabled={busy || submitted === 0}
                  onPress={onReveal}
                >
                  <Text>
                    Reveal {submitted} submitted{" "}
                    {submitted === 1 ? "rating" : "ratings"}
                  </Text>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => setForceReveal(false)}
                >
                  <Text>Keep voting</Text>
                </Button>
              </View>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || submitted === 0}
                onPress={() => setForceReveal(true)}
              >
                <Text>End vote early</Text>
              </Button>
            ))}
        </>
      ) : (
        <>
          <Text className="text-xs text-muted-foreground">
            Group ratings · revealed
          </Text>
          {(round.ratings || []).map((r) => (
            <View
              key={r.memberId}
              className="flex-row items-center justify-between gap-3"
            >
              <Text className="min-w-0 flex-1 text-sm">
                {s.groupMembers.find((m) => m.id === r.memberId)?.name ||
                  "Group member"}
              </Text>
              <Text className="font-semibold">{r.score} / 5 ★</Text>
            </View>
          ))}
        </>
      )}
    </View>
  );
}
