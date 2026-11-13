import { useCatalogueData } from '@/lib/catalogue-provider';
import { useState } from 'react';
import { makeFunctionReference } from 'convex/server';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { socialMapPoints } from '@/lib/social-map-data';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { ExpandableMap } from '@/components/expandable-map';
import { SocialMap } from '@/components/lazy-maps';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { SettingsSection } from '@/components/settings-section';
import { MenuListItem } from '@/components/ui/menu-list';
import type { readCommunityPage } from '../../convex/communityModel';
import { useAppNavigation } from '@/lib/use-app-navigation';
const query = (name: string) => makeFunctionReference<'query'>(name);
type Page = Awaited<ReturnType<typeof readCommunityPage>>;
export default function Community() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Popular places')} />
      <ScreenScroll>
        <SocialEntry requireName={false}>
          <CommunityMap />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function CommunityMap() {
  const navigation = useAppNavigation();
  const { backend } = useSocial(),
    catalogue = useCatalogueData(),
    { t } = useTranslation();
  const preference = useSocialQuery(query('community:preference'), {}),
    published = useSocialQuery(query('community:page'), { cursor: null });
  const [extra, setExtra] = useState<{
      release: number;
      rows: Page['page'];
      cursor: string;
      isDone: boolean;
    } | null>(null),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const first = published.data as Page | undefined,
    release = first?.updatedAt;
  const more = extra?.release === release ? extra : null;
  const rows = [...(first?.page ?? []), ...(more?.rows ?? [])];
  const points = socialMapPoints(
    rows.map((r) => ({
      venueId: r.venueId,
      venueName: null,
      kind: 'visit' as const,
      count: r.weight,
    })),
    catalogue.venues,
  );
  const open = (id: string) => navigation.open({ pathname: '/venue/[id]', params: { id } });
  async function consent(enabled: boolean) {
    if (!backend || busy) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(makeFunctionReference<'mutation'>('community:consent'), {
        enabled,
        policy: 'all-time-v1',
      });
      setConfirm(false);
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Preference unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {points.length ? (
        <ExpandableMap title={t('Popular places')} description={t('All-time popularity')}>
          {(options) => <SocialMap heatmap points={points} onSelect={open} {...options} />}
        </ExpandableMap>
      ) : (
        <Text className="text-muted-foreground">
          {t(
            published.data === undefined && !published.error
              ? 'Loading…'
              : 'No popular places to show yet.',
          )}
        </Text>
      )}
      {points.map((point) => (
        <MenuListItem
          divider

          key={point.venueId}
          title={point.name}
          description={t(rows.find((row) => row.venueId === point.venueId)!.label)}
          onPress={() => open(point.venueId)}
        />
      ))}
      {first && !(more?.isDone ?? first.isDone) && (
        <Button
          variant="outline"
          disabled={busy}
          onPress={() => {
            if (!backend || busy || !release) return;
            setBusy(true);
            setError('');
            void backend
              .query(query('community:page'), { cursor: more?.cursor ?? first.continueCursor })
              .then((value: Page) => {
                if (value.updatedAt !== release)
                  throw Error(
                    'The published map changed. Review the refreshed map before loading more.',
                  );
                setExtra({
                  release,
                  rows: [...(more?.rows ?? []), ...value.page],
                  cursor: value.continueCursor,
                  isDone: value.isDone,
                });
              })
              .catch((value) => setError(value.message))
              .finally(() => setBusy(false));
          }}
        >
          <Text>{t('Load more published places')}</Text>
        </Button>
      )}
      {preference.data?.available || preference.data?.enabled ? (
        <SettingsSection title={t('Community contribution')}>
          {preference.data?.enabled ? (
            <Button variant="outline" disabled={busy} onPress={() => void consent(false)}>
              <Text>{t('Stop and remove my contribution')}</Text>
            </Button>
          ) : preference.data?.available && !confirm ? (
            <Button
              className="self-start"
              variant="outline"
              disabled={busy || !preference.data?.available}
              onPress={() => setConfirm(true)}
            >
              <Text>{t('Review community contribution')}</Text>
            </Button>
          ) : null}
          {confirm && (
            <>
              <Text>
                {t(
                  'Add future friend-shared visits to the public all-time map. Private and Ghost visits stay excluded. You can stop and remove your contribution at any time.',
                )}
              </Text>
              <Button disabled={busy} onPress={() => void consent(true)}>
                <Text>{t('Opt in to community contribution')}</Text>
              </Button>
              <Button variant="outline" onPress={() => setConfirm(false)}>
                <Text>{t('Cancel')}</Text>
              </Button>
            </>
          )}
          {preference.data && !preference.data.available && (
            <Text>{t('Community contribution is not available yet.')}</Text>
          )}
        </SettingsSection>
      ) : null}
      {!!(error || preference.error || published.error) && (
        <Text accessibilityRole="alert">{t(error || preference.error || published.error)}</Text>
      )}
    </>
  );
}
