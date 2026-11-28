import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../convex/_generated/api';
import { durationText } from '@/lib/evening-stats';
import { useTranslation } from '@/lib/language';
import { shareCard } from '@/lib/share-card';
import { resolveSocialNight } from '@/lib/social-night';
import { useSocialQuery } from '@/lib/social-context';
import { useNow } from '@/lib/use-now';
import { ShareCardPreview } from './share-card';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Text } from './ui/text';

type Memory = {
  yearsAgo: number;
  date: string;
  stops: { venueId: string; venueName: string }[];
  bars: number;
  minutes: number;
};

const localDate = (date: string, locale: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Tonight's night date on this phone (before 06:00 is still last night), or
 * null when the zone is unknown or its 06:00 boundary is ambiguous. The night
 * resolver throws then; a memory card must not take Activity down with it.
 */
function tonightDate(now: number) {
  try {
    return resolveSocialNight(now, Intl.DateTimeFormat().resolvedOptions().timeZone).date;
  } catch {
    return null;
  }
}

/**
 * "One year ago tonight": the person's own evenings on this night in earlier
 * years. Private, shown only on the day, and shareable as an image.
 */
export function Memories() {
  const tonight = tonightDate(useNow().getTime());
  const memories = useSocialQuery(api.records.memories, { date: tonight ?? '' }, tonight !== null);
  if (!memories.data?.length) return null;
  return (
    <View className="gap-3 border-b border-border py-3">
      {memories.data.map((memory) => (
        <MemoryCard key={memory.date} memory={memory} />
      ))}
    </View>
  );
}

function MemoryCard({ memory }: { memory: Memory }) {
  const { t, number, locale } = useTranslation();
  const [previewing, setPreviewing] = useState(false);
  const heading = t('memoryHeading', { count: memory.yearsAgo });
  const stats = [
    { value: number(memory.bars), label: t('barsLabel', { count: memory.bars }) },
    ...(memory.bars > 1 ? [{ value: durationText(t, memory.minutes), label: t('time') }] : []),
  ];
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="font-semibold">
        {heading}
      </Text>
      <Text className="text-sm text-muted-foreground">{localDate(memory.date, locale)}</Text>
      <StopStrip
        stops={memory.stops.map((stop, index) => ({
          key: `${index}:${stop.venueId}`,
          name: stop.venueName,
        }))}
      />
      <Text className="text-xs text-muted-foreground">{t('Only you can see this.')}</Text>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onPress={() => setPreviewing(true)}
      >
        <Text>{t('Share as image')}</Text>
      </Button>
      {previewing ? (
        <ShareCardPreview
          card={shareCard({
            heading,
            date: localDate(memory.date, locale),
            lines: memory.stops.map((stop) => stop.venueName),
            connected: true,
            stats,
            footer: 'gaute.beer',
          })}
          title={heading}
          note={t('Only your own stops are in the image.')}
          close={() => setPreviewing(false)}
        />
      ) : null}
    </View>
  );
}
