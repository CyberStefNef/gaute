import { useState } from 'react';
import notices from '../../THIRD_PARTY_NOTICES.json';
import { View } from 'react-native';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { CITY_IDS, CITIES, isCityId } from '@/lib/cities';
import { offlineMaps, useOfflineMaps } from '@/lib/offline-maps';
import { useTranslation } from '@/lib/language';
import { useCitiesRevision } from '@/lib/use-cities-revision';

const megabytes = (bytes: number) => Math.ceil(bytes / 1_000_000) + ' MB';

export function OfflineMapsSettings() {
  useCitiesRevision();
  const state = useOfflineMaps();
  const [showCredits, setShowCredits] = useState(false);
  const { t } = useTranslation();
  return (
    <Card className="mt-5 gap-3 p-5">
      <Text className="text-lg font-bold">{t('Offline maps')}</Text>
      <Text className="text-sm text-muted-foreground">
        {t('Download a city to use its map without internet.')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {t(
          'The first download includes shared labels and an overview map. Live groups and new walking directions need internet.',
        )}
      </Text>
      {[...new Set([...CITY_IDS, ...Object.keys(state.cities)])].map((id) => {
        const name = CITIES[id]?.localName ?? id;
        const installed = state.cities[id];
        const offered = isCityId(id) ? state.manifest?.cities[id] : undefined;
        const available = installed && state.shared;
        const update = installed && offered && (installed.path !== offered.path || !state.shared);
        const active = state.active?.city === id ? state.active : undefined;
        const bytes = offered
          ? offered.bytes +
            (state.shared?.version === state.manifest?.version
              ? 0
              : (state.manifest?.resources.bytes ?? 0) + (state.manifest?.overview.bytes ?? 0))
          : 0;
        return (
          <View key={id} className="gap-2 border-t border-border pt-3">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-base font-semibold">{name}</Text>
              {!!available && (
                <Text className="text-sm text-muted-foreground">
                  {t('Available offline')} · {megabytes(installed.bytes)}
                </Text>
              )}
            </View>
            {active ? (
              <>
                <Text
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: active.total, now: active.bytes }}
                  accessibilityLiveRegion="polite"
                  className="text-sm text-muted-foreground"
                >
                  {t('Downloading…')} {Math.floor((active.bytes / Math.max(1, active.total)) * 100)}
                  % · {megabytes(active.bytes)} / {megabytes(active.total)}
                </Text>
                <Button variant="outline" onPress={offlineMaps.cancel}>
                  <Text>{t('Cancel download')}</Text>
                </Button>
              </>
            ) : (
              <View className="flex-row gap-2">
                {isCityId(id) && (!available || update) && (
                  <Button
                    variant="outline"
                    className="min-w-0 flex-1"
                    disabled={!offered || !!state.active || !!state.removing || !state.ready}
                    onPress={() => void offlineMaps.download(id)}
                  >
                    <Text>
                      {update ? t('Update map') : t('Download map')}
                      {!!bytes && ' · ' + megabytes(bytes)}
                    </Text>
                  </Button>
                )}
                {!!installed && (
                  <Button
                    variant="outline"
                    disabled={!!state.active || !!state.removing}
                    onPress={() => void offlineMaps.remove(id)}
                    accessibilityLabel={t('Delete downloaded map') + ': ' + name}
                  >
                    <Text>{t('Delete map')}</Text>
                  </Button>
                )}
              </View>
            )}
          </View>
        );
      })}
      {!!state.error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(state.error)}
        </Text>
      )}
      <Button
        variant="ghost"
        disabled={!!state.active || !!state.removing}
        onPress={() => void offlineMaps.refresh()}
      >
        <Text>{t('Check map updates')}</Text>
      </Button>
      <Button
        variant="ghost"
        accessibilityState={{ expanded: showCredits }}
        onPress={() => setShowCredits((value) => !value)}
      >
        <Text>{t('Map credits and licenses')}</Text>
      </Button>
      {showCredits && (
        <Text selectable className="text-xs leading-5 text-muted-foreground">
          {Object.values(notices).join('\n\n')}
        </Text>
      )}
    </Card>
  );
}
