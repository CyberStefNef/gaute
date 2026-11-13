import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Card } from '@/components/ui/card';
import React, { useState } from 'react';
import { View } from 'react-native';
import Footprints from 'lucide-react-native/icons/footprints';
import Trash2 from 'lucide-react-native/icons/trash';
import { useStore } from '@/lib/store';
import { isRoutePlan, savedRouteInvite } from '@/lib/route-sharing';
import { hasGpsRouteEndpoint } from '@/lib/route-privacy';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { EmptyState } from './screen';
import RouteShareButton from './route-share-button';

export default function SavedRoutes() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { sharedRoutes, shareUrl, removeRoute, readonly } = useStore(
    useShallow((state) => ({
      sharedRoutes: state.sharedRoutes,
      shareUrl: state.shareUrl,
      removeRoute: state.removeRoute,
      readonly: state.readonly,
    })),
  );
  const [confirmDelete, setConfirmDelete] = useState('');
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  async function remove(id: string) {
    if (readonly) return;
    setBusy(id);
    setError('');
    try {
      await removeRoute(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the route.');
    } finally {
      setBusy('');
    }
  }
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text accessibilityRole="header" className="text-base font-semibold">
            {t('Saved routes')}
          </Text>
          {!!sharedRoutes.length && (
            <Text className="text-xs text-muted-foreground">{t('Shared with your group')}</Text>
          )}
        </View>
        <Button size="sm" onPress={() => appNavigation.open('/route')}>
          <Footprints size={18} color={colors.primaryForeground} />
          <Text>{t('New route')}</Text>
        </Button>
      </View>
      {!sharedRoutes.length && (
        <EmptyState
          title={t('No saved routes yet')}
          description={t('Create a route or open one shared with your group.')}
        />
      )}
      {sharedRoutes.map((route) => {
        const valid =
          isRoutePlan(route.plan, { requireCoverage: false }) && !hasGpsRouteEndpoint(route.plan);
        let invite = '';
        try {
          if (shareUrl) invite = savedRouteInvite(shareUrl, route.id);
        } catch {}
        return (
          <Card key={route.id} className="gap-0 rounded-2xl border border-border bg-card p-3">
            <Text className="font-bold">{route.name}</Text>
            {valid ? (
              <Text className="mt-1 text-xs text-muted-foreground">
                {route.plan.start.name} → {route.plan.end.name} · {route.plan.stops.length}{' '}
                {t('stops ·')} {Math.ceil(route.plan.walk.duration / 60)} {t('min walk')}
              </Text>
            ) : (
              <Text className="mt-1 text-xs text-muted-foreground">
                {t('This saved route cannot be opened.')}
              </Text>
            )}
            <View className="mt-2 flex-row flex-wrap items-start gap-2">
              <Button
                variant="outline"
                size="sm"
                accessibilityLabel={t('Open saved route ') + route.name}
                disabled={!valid}
                onPress={() => {
                  appNavigation.open({
                    pathname: '/route',
                    params: { saved: route.id },
                  });
                }}
              >
                <Text>{t('Open')}</Text>
              </Button>
              <RouteShareButton
                invite={invite}
                name={route.name}
                label={t('Share')}
                disabled={!valid}
              />
              {!readonly && (
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel={t('Delete saved route ') + route.name}
                  disabled={busy === route.id}
                  onPress={() => setConfirmDelete(route.id)}
                >
                  <Trash2 size={14} color={colors.destructive} />
                  <Text>{busy === route.id ? t('Deleting…') : t('Delete')}</Text>
                </Button>
              )}
            </View>
            {confirmDelete === route.id && (
              <View className="mt-3 gap-2">
                <Text className="text-sm">{t('Delete this route for everyone in the group?')}</Text>
                <View className="flex-row gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!!busy}
                    onPress={() => void remove(route.id)}
                  >
                    <Text>{t('Delete')}</Text>
                  </Button>
                  <Button size="sm" variant="outline" onPress={() => setConfirmDelete('')}>
                    <Text>{t('Cancel')}</Text>
                  </Button>
                </View>
              </View>
            )}
          </Card>
        );
      })}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
