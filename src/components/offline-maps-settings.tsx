import { useState } from 'react';
import notices from '../../THIRD_PARTY_NOTICES.json';
import { View } from 'react-native';
import { Button } from './ui/button';
import { MenuList, MenuListItem } from './ui/menu-list';
import { PlanOptions } from './plan-options';
import { Text } from './ui/text';
import { Icon } from './ui/icon';
import Download from 'lucide-react-native/icons/download';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Trash2 from 'lucide-react-native/icons/trash';
import X from 'lucide-react-native/icons/x';
import Info from 'lucide-react-native/icons/info';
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
    <View className="gap-3">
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
          <View key={id} className="gap-2 border-b border-border py-3">
            <View className="min-h-11 flex-row items-center gap-3">
              <View className="min-w-0 flex-1 gap-1">
                <Text className="font-semibold">{name}</Text>
                <Text className="text-sm text-muted-foreground">
                  {available
                    ? `${t('Available offline')} · ${megabytes(installed.bytes)}`
                    : bytes
                      ? megabytes(bytes)
                      : t(state.ready ? 'Unavailable' : 'Loading…')}
                </Text>
              </View>
              {active ? (
                <Button
                  size="icon"
                  variant="ghost"
                  accessibilityLabel={`${t('Cancel download')}: ${name}`}
                  onPress={offlineMaps.cancel}
                >
                  <Icon as={X} size={20} />
                </Button>
              ) : (
                <>
                  {isCityId(id) && (!available || update) ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      accessibilityLabel={`${t(update ? 'Update map' : 'Download map')}: ${name}`}
                      disabled={!offered || !!state.active || !!state.removing || !state.ready}
                      onPress={() => void offlineMaps.download(id)}
                    >
                      <Icon as={update ? RefreshCw : Download} size={20} />
                    </Button>
                  ) : null}
                  {installed ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      accessibilityLabel={`${t('Delete downloaded map')}: ${name}`}
                      disabled={!!state.active || !!state.removing}
                      onPress={() => void offlineMaps.remove(id)}
                    >
                      <Icon as={Trash2} size={20} />
                    </Button>
                  ) : null}
                </>
              )}
            </View>
            {active ? (
              <Text
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: active.total, now: active.bytes }}
                accessibilityLiveRegion="polite"
                className="text-sm text-muted-foreground"
              >
                {t('Downloading…')} {Math.floor((active.bytes / Math.max(1, active.total)) * 100)}%
                · {megabytes(active.bytes)} / {megabytes(active.total)}
              </Text>
            ) : null}
          </View>
        );
      })}
      {!!state.error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(state.error)}
        </Text>
      )}
      <MenuList>
        <MenuListItem
          title={t('Check map updates')}
          icon={<Icon as={RefreshCw} size={20} />}
          disabled={!!state.active || !!state.removing}
          onPress={() => void offlineMaps.refresh()}
        />
        <MenuListItem
          title={t('Map credits and licenses')}
          icon={<Icon as={Info} size={20} />}
          onPress={() => setShowCredits(true)}
        />
      </MenuList>
      {showCredits && (
        <PlanOptions title={t('Map credits and licenses')} close={() => setShowCredits(false)}>
          <Text selectable className="text-xs leading-5 text-muted-foreground">
            {Object.values(notices).join('\n\n')}
          </Text>
        </PlanOptions>
      )}
    </View>
  );
}
