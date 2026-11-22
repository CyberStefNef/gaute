import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Share2 from 'lucide-react-native/icons/share-2';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import { useAppTheme } from '@/lib/appearance';
import { CITIES } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { shareLink } from '@/lib/link-actions';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { CopyLink } from './copy-link';
import { SettingToggle } from './setting-toggle';
import { toast } from './ui/sonner';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Text } from './ui/text';

export type Achievement = FunctionReturnType<typeof api.records.mine>[number];
type Translate = ReturnType<typeof useTranslation>['t'];

export function achievementText(
  t: Translate,
  achievement: Pick<Achievement, 'kind' | 'value' | 'city'>,
) {
  if (achievement.kind === 'first-city') {
    const city = achievement.city && Object.hasOwn(CITIES, achievement.city);
    return city
      ? t('First evening in %{city}', { city: CITIES[achievement.city!].localName })
      : t('First evening in a new city');
  }
  if (achievement.kind === 'route-completed')
    return t('Completed a popular %{count}-stop route', { count: achievement.value });
  return achievement.kind === 'night-record'
    ? t('New record: %{count} different bars in one evening', { count: achievement.value })
    : t('%{count} different places explored', { count: achievement.value });
}

/**
 * Celebrates an achievement once, right after the check-in that set it. There
 * is no push notification and nothing suggests visiting another bar.
 */
export function RecordToasts() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const records = useSocialQuery(api.records.mine, {});
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!records.data) return;
    if (!seen.current) {
      seen.current = new Set(records.data.map((row) => row.id));
      return;
    }
    for (const row of records.data) {
      if (seen.current.has(row.id)) continue;
      seen.current.add(row.id);
      // Milestones found in older history are listed, not celebrated.
      if (row.occurredAt < Date.now() - 15 * 60_000) continue;
      toast(
        row.kind === 'night-record'
          ? t('New record: %{count} different bars tonight', { count: row.value })
          : achievementText(t, row),
        {
          action: {
            label: t('Share'),
            onClick: () => navigation.open({ pathname: '/social-map', params: { mode: 'mine' } }),
          },
        },
      );
    }
  }, [records.data, navigation, t]);
  return null;
}

/** The gold chip on an own evening that set a record. */
export function RecordChip({ nightStartsAt }: { nightStartsAt: number }) {
  const { t } = useTranslation();
  const records = useSocialQuery(api.records.mine, {});
  const record = records.data?.find(
    (row) => row.kind === 'night-record' && row.nightStartsAt === nightStartsAt,
  );
  if (!record) return null;
  return (
    <Badge variant="accent" className="max-w-full self-start whitespace-normal rounded-xl py-1">
      <Text className="shrink">★ {achievementText(t, record)}</Text>
    </Badge>
  );
}

export function Records() {
  const { t, locale } = useTranslation();
  const records = useSocialQuery(api.records.mine, {});
  if (!records.data?.length) return null;
  return (
    <View className="gap-1">
      <Text accessibilityRole="header" className="font-semibold">
        {t('Records')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {t('Only you can see these unless you share one.')}
      </Text>
      {records.data.map((record) => (
        <View key={record.id} className="gap-2 border-b border-border py-3">
          <Badge variant="accent" className="self-start">
            <Text>
              {record.kind === 'night-record'
                ? t('Record')
                : record.kind === 'first-city'
                  ? t('New city')
                  : record.kind === 'route-completed'
                    ? t('Popular route')
                    : t('Milestone')}
            </Text>
          </Badge>
          <Text className="font-semibold">{achievementText(t, record)}</Text>
          <Text className="text-sm text-muted-foreground">
            {new Date(record.occurredAt).toLocaleDateString(locale)}
          </Text>
          <RecordShare record={record} />
        </View>
      ))}
    </View>
  );
}

function RecordShare({ record }: { record: Achievement }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { backend } = useSocial();
  const [showVenues, setShowVenues] = useState(record.showVenues);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  async function share() {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      const { token } = await backend.mutation(api.records.share, {
        achievementId: record.id,
        showVenues,
      });
      const url = `${SHARED_BASE_URL}/r/${token}`;
      setLink(url);
      try {
        if (!(await shareLink(url, achievementText(t, record)))) return;
      } catch (value) {
        if (value instanceof Error && value.name === 'AbortError') return;
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(api.records.revoke, { achievementId: record.id });
      setLink('');
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-2">
      {record.kind === 'night-record' || record.kind === 'route-completed' ? (
        <SettingToggle
          label={t('Show bar names after the evening ends')}
          checked={showVenues}
          disabled={busy}
          onPress={() => setShowVenues((value) => !value)}
        />
      ) : null}
      <Text className="text-xs text-muted-foreground">
        {t('Anyone with the link can see this.')}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !backend}
          onPress={() => void share()}
        >
          <Share2 size={15} color={colors.primary} />
          <Text>{t(record.shared ? 'Share new link' : 'Share link')}</Text>
        </Button>
        {record.shared ? (
          <Button variant="ghost" size="sm" disabled={busy} onPress={() => void revoke()}>
            <Text>{t('Stop sharing')}</Text>
          </Button>
        ) : null}
      </View>
      {link ? <CopyLink key={link} url={link} /> : null}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </View>
  );
}
