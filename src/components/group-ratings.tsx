import React, { useState } from "react";
import { View, Pressable } from "react-native";
import {
  Star,
  ChevronDown,
  Ellipsis,
  Eye,
  LockKeyhole,
} from "lucide-react-native";
import { Text } from "./ui/text";
import { Button } from "./ui/button";
import { useStore } from "@/lib/store";
import { Card } from "./ui/card";
import type { GroupRatingRound } from "@/lib/shared-protocol";

const descriptions = ["Poor", "Okay", "Good", "Great", "Excellent"];
export function GroupRatings() {
  const s = useStore();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false),
    [history, setHistory] = useState(false);
  if (!s.shared) return null;
  const venues = [
    ...new Map(
      s.plan.map((p) => [p.venueId, { id: p.venueId, name: p.venue }]),
    ).values(),
  ];
  const voting = [...s.groupRounds]
    .reverse()
    .filter((r) => r.status === "voting");
  const revealed = [...s.groupRounds]
    .reverse()
    .filter((r) => r.status === "revealed");
  const host =
    s.groupMembers.find((m) => m.id === s.groupAdminMemberId)?.name ||
    "The host";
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
    <View className="gap-3">
      {s.isGroupAdmin && (
        <View>
          <Button
            variant="ghost"
            size="sm"
            className="self-end"
            disabled={busy || !venues.length}
            onPress={() => setChoosing(!choosing)}
            accessibilityState={{ expanded: choosing }}
          >
            <Star size={18} color="#6A0DAD" />
            <Text>
              {choosing
                ? "Cancel"
                : voting.length
                  ? "Rate another bar"
                  : "Rate a bar"}
            </Text>
          </Button>
          {!venues.length && (
            <Text className="mt-2 text-sm text-muted-foreground">
              Add a bar to the plan first.
            </Text>
          )}
          {choosing && (
            <Card className="mt-2 gap-1 p-2">
              {[...venues]
                .sort(
                  (a, b) =>
                    Number(b.id === s.groupCurrentVenueId) -
                    Number(a.id === s.groupCurrentVenueId),
                )
                .map((venue) => (
                  <Button
                    key={venue.id}
                    variant="ghost"
                    disabled={
                      busy || voting.some((r) => r.venueId === venue.id)
                    }
                    className="h-auto min-h-11 justify-start"
                    accessibilityLabel={"Start rating " + venue.name}
                    onPress={() =>
                      void run(() => s.startRatingRound(venue.id, venue.name))
                    }
                  >
                    <Text className="min-w-0 flex-1 text-left">
                      {venue.name}
                    </Text>
                    {venue.id === s.groupCurrentVenueId && (
                      <Text className="text-xs text-muted-foreground">
                        Meeting point
                      </Text>
                    )}
                  </Button>
                ))}
            </Card>
          )}
        </View>
      )}
      {!voting.length && !revealed.length && (
        <View className="gap-2 py-4">
          <Text className="font-semibold">No ratings yet</Text>
          <Text className="text-sm leading-5 text-muted-foreground">
            {s.isGroupAdmin
              ? "Choose a bar, then everyone rates it from 1 to 5."
              : `${host} can start a rating for the group.`}
          </Text>
        </View>
      )}
      {voting.map((round) => (
        <RatingRound
          key={round.id}
          round={round}
          busy={busy}
          onVote={(score) => void run(() => s.voteRating(round.id, score))}
          onReveal={() => void run(() => s.revealRatingRound(round.id))}
        />
      ))}
      {revealed[0] && (
        <RatingRound
          key={revealed[0].id}
          round={revealed[0]}
          busy={busy}
          onVote={() => {}}
          onReveal={() => {}}
        />
      )}
      {revealed.length > 1 && (
        <>
          <Button
            variant="ghost"
            className="justify-between"
            onPress={() => setHistory(!history)}
            accessibilityState={{ expanded: history }}
          >
            <Text>Past ratings · {revealed.length - 1}</Text>
            <ChevronDown size={17} color="#75647D" />
          </Button>
          {history &&
            revealed
              .slice(1)
              .map((round) => (
                <RatingRound
                  key={round.id}
                  round={round}
                  busy={busy}
                  onVote={() => {}}
                  onReveal={() => {}}
                />
              ))}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      )}
    </View>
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
  const s = useStore();
  const [options, setOptions] = useState(false),
    [showMembers, setShowMembers] = useState(false);
  const eligible =
    !s.readonly &&
    !!s.currentMemberId &&
    round.eligibleMemberIds.includes(s.currentMemberId);
  const submitted = round.submittedMemberIds.length,
    total = round.eligibleMemberIds.length;
  const memberName = (id: string) =>
    (s.groupMembers.find((m) => m.id === id)?.name || "Group member") +
    (id === s.currentMemberId ? " (you)" : "");
  const waiting = round.eligibleMemberIds.filter(
    (id) => !round.submittedMemberIds.includes(id),
  );
  const scores = round.status === "revealed" ? round.ratings || [] : [];
  const average = scores.length
    ? scores.reduce((sum, r) => sum + r.score, 0) / scores.length
    : undefined;
  return (
    <Card className="gap-3 p-3">
      <View className="flex-row items-start gap-2">
        <Text className="min-w-0 flex-1 font-semibold">{round.venueName}</Text>
        {round.status === "voting" && s.isGroupAdmin && (
          <Button
            size="icon"
            variant="ghost"
            className="-mr-1 -mt-2"
            disabled={busy}
            accessibilityLabel={"Rating options for " + round.venueName}
            accessibilityState={{ expanded: options }}
            onPress={() => setOptions(!options)}
          >
            <Ellipsis size={20} color="#75647D" />
          </Button>
        )}
      </View>
      {round.status === "voting" ? (
        <>
          <View className="gap-2">
            <Text
              accessibilityLiveRegion="polite"
              className="text-xs text-muted-foreground"
            >
              {submitted} of {total} rated
            </Text>
            <View className="h-1 overflow-hidden rounded-full bg-secondary">
              <View
                className="h-1 rounded-full bg-primary"
                style={{ width: `${total ? (submitted / total) * 100 : 0}%` }}
              />
            </View>
          </View>
          {eligible ? (
            <>
              <View
                accessibilityLabel={"Your rating for " + round.venueName}
                className="flex-row gap-2"
              >
                {[1, 2, 3, 4, 5].map((score) => (
                  <Pressable
                    key={score}
                    accessibilityRole="button"
                    accessibilityLabel={`Rate ${round.venueName} ${score} out of 5 stars, ${descriptions[score - 1]}`}
                    accessibilityState={{
                      selected: round.myScore === score,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => onVote(score)}
                    className={
                      "h-12 flex-1 items-center justify-center rounded-xl " +
                      (round.myScore === score
                        ? "bg-secondary"
                        : "bg-background")
                    }
                  >
                    <Star
                      size={26}
                      color="#6A0DAD"
                      fill={
                        (round.myScore || 0) >= score
                          ? "#FFD700"
                          : "transparent"
                      }
                    />
                  </Pressable>
                ))}
              </View>
              <Text accessibilityLiveRegion="polite" className="text-sm">
                {busy
                  ? "Saving…"
                  : round.myScore
                    ? `Your rating: ${round.myScore}/5 · ${descriptions[round.myScore - 1]} · Saved`
                    : "Tap a star to rate this bar"}
              </Text>
            </>
          ) : (
            <Text className="text-sm text-muted-foreground">
              {s.readonly
                ? "View only · results appear after everyone rates."
                : "You joined after this rating started. You can rate the next bar."}
            </Text>
          )}
          <View className="flex-row items-start gap-2">
            <LockKeyhole size={13} color="#75647D" style={{ marginTop: 3 }} />
            <Text className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
              Scores stay hidden until everyone rates.
              {round.myScore && eligible
                ? " You can change yours until then."
                : ""}
            </Text>
          </View>
          {waiting.length > 0 && (
            <Text className="text-xs leading-5 text-muted-foreground">
              Waiting for {waiting.map(memberName).join(", ")}
            </Text>
          )}
          {options && s.isGroupAdmin && (
            <View className="gap-2 border-t border-border pt-3">
              <Text className="text-sm text-muted-foreground">
                Reveal now and close voting for everyone?
              </Text>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || submitted === 0}
                onPress={onReveal}
              >
                <Eye size={16} color="#6A0DAD" />
                <Text>
                  Reveal {submitted} submitted{" "}
                  {submitted === 1 ? "rating" : "ratings"}
                </Text>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => setOptions(false)}
              >
                <Text>Keep voting</Text>
              </Button>
            </View>
          )}
        </>
      ) : (
        <>
          <View className="flex-row items-center gap-2">
            <Star size={24} color="#6A0DAD" fill="#FFD700" />
            <Text className="text-3xl font-bold text-primary">
              {average === undefined ? "—" : average.toFixed(1)}
              <Text className="text-sm text-muted-foreground"> / 5</Text>
            </Text>
            <Text className="ml-auto text-xs text-muted-foreground">
              {scores.length} {scores.length === 1 ? "rating" : "ratings"} ·
              Revealed
            </Text>
          </View>
          {(showMembers ? scores : scores.slice(0, 3)).map((r) => (
            <View
              key={r.memberId}
              className="flex-row items-center justify-between gap-3"
            >
              <Text className="min-w-0 flex-1 text-sm">
                {memberName(r.memberId)}
              </Text>
              <View className="flex-row items-center gap-1">
                <Text className="text-sm font-semibold">{r.score}</Text>
                <Star size={13} color="#6A0DAD" fill="#FFD700" />
              </View>
            </View>
          ))}
          {scores.length > 3 && (
            <Button
              variant="ghost"
              size="sm"
              onPress={() => setShowMembers(!showMembers)}
              accessibilityState={{ expanded: showMembers }}
            >
              <Text>{showMembers ? "Show less" : "All ratings"}</Text>
            </Button>
          )}
          {scores.length === 0 && (
            <Text className="text-sm text-muted-foreground">
              Closed without any ratings.
            </Text>
          )}
        </>
      )}
    </Card>
  );
}
